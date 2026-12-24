import { h, icon, patch, toast } from '../core/dom.js';
import { modern } from '../core/design.js';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { store } from '../core/store.js';
import { LiveTask } from '../core/live.js';
import { hm, nowSec, delayText, ago, dayLabel, until } from '../core/format.js';
import { badge, skeleton, empty, iconButton, note, since, tip, lineTip , topBar } from '../ui/components.js';
import { setRoute, setSelected, fit, focus, on, whenMap, vehicleColor, setFollow } from '../ui/map.js';
import { pref } from '../core/prefs.js';
import { addWatch, removeWatch, findWatch } from './notify.js';
import { stopHash, mapFeed, favoriteTrip, toggleFavoriteTrip, tripIdOf } from './shared.js';
import { usableIds, provider } from '../core/catalog.js';
import { track, motion, compass } from '../core/motion.js';
import { haptic } from '../core/haptic.js';
import { stopTimes } from '../core/arrival.js';
import { onClock } from '../core/clock.js';
import { seedTrip } from '../core/predict.js';

function freshStops(stops) {
	const now = nowSec();
	return stops.map((s) => (s.Status !== 'live' || stopTimes(s, now).Live ? s : { ...s, PredArr: null, PredDep: null, Delay: null, Status: 'scheduled' }));
}

function meters(a, b, c, d) {
	const k = Math.PI / 180;
	const x = (d - b) * k * Math.cos(((a + c) / 2) * k);
	const y = (c - a) * k;
	return Math.sqrt(x * x + y * y) * 6371000;
}

function km(m) {
	return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

function extraInfo(v, m, heading, nextStop, tr, pos) {
	const feedSpeed = Number.isFinite(v.Speed) ? v.Speed * 3.6 : null;
	const speed = feedSpeed ?? m?.Speed;
	const rows = [];
	rows.push([t('SpeedNow'), speed !== null && speed !== undefined ? `${Math.round(speed)} km/h` : '—']);
	if (heading !== null) rows.push([t('HeadingL'), `${compass(heading)} ${Math.round(heading)}°`]);
	if (m?.Avg) rows.push([t('AvgSpeed'), `${Math.round(m.Avg)} km/h`]);
	if (m?.Max) rows.push([t('MaxSpeed'), `${Math.round(m.Max)} km/h`]);
	if (m && m.Span >= 20) rows.push([t('Traveled'), `${km(m.Distance)} / ${Math.round(m.Span / 60)} min`]);
	if (m?.MovingShare !== null && m?.MovingShare !== undefined) rows.push([t('MovingShare'), `${Math.round(m.MovingShare * 100)} %`]);
	if (m?.Interval) rows.push([t('GpsEvery'), `${Math.round(m.Interval)} s`]);
	if (m?.DelayTrend !== null && m?.DelayTrend !== undefined) rows.push([t('DelayTrend'), `${m.DelayTrend > 0 ? '+' : ''}${Math.round(m.DelayTrend)} s`]);
	if (nextStop) {
		const d = meters(v.Lat, v.Lon, nextStop.Lat, nextStop.Lon);
		rows.push([t('ToNextStop'), speed > 5 ? `${km(d)} · ~${Math.max(1, Math.round(d / (speed / 3.6) / 60))} min` : km(d)]);
	}
	const rest = tr.Stops.slice(Math.max(0, pos.Passed));
	let left = 0;
	for (let i = 1; i < rest.length; i++) left += meters(rest[i - 1].Lat, rest[i - 1].Lon, rest[i].Lat, rest[i].Lon);
	if (left) rows.push([t('ToEnd'), `≈ ${km(left)}`]);
	rows.push([t('Coords'), `${v.Lat.toFixed(5)}, ${v.Lon.toFixed(5)}`]);
	return rows;
}

export const FEATURE_ICONS ={ 'low-floor': 'lowfloor', 'air-conditioning': 'snow', 'ticket-machine': 'ticket' };

export function position(trip) {
	const t0 = nowSec();
	const stops = trip.Stops;
	const v = trip.Vehicle;
	if (v?.Kind === 'live' && v.StopSeq != null) {
		const idx = stops.findIndex((s) => s.Seq === v.StopSeq);
		if (idx >= 0) {
			const atStop = meters(v.Lat, v.Lon, stops[idx].Lat, stops[idx].Lon) < 60;
			return { Passed: idx, AtStop: atStop, Next: Math.min(stops.length - 1, idx + 1), Done: idx === stops.length - 1 && !atStop };
		}
	}
	let idx = -1;
	for (let i = 0; i < stops.length; i++) {
		const dep = stops[i].PredDep ?? stops[i].Dep;
		if (dep <= t0) idx = i;
	}
	const atStop = idx >= 0 && (stops[idx].PredArr ?? stops[idx].Arr) <= t0 && (stops[idx].PredDep ?? stops[idx].Dep) >= t0 - 20;
	return { Passed: idx, AtStop: atStop, Next: Math.min(stops.length - 1, idx + 1), Done: idx === stops.length - 1 };
}

export function mount(el, args, ctx) {
	const [prov, ref, seqArg] = args;
	const seq = seqArg !== undefined ? +seqArg : null;
	let fitted = false;
	let showPast = !modern;
	let wasTracked = false;
	let data = null;
	let lastTs = null;
	const head = h('div');
	const body = h('div', { class: 'multi' }, skeleton(8));
	patch(el, head, body);

	function isTracked() {
		const tr = store.Get('tracked');
		return tr && tr.Legs.some((l) => l.Provider === prov && l.Trip === ref);
	}

	function openStop(s) {
		ctx.go(`${stopHash([s.Id])}//${encodeURIComponent(`${prov}|${data.Line.Id}|${ref}`)}`);
	}

	function render() {
		if (!data) return;
		const offline = !!data.$Stale || !navigator.onLine;
		const tr = offline ? { ...data, Vehicle: null, Realtime: null, Stops: data.Stops.map((s) => ({ ...s, PredArr: null, PredDep: null, Delay: null })) } : { ...data, Stops: freshStops(data.Stops) };
		const pos = position(tr);
		const color = vehicleColor(tr.Line.Mode, tr.Line.Color, provider(prov)?.Color, tr.Line.Name);
		const from = seq !== null ? tr.Stops.find((s) => s.Seq === seq) : null;
		const watchKey = { Type: 'departure', Provider: prov, Trip: ref, Seq: from?.Seq ?? tr.Stops[0].Seq };
		const v = tr.Vehicle;
		const pills = [];
		if (offline) pills.push(h('span', { class: 'pill' }, icon('offline', 's'), t('Offline')), h('span', { class: 'pill sched' }, t('Scheduled')));
		else if (tr.Cancelled) pills.push(h('span', { class: 'pill bad' }, t('Cancelled')));
		else if (v?.Kind === 'live') pills.push(h('span', { class: 'pill live' }, h('span', { class: 'livedot' }), t('LivePosition'), v.Ts ? [' · ', since(v.Ts)] : null));
		else if (v?.Kind === 'estimated') pills.push(h('span', { class: 'pill est' }, v.Basis === 'realtime-delay' ? t('EstimatedDelay') : t('Estimated')));
		else if (tr.Realtime?.HasTrip) pills.push(h('span', { class: 'pill live' }, h('span', { class: 'livedot' }), t('Live')));
		else pills.push(h('span', { class: 'pill sched' }, t('Scheduled')));
		const cur = tr.Stops[pos.Next];
		if (cur?.Delay !== null && cur?.Delay !== undefined && !tr.Cancelled) pills.push(h('span', { class: `pill ${cur.Delay >= 300 ? 'bad' : cur.Delay >= 60 ? 'warn' : 'live'}` }, cur.Delay >= 60 ? icon('timer', 's') : null, delayText(cur.Delay)));
		const op = provider(prov)?.Short;
		if (op) pills.push(h('span', { class: 'pill' }, op));
		const vlab = v?.Label ?? v?.VehicleId;
		if (vlab && !vlab.includes(tr.Line.Name) && !(tr.Number && vlab.includes(tr.Number))) pills.push(h('span', { class: 'pill vno', tabindex: 0, ...tip(t('VehicleNo', { n: vlab })) }, icon(tr.Line.Mode, 's'), h('span', null, vlab)));
		for (const f of v?.Features ?? []) pills.push(h('span', { class: 'pill feat', tabindex: 0, ...tip(t(`Feat_${f}`)) }, icon(FEATURE_ICONS[f] ?? 'info', 's')));
		if (v?.ContinuesAs) pills.push(h('span', { class: 'pill', tabindex: 0, ...tip(t('ContinuesAs', { line: v.ContinuesAs })) }, icon('next', 's'), h('span', null, v.ContinuesAs)));

		const tracked = isTracked();
		const depAt = from ? from.PredDep ?? from.Dep : tr.Stops[0].Dep;
		const canNotify = depAt > nowSec() && !tr.Cancelled;
		patch(head,
			h('div', { class: 'top' },
				iconButton('back', 'Back', ctx.back),
				h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', flex: 1, minWidth: 0 } }, badge(tr.Line, 'big'), h('h1', null, tr.Headsign, h('div', { class: 'sub' }, [tr.Number && tr.Line.Mode === 'train' && !tr.Line.Name.includes(tr.Number) ? `${t('TrainNo')} ${tr.Number}` : null, dayLabel(tr.Stops[0].Dep)].filter(Boolean).join(' · ')))),
				iconButton('star', t('Favorites'), () => {
					const added = toggleFavoriteTrip({ Provider: prov, TripId: tripIdOf(ref), Number: tr.Line.Mode === 'train' && tr.Number ? String(tr.Number) : null, Line: tr.Line, Headsign: tr.Headsign, From: tr.Stops[0].Name, Time: hm(tr.Stops[0].Dep), Category: provider(prov)?.Category ?? 'city' });
					toast(added ? t('Saved') : t('Removed'));
					render();
				}, !!favoriteTrip(prov, ref, tr.Line.Mode === 'train' ? tr.Number : null), 'star'),
				modern && !tr.Cancelled && !pos.Done ? iconButton('track', tracked ? t('StopTracking') : t('Track'), () => {
					store.Set('tracked', tracked ? null : { Label: `${tr.Line.Name} → ${tr.Headsign}`, Legs: [{ Provider: prov, Trip: ref, FromSeq: from?.Seq ?? null, ToSeq: null, Line: tr.Line, Headsign: tr.Headsign }] });
					toast(tracked ? t('StopTracking') : t('Tracking'));
					if (!tracked && pref('Map.Follow')) ctx.setSnap?.('half');
					render();
				}, tracked) : null,
				canNotify ? iconButton('bell', t('NotifyBefore', { n: 5 }), async (e) => {
					const w = findWatch(watchKey);
					if (w) {
						await removeWatch(w);
						toast(t('NotifyOff'));
					} else if (await addWatch({ ...watchKey, LeadMin: 5, ThresholdMin: store.Get('settings').Notify.Threshold, Label: `${tr.Line.Name} ${tr.Headsign}`, Expires: depAt + 3600 })) {
						toast(t('NotifySet'));
					}
					render();
				}, !!findWatch(watchKey)) : null,
			),
			h('div', { class: 'kv' }, pills),
			modern || tr.Cancelled || pos.Done ? null : h('button', { class: `btn ${tracked ? 'alt' : ''} w`, style: { margin: '2px 0 6px' }, onclick: () => {
				if (tracked) store.Set('tracked', null);
				else store.Set('tracked', { Label: `${tr.Line.Name} → ${tr.Headsign}`, Legs: [{ Provider: prov, Trip: ref, FromSeq: from?.Seq ?? null, ToSeq: null, Line: tr.Line, Headsign: tr.Headsign }] });
				render();
			} }, icon('track'), tracked ? t('StopTracking') : t('Track')),
		);

		const fromIdx = from ? tr.Stops.indexOf(from) : 0;
		const firstShown = pos.Done ? Math.max(0, tr.Stops.length - 3) : Math.max(0, pos.Passed - (pos.AtStop ? 1 : 0));
		const hidden = firstShown > 1 ? firstShown : 0;
		const favIds = new Set(store.Get('favorites').Stops.flatMap((f) => f.Ids));
		const favStops = modern ? tr.Stops.filter((s, i) => favIds.has(s.Id) && (i > pos.Passed || (pos.AtStop && i === pos.Passed)) && s.Status !== 'skipped' && s.Status !== 'cancelled') : [];
		patch(body, offline ? note(t('OfflineTimetable')) : null,
			favStops.length ? h('div', { class: 'tripfavs' }, favStops.map((s) => {
				const at = s === tr.Stops[0] ? s.PredDep ?? s.Dep : s.PredArr ?? s.Arr;
				return h('button', { class: 'row favrow', onclick: () => openStop(s) }, h('span', { class: 'ico' }, icon('star')), h('div', { class: 'main' }, h('span', { class: 't1' }, s.Name)), h('span', { class: 'end' }, h('span', { class: `min ${s.Status === 'live' ? 'live' : ''}`.trim() }, until(at)), h('span', { class: 'tm' }, hm(at))));
			})) : null,
			h('ol', { class: `tl ${store.Get('settings').Clock === '12' ? 'c12' : ''}`.trim(), style: { '--c': color } }, modern && hidden ? h('li', { class: 'more past' }, h('span', { class: 'tt' }), h('span', { class: 'dots' }), h('button', { class: 'nm', type: 'button', 'aria-expanded': showPast ? 'true' : 'false', onclick: () => {
				showPast = !showPast;
				render();
			} }, showPast ? t('HideEarlier') : t('EarlierStops', { n: hidden }))) : null, tr.Stops.map((s, i) => {
			if (modern && !showPast && i < hidden) return null;
			const past = i <= pos.Passed && !(pos.AtStop && i === pos.Passed);
			const here = pos.AtStop && i === pos.Passed;
			const moving = !pos.AtStop && i === pos.Next && pos.Passed >= 0 && !pos.Done;
			const time = i === 0 ? s.PredDep ?? s.Dep : s.PredArr ?? s.Arr;
			const sched = i === 0 ? s.Dep : s.Arr;
			const late = s.Delay !== null && s.Delay !== undefined && Math.abs(s.Delay) >= 60;
			const vehCls = v?.Kind === 'live' ? '' : 'est';
			return h('li', { class: `${past ? 'past' : ''} ${here ? 'cur' : ''}`.trim(), style: i < fromIdx && !modern ? { opacity: .55 } : null },
				h('span', { class: 'tt' }, s.Status === 'skipped' || s.Status === 'cancelled' ? h('s', null, hm(sched)) : [hm(time), late ? h('s', null, hm(sched)) : null]),
				h('span', { class: 'dot' }),
				h('button', { class: 'nm', style: { textAlign: 'left', fontWeight: i === fromIdx && from ? 600 : 400 }, onclick: () => openStop(s) }, s.Name),
				h('span', { class: 'pf' }, s.Platform ? `${t('Platform')} ${s.Platform}` : s.Status === 'skipped' ? t('Skipped') : ''),
				here || moving ? h('span', { class: `veh ${moving ? 'mid' : ''} ${vehCls}`.trim() }, icon(tr.Line.Mode === 'train' ? 'train' : tr.Line.Mode === 'tram' ? 'tram' : 'bus')) : null,
			);
		})));

		const lastPassed = pos.Passed >= 0 ? tr.Stops[pos.Passed] : null;
		const at = v ? [v.Lat, v.Lon] : lastPassed && !pos.Done ? [lastPassed.Lat, lastPassed.Lon] : null;
		setRoute(tr.ShapeExact && tr.Shape?.length ? { Shape: tr.Shape, Color: color, At: at, Done: pos.Done && !v } : null, tr.Stops.map((s, i) => {
			const past = i <= pos.Passed && !(pos.AtStop && i === pos.Passed);
			const time = i === 0 ? s.PredDep ?? s.Dep : s.PredArr ?? s.Arr;
			return { Id: s.Id, Name: s.Name, Lat: s.Lat, Lon: s.Lon, Color: color, Past: past, Label: s.Status === 'skipped' || s.Status === 'cancelled' ? '×' : hm(time) };
		}));
		const nextStop = pos.Done ? null : tr.Stops[pos.AtStop ? pos.Passed : pos.Next];
		const dly = nextStop?.Delay ?? cur?.Delay;
		const hasDelay = dly !== null && dly !== undefined && v?.Kind === 'live';
		const nextAt = nextStop ? nextStop.PredArr ?? nextStop.Arr : null;
		const last = tr.Stops[tr.Stops.length - 1];
		const mk = `${prov}:${vlab || ref}`;
		if (v?.Kind === 'live') track(mk, v.Lat, v.Lon, v.Ts ?? data.Time, { Delay: hasDelay ? dly : null });
		const m = v?.Kind === 'live' ? motion(mk) : null;
		const heading = Number.isFinite(v?.Bearing) ? v.Bearing : m?.Heading ?? null;
		const extra = v && store.Get('settings').Extra ? extraInfo(v, m, heading, nextStop, tr, pos) : null;
		const card = v ? {
			Extra: extra,
			Line: tr.Line.Name,
			LineTip: lineTip(tr.Line),
			Color: color,
			TextColor: '#fff',
			Headsign: tr.Headsign,
			DelayText: hasDelay ? delayText(dly) : v.Kind === 'live' ? t('Live') : t('Estimated'),
			DelayClass: !hasDelay ? (v.Kind === 'live' ? 'ok' : 'est') : dly >= 600 ? 'bad' : dly >= 60 ? 'warn' : 'ok',
			StatusTip: hasDelay ? (dly >= 60 ? t('DelayTip', { d: delayText(dly) }) : t('OnTimeTip')) : v.Kind === 'live' ? t('LivePosition') : t('EstimatedPosition'),
			NextLabel: pos.AtStop ? t('AtStop') : t('NextStop'),
			NextName: nextStop?.Name ?? '',
			NextTime: nextAt ? hm(nextAt) : '',
			NextIn: nextAt && !pos.AtStop ? until(nextAt) : '',
			Passed: pos.Passed,
			Total: tr.Stops.length,
			DestTime: last ? hm(last.PredArr ?? last.Arr) : '',
			Vehicle: vlab && !vlab.includes(tr.Line.Name) ? vlab : '',
			Mode: tr.Line.Mode,
			Features: (v.Features ?? []).map((f) => [FEATURE_ICONS[f] ?? 'info', t(`Feat_${f}`)]),
			Then: v.ContinuesAs ?? '',
			Ts: v.Kind === 'live' ? v.Ts ?? data.Time : null,
		} : null;
		if (v?.Kind === 'live' && lastTs && (v.Ts ?? data.Time) !== lastTs) haptic('tick');
		lastTs = v?.Kind === 'live' ? v.Ts ?? data.Time : null;
		if (v?.Kind === 'live') seedTrip(prov, ref, tr);
		setSelected(v ? { Key: `${prov}|${ref}`, Provider: prov, Trip: ref, Lat: v.Lat, Lon: v.Lon, Kind: v.Kind, Mode: tr.Line.Mode, Label: tr.Line.Name, Ts: v.Ts ?? data.Time, Delay: v.Delay, StopSeq: v.StopSeq, Heading: heading, Card: card } : null);
		// The map locks on the vehicle when tracking starts, or when a tracked trip is opened again.
		const lock = tracked && !!v && pref('Map.Follow');
		if (lock && !wasTracked) {
			wasTracked = true;
			fitted = true;
			whenMap().then(() => setFollow('on'));
		} else if (!tracked && wasTracked) {
			wasTracked = false;
			setFollow('off');
		}
		if (!fitted) {
			fitted = true;
			whenMap().then(() => (v ? focus(v.Lat, v.Lon, 14) : fit(tr.Shape?.length ? tr.Shape : tr.Stops.map((s) => [s.Lat, s.Lon]), 15)));
		}
	}

	const task = new LiveTask(async (signal) => {
		try {
			data = await api(`/api/trips/${encodeURIComponent(prov)}/${encodeURIComponent(ref)}`, { signal });
		} catch (e) {
			if (e.name === 'AbortError') throw e;
			if (!data) {
				patch(head, topBar({ title: t('Connections'), back: ctx.back }));
				patch(body, note(t('Error')));
			}
			throw e;
		}
		render();
		const pos = position(data);
		return pos.Done && !data.Vehicle ? 300 : data.Refresh ?? 30;
	}, { interval: 20, min: 8 });
	const tick = setInterval(() => document.visibilityState === 'visible' && render(), 15000);
	const offClock = onClock(() => render());
	const off = store.On('tracked', () => render());
	const feed = mapFeed([prov], { withStops: false, only: (x) => !!data && x.Provider === prov && x.Line?.Id === data.Line.Id && x.Trip !== ref });
	on('vehicle', (id) => {
		if (!id) return;
		const [p, r] = id.split('|');
		if (p === prov && r === ref) return;
		ctx.go(`trip/${p}/${encodeURIComponent(r)}`, { replace: true });
	});

	on('routeStop', (id) => data && openStop({ Id: id }));
	on('empty', () => ctx.back());

	return () => {
		task.Stop();
		clearInterval(tick);
		offClock();
		off();
		feed();
		on('vehicle', null);
		on('routeStop', null);
		on('empty', null);
		setRoute(null, []);
		setFollow('off');
		setSelected(null);
	};
}
