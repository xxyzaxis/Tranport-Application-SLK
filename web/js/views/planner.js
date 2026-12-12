import { h, icon, patch, toast } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { api, isAbort } from '../core/api.js';
import { store } from '../core/store.js';
import { usableIds } from '../core/catalog.js';
import { lastPosition, requestPosition } from '../core/location.js';
import { hm, duration, dist, nowSec, delayText, walkMin, dayLabel } from '../core/format.js';
import { badge, section, skeleton, empty, topBar, iconButton, note } from '../ui/components.js';
import { setRoute, fit, whenMap, on, popup, closePopup, setPin, setCursor } from '../ui/map.js';
import { stopsFeed } from './shared.js';

const state = { From: null, To: null, Time: null, Result: null, Open: -1 };

function placeLabel(p) {
	return p?.Label ?? '';
}

function sameJourney(a, b) {
	return a && b && a.From.Spec === b.From.Spec && a.To.Spec === b.To.Spec;
}

export function mount(el, args, ctx) {
	const providers = usableIds(null);
	const fromIn = h('input', { placeholder: t('From'), 'aria-label': t('From'), autocomplete: 'off', value: placeLabel(state.From) });
	const toIn = h('input', { placeholder: t('To'), 'aria-label': t('To'), autocomplete: 'off', value: placeLabel(state.To) });
	const sug = h('ul', { class: 'sug' });
	const timeIn = h('input', { type: 'datetime-local', class: 'sel', 'aria-label': t('Leave'), style: { flex: 1 } });
	const nowChip = h('button', { class: `chip ${state.Time ? '' : 'on'}`, onclick: () => { state.Time = null; timeIn.value = ''; nowChip.classList.add('on'); run(); } }, icon('clock', 's'), t('LeaveNow'));
	if (state.Time) {
		const d = new Date(state.Time * 1000);
		const p = (n) => String(n).padStart(2, '0');
		timeIn.value = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
	}
	timeIn.addEventListener('change', () => {
		if (!timeIn.value) return;
		state.Time = Math.floor(new Date(timeIn.value).getTime() / 1000);
		nowChip.classList.remove('on');
		run();
	});
	const swap = h('button', { class: 'ib sw', 'aria-label': 'Swap', onclick: () => {
		[state.From, state.To] = [state.To, state.From];
		fromIn.value = placeLabel(state.From);
		toIn.value = placeLabel(state.To);
		drawPins();
		run();
	} }, icon('swap'));
	const box = h('div', { class: 'pl' }, h('span', { class: 'mk' }), fromIn, swap, h('span', { class: 'dv' }), h('span', { class: 'mk to' }), toIn);
	const results = h('div');
	patch(el, topBar({ title: t('Planner'), actions: [iconButton('gear', t('Settings'), () => ctx.go('settings'))] }), box, h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '8px' } }, nowChip, timeIn), sug, results);

	let active = null, ctl = null, timer = 0, pickMode = null;

	function options(q) {
		const out = [];
		const pos = lastPosition();
		if (!q) {
			out.push({ Label: t('CurrentLocation'), Icon: 'locate', Current: true });
			out.push({ Label: t('PickOnMap'), Icon: 'map', Pick: true });
			for (const f of store.Get('favorites').Stops) out.push({ Label: f.Name, Spec: f.Ids[0], Icon: 'star', Lat: f.Lat, Lon: f.Lon });
			for (const r of store.Get('recent').Places) if (!out.some((o) => o.Label === r.Name)) out.push({ Label: r.Name, Spec: r.Stops[0], Icon: 'clock', Lat: r.Lat, Lon: r.Lon });
		}
		return out.slice(0, 9);
	}

	function showSug(list) {
		patch(sug, list.map((o) => h('li', null, h('button', { class: 'row', onmousedown: (e) => e.preventDefault(), onclick: () => choose(o) }, icon(o.Icon ?? 'pin'), h('div', { class: 'main' }, h('span', { class: 't1' }, o.Label), o.Sub ? h('span', { class: 't2' }, o.Sub) : null)))));
		results.classList.toggle('hide', list.length > 0);
	}

	function drawPins() {
		for (const [key, kind] of [['From', 'from'], ['To', 'to']]) {
			const p = state[key];
			setPin(kind, p && Number.isFinite(p.Lat) ? { Lat: p.Lat, Lon: p.Lon } : null);
		}
	}

	function setPlace(key, place, fromMap = false) {
		state[key] = { Label: place.Label, Spec: place.Spec, Lat: place.Lat, Lon: place.Lon };
		(key === 'From' ? fromIn : toIn).value = place.Label;
		patch(sug);
		results.classList.remove('hide');
		drawPins();
		if (key === 'From' && !state.To && !fromMap) toIn.focus();
		else run();
	}

	async function choose(o) {
		let place = o;
		if (o.Pick) {
			pickMode = active;
			patch(sug);
			results.classList.remove('hide');
			fromIn.blur();
			toIn.blur();
			ctx.setSnap?.('peek');
			setCursor('crosshair');
			toast(t('TapMap'));
			return;
		}
		if (o.Current) {
			try {
				const p = lastPosition() ?? await requestPosition();
				place = { Label: t('CurrentLocation'), Spec: `${p.Lat.toFixed(5)},${p.Lon.toFixed(5)}`, Lat: p.Lat, Lon: p.Lon };
			} catch {
				toast(t('LocationDenied'));
				return;
			}
		}
		const key = active;
		(key === 'From' ? fromIn : toIn).blur();
		setPlace(key, place);
	}

	for (const [input, key] of [[fromIn, 'From'], [toIn, 'To']]) {
		input.addEventListener('focus', () => {
			active = key;
			input.select();
			showSug(options(''));
		});
		input.addEventListener('blur', () => setTimeout(() => {
			if (document.activeElement !== fromIn && document.activeElement !== toIn) {
				patch(sug);
				results.classList.remove('hide');
				input.value = placeLabel(state[key]);
			}
		}, 150));
		input.addEventListener('input', () => {
			clearTimeout(timer);
			const q = input.value.trim();
			if (q.length < 2) return showSug(options(''));
			timer = setTimeout(async () => {
				ctl?.abort();
				ctl = new AbortController();
				const pos = lastPosition();
				try {
					const r = await api('/api/stops/search', { signal: ctl.signal, params: { q, providers, lat: pos?.Lat?.toFixed(3), lon: pos?.Lon?.toFixed(3) } });
					showSug(r.Places.slice(0, 8).map((p) => ({ Label: p.Name, Spec: p.Stops[0], Icon: p.Modes?.[0] ?? 'pin', Sub: p.Lines?.slice(0, 6).map((l) => l.Name).join(' · '), Lat: p.Lat, Lon: p.Lon })));
				} catch (e) {
					if (!isAbort(e)) showSug([]);
				}
			}, 200);
		});
	}

	function legChips(j) {
		const out = [];
		j.Legs.forEach((l, i) => {
			if (i) out.push(icon('chev', 'ch'));
			if (l.Kind === 'walk') out.push(h('span', { class: 'w' }, icon('walk', 's'), `${walkMin(l.Distance)}`));
			else out.push(badge(l.Line));
		});
		return out;
	}

	function detail(j, idx) {
		const favs = store.Get('favorites').Journeys;
		const isFav = favs.some((f) => sameJourney(f, state));
		const rides = j.Legs.filter((l) => l.Kind === 'ride');
		return h('div', { class: 'fade', style: { padding: '0 0 10px' } },
			j.Legs.map((l) => l.Kind === 'walk'
				? h('div', { class: 'lg' }, h('div', { class: 'ic' }, icon('walk', 's'), h('span', { class: 'ln', style: { background: 'repeating-linear-gradient(var(--ink3) 0 3px,transparent 3px 6px)' } })), h('div', { class: 'h' }, `${t('Walk')} ${dist(l.Distance)}`), h('div', { class: 's' }, `${walkMin(l.Distance)} ${t('Min')}${l.To ? ` · ${l.To}` : ''}`))
				: h('button', { class: 'lg', style: { textAlign: 'left', width: '100%', '--c': l.Line.Mode === 'train' ? '#ff671f' : l.Line.Color }, onclick: () => ctx.go(`trip/${l.Provider}/${encodeURIComponent(l.Trip)}/${l.FromSeq}`) },
					h('div', { class: 'ic' }, icon(l.Line.Mode, 's'), h('span', { class: 'ln' })),
					h('div', { class: 'h' }, badge(l.Line), h('span', null, l.Headsign), l.Realtime.Status === 'live' ? h('span', { class: 'livedot' }) : null),
					h('div', { class: 's' }, `${hm(l.Realtime.Departure ?? l.Start)} ${l.From.Name}${l.From.Platform ? ` · ${t('Platform')} ${l.From.Platform}` : ''}`, l.Realtime.Delay ? h('span', { class: `dl ${l.Realtime.Delay >= 600 ? 'bad' : ''}`, style: { marginLeft: '6px' } }, delayText(l.Realtime.Delay)) : null, l.Realtime.Status === 'cancelled' ? h('span', { class: 'dl bad', style: { marginLeft: '6px' } }, t('Cancelled')) : null),
					h('div', { class: 's' }, `${hm(l.Realtime.Arrival ?? l.End)} ${l.To.Name} · ${l.Stops} ${t('Stops')}`),
				)),
			h('div', { style: { display: 'flex', gap: '8px', marginTop: '6px' } },
				h('button', { class: 'btn w', onclick: () => {
					store.Set('tracked', { Label: `${state.From.Label} → ${state.To.Label}`, Legs: rides.map((l) => ({ Provider: l.Provider, Trip: l.Trip, FromSeq: l.FromSeq, ToSeq: l.ToSeq, Line: l.Line, Headsign: l.Headsign })) });
					toast(t('Tracking'));
				} }, icon('track'), t('Track')),
				h('button', { class: `btn alt ${isFav ? 'on' : ''}`, 'aria-label': t('Favorites'), onclick: () => {
					store.Update('favorites', (f) => {
						f.Journeys = isFav ? f.Journeys.filter((x) => !sameJourney(x, state)) : [{ From: state.From, To: state.To }, ...f.Journeys].slice(0, 12);
					});
					toast(isFav ? t('Removed') : t('Saved'));
					draw();
				} }, icon('star')),
			),
		);
	}

	function showOnMap(j) {
		const pts = [];
		for (const l of j.Legs) if (l.Kind === 'ride') pts.push([l.From.Lat, l.From.Lon], [l.To.Lat, l.To.Lon]);
		if (!pts.length) return;
		setRoute({ Shape: pts, Color: '#0a63d1' }, j.Legs.filter((l) => l.Kind === 'ride').flatMap((l) => [{ Id: l.From.Id, Lat: l.From.Lat, Lon: l.From.Lon, Color: l.Line.Color || '#0a63d1' }, { Id: l.To.Id, Lat: l.To.Lat, Lon: l.To.Lon, Color: l.Line.Color || '#0a63d1' }]));
		whenMap().then(() => fit(pts, 15));
	}

	function draw() {
		const r = state.Result;
		if (!state.From || !state.To) {
			const favs = store.Get('favorites').Journeys;
			const recent = store.Get('recent').Plans;
			const row = (j, ic) => h('button', { class: 'row', onclick: () => {
				state.From = j.From;
				state.To = j.To;
				fromIn.value = j.From.Label;
				toIn.value = j.To.Label;
				run();
			} }, icon(ic), h('div', { class: 'main' }, h('span', { class: 't1' }, `${j.From.Label} → ${j.To.Label}`)), icon('chev', 's'));
			return patch(results,
				favs.length ? section(t('Favorites'), h('div', null, favs.map((j) => row(j, 'star')))) : null,
				recent.length ? section(t('Recent'), h('div', null, recent.map((j) => row(j, 'clock')))) : null,
			);
		}
		if (!r) return patch(results, skeleton(4));
		if (r.Error === 'no-stops-nearby' || !r.Journeys.length) return patch(results, empty(t('NoJourneys')), r.WalkOnly ? note(`${t('Walk')} ${dist(r.WalkOnly.Distance)}`, `${walkMin(r.WalkOnly.Distance)} ${t('Min')}`) : null);
		patch(results,
			r.WalkOnly && r.WalkOnly.Duration < 900 ? h('div', { class: 'row' }, icon('walk'), h('div', { class: 'main' }, h('span', { class: 't1' }, `${t('Walk')} ${dist(r.WalkOnly.Distance)}`)), h('span', { class: 'tm' }, `${walkMin(r.WalkOnly.Distance)} ${t('Min')}`)) : null,
			r.Journeys.map((j, i) => {
				const first = j.Legs.find((l) => l.Kind === 'ride');
				const live = first?.Realtime.Departure;
				const wrap = h('div');
				const row = h('button', { class: 'jr', 'aria-expanded': state.Open === i ? 'true' : 'false', onclick: () => {
					state.Open = state.Open === i ? -1 : i;
					draw();
					if (state.Open === i) showOnMap(j);
				} },
					h('div', { class: 'a' }, h('span', { class: 'tt' }, `${hm(j.Departure)} – ${hm(j.Arrival)}`), dayLabel(j.Departure) ? h('span', { class: 'tm' }, dayLabel(j.Departure)) : null, h('span', { class: 'du' }, duration(j.Duration))),
					h('div', { class: 'legs' }, legChips(j)),
					h('div', { class: 'meta' },
						j.Live ? h('span', { class: 'livedot' }) : null,
						first ? h('span', null, `${first.From.Name} ${hm(live ?? first.Start)}`) : null,
						h('span', null, j.Transfers ? `${j.Transfers} ${j.Transfers === 1 ? t('Transfer') : t('Transfers')}` : t('Direct')),
						j.Walk > 50 ? h('span', null, `${dist(j.Walk)} ${t('Walk')}`) : null,
						j.Cancelled ? h('span', { class: 'dl bad' }, t('Cancelled')) : null,
						j.TransferAtRisk ? h('span', { class: 'dl bad' }, t('TransferRisk')) : null,
					),
				);
				patch(wrap, row, state.Open === i ? detail(j, i) : null);
				return wrap;
			}),
		);
	}

	async function run() {
		state.Open = -1;
		if (!state.From || !state.To) return draw();
		state.Result = null;
		draw();
		ctl?.abort();
		ctl = new AbortController();
		store.Update('recent', (r) => {
			r.Plans = [{ From: state.From, To: state.To }, ...r.Plans.filter((p) => !sameJourney(p, state))].slice(0, 6);
		});
		try {
			state.Result = await api('/api/plan', { signal: ctl.signal, params: { from: state.From.Spec, to: state.To.Spec, time: state.Time ?? undefined, providers, limit: 6 } });
		} catch (e) {
			if (isAbort(e)) return;
			state.Result = { Journeys: [], Error: 'failed' };
		}
		draw();
	}

	if (state.From && state.To && (!state.Result || nowSec() - (state.Result.Time ?? 0) > 120)) run();
	else draw();

	const fromPoint = (p) => (p.Stop ? { Label: p.Stop.Name, Spec: p.Stop.Id, Lat: p.Lat, Lon: p.Lon } : { Label: t('MapPoint'), Spec: `${p.Lat.toFixed(5)},${p.Lon.toFixed(5)}`, Lat: p.Lat, Lon: p.Lon });
	const stopFeed = stopsFeed(providers);
	whenMap().then(drawPins);
	on('point', (p) => {
		if (pickMode) {
			const key = pickMode;
			pickMode = null;
			setCursor('');
			ctx.setSnap?.('half');
			setPlace(key, fromPoint(p), true);
			return;
		}
		const place = fromPoint(p);
		const pick = (key) => {
			closePopup();
			setPlace(key, place, true);
		};
		popup(p.Lat, p.Lon, h('div', { class: 'mpop-in' },
			h('div', { class: 'mpop-t' }, place.Label),
			h('div', { class: 'mpop-b' },
				h('button', { class: 'chip', onclick: () => pick('From') }, h('span', { class: 'mk' }), t('From')),
				h('button', { class: 'chip', onclick: () => pick('To') }, h('span', { class: 'mk to' }), t('To')),
			),
		));
	});

	return () => {
		ctl?.abort();
		stopFeed();
		on('point', null);
		closePopup();
		setCursor('');
		setPin('from', null);
		setPin('to', null);
		setRoute(null, []);
	};
}
