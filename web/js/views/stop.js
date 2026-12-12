import { h, icon, patch, toast } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { store } from '../core/store.js';
import { provider } from '../core/catalog.js';
import { LiveTask } from '../core/live.js';
import { normalize } from '../core/text.js';
import { hm, nowSec } from '../core/format.js';
import { departureRow, skeleton, empty, iconButton, note, badge, since, modeIcons, lineColor } from '../ui/components.js';
import { flyTo, fit, setStops, setVehicles, setLines, on, whenMap } from '../ui/map.js';
import { favoriteStop, toggleFavoriteStop, stopHash, vehicleItem } from './shared.js';
import { addWatch, removeWatch, findWatch } from './notify.js';

export function todayKey(offsetDays = 0) {
	return Number(new Date((nowSec() + offsetDays * 86400) * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' }).replaceAll('-', ''));
}

export function directionLabel(items, stopId, fallback) {
	const heads = [...new Set(items.filter((d) => d.Stop?.Id === stopId).map((d) => d.Headsign).filter(Boolean))];
	if (heads.length) return `→ ${heads.slice(0, 2).join(', ')}${heads.length > 2 ? '…' : ''}`;
	return fallback;
}

export function mount(el, args, ctx) {
	const ids = (args[0] ?? '').split(',').filter(Boolean);
	const providerIds = [...new Set(ids.map((id) => id.split(':')[0]))];
	const category = provider(providerIds[0])?.Category ?? 'city';
	const rail = category === 'rail';
	let mode = 'dep';
	let filter = '';
	let only = '';
	let last = null;
	let offline = !navigator.onLine;
	let place = { Name: '', Stops: ids, Modes: [] };

	const title = h('h1', null, ' ');
	const star = iconButton('star', t('Favorites'), () => {
		const added = toggleFavoriteStop(place, category);
		star.classList.toggle('on', added);
		toast(added ? t('Saved') : t('Removed'));
	}, !!favoriteStop(ids), 'star');
	const watchKey = { Type: 'stop', StopId: ids[0] };
	const bell = iconButton('bell', t('NotifyDelays'), async () => {
		const w = findWatch(watchKey);
		if (w) {
			await removeWatch(w);
			bell.classList.remove('on');
			toast(t('NotifyOff'));
		} else if (await addWatch({ ...watchKey, Label: place.Name, ThresholdMin: store.Get('settings').Notify.Threshold })) {
			bell.classList.add('on');
			toast(t('NotifySet'));
		}
	}, !!findWatch(watchKey), 'live-only');
	const hasRt = providerIds.some((id) => provider(id)?.Capabilities.RealtimeDepartures);
	const hasVehicles = providerIds.some((id) => provider(id)?.Capabilities.VehiclePositions);
	const top = h('div', { class: 'top' }, iconButton('back', 'Back', ctx.back), title, hasRt ? bell : null, star);
	const sub = h('div', { class: 'kv' });
	const chips = h('div');
	const seg = rail ? h('div', { class: 'seg', style: { marginBottom: '6px' } },
		['dep', 'arr'].map((m) => h('button', { 'aria-pressed': m === mode ? 'true' : 'false', onclick: (e) => {
			mode = m;
			for (const b of seg.children) b.setAttribute('aria-pressed', b === e.currentTarget ? 'true' : 'false');
			patch(list, skeleton(6));
			task.Now();
		} }, t(m === 'dep' ? 'Departures' : 'Arrivals')))) : null;
	const filterInput = h('input', { type: 'search', placeholder: t('Direction'), 'aria-label': t('Direction'), autocomplete: 'off' });
	const filterBar = h('label', { class: 'search hide', style: { marginBottom: '6px' } }, icon('search', 's'), filterInput);
	filterInput.addEventListener('input', () => {
		filter = normalize(filterInput.value);
		draw();
	});
	const ttButton = h('button', { class: 'row', onclick: () => ctx.go(`timetable/${encodeURIComponent(ids.join(','))}`) }, icon('list'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('FullTimetable'))), icon('chev', 's'));
	const notes = h('div');
	const list = h('div', null, skeleton(6));
	patch(el, top, sub, chips, seg, filterBar, notes, list, ttButton);

	function visible(items) {
		let out = only ? items.filter((d) => d.Stop?.Id === only) : items;
		if (filter) out = out.filter((d) => normalize(`${d.Line.Name} ${d.Headsign} ${d.Number ?? ''}`).includes(filter));
		return out;
	}

	function drawChips(items) {
		const stopIds = [...new Set(items.map((d) => d.Stop?.Id).filter(Boolean))];
		if (stopIds.length < 2) return patch(chips);
		patch(chips, h('div', { class: 'chips', style: { margin: '0 -16px 6px' } },
			h('button', { class: `chip ${only ? '' : 'on'}`, onclick: () => { only = ''; draw(); } }, t('AllDirections')),
			stopIds.map((id) => {
				const d = items.find((x) => x.Stop?.Id === id);
				return h('button', { class: `chip ${only === id ? 'on' : ''}`, onclick: () => { only = id; draw(); } }, directionLabel(items, id, d?.Stop?.Platform ? `${t('Platform')} ${d.Stop.Platform}` : id));
			})));
	}

	function draw() {
		if (!last) return;
		drawChips(last.Items);
		const items = visible(last.Items);
		patch(list, items.length ? items.map((d) => departureRow(d, () => ctx.go(`trip/${d.Provider}/${encodeURIComponent(d.Trip)}/${d.Seq}`), { showStop: false })) : empty(t('NoResults')));
		vehicles.Now();
	}

	function drawHeader(r) {
		const s = r.Stops[0];
		if (!s) return;
		place = { Name: s.Name, Stops: ids, Modes: [...new Set(r.Stops.flatMap((x) => x.Modes ?? []))], Lat: s.Lat, Lon: s.Lon };
		title.textContent = s.Name;
		const fetched = Math.max(0, ...(r.Realtime ?? []).map((x) => x.FetchedAt ?? 0));
		const status = offline ? h('span', { class: 'pill' }, icon('offline', 's'), t('Offline')) : r.Realtime?.length ? h('span', { class: 'pill live' }, h('span', { class: 'livedot' }), t('Live'), fetched ? [' · ', since(fetched)] : null) : h('span', { class: 'pill' }, t('Scheduled'));
		patch(sub, ...modeIcons(place.Modes), status);
	}

	async function offlineTimetable(signal) {
		const r = await api('/api/timetable', { signal, params: { stops: ids, date: todayKey() } });
		const now = nowSec() - 60;
		const items = r.Items.filter((d) => d.Time >= now).slice(0, 60).map((d) => ({ ...d, Id: `${d.Trip}:${d.Seq}`, Scheduled: d.Time, Predicted: null, Delay: null, Status: 'scheduled' }));
		return { Items: items, Stops: r.Stops, Realtime: [], Errors: r.Errors };
	}

	async function loadLines(items) {
		const served = new Set(items.map((d) => d.Stop?.Id).filter(Boolean));
		const lines = [...new Map(items.map((d) => [`${d.Provider}|${d.Line.Id}`, d])).values()].slice(0, 14);
		lines.sort((a, b) => String(a.Line.Name).localeCompare(String(b.Line.Name), undefined, { numeric: true }));
		const got = await Promise.all(lines.map((d) => api(`/api/lines/${encodeURIComponent(d.Provider)}/${encodeURIComponent(d.Line.Id)}`, { ttl: 600000 }).then((l) => ({ d, l }), () => null)));
		const ok = got.filter((x) => x && x.l.Patterns.some((p) => p.ShapeExact));
		const n = ok.length;
		const bands = [];
		ok.forEach(({ d, l }, i) => {
			for (const p of l.Patterns) {
				if (!p.ShapeExact || !p.Stops.some((st) => served.has(st.Id))) continue;
				bands.push({ Shape: p.Shape, Color: lineColor(d.Line), K: i - (n - 1) / 2 });
			}
		});
		if (!stopped) setLines(bands);
	}

	let stopped = false;
	let first = true;
	let framed = false;
	let prefetched = false;
	const task = new LiveTask(async (signal) => {
		let r;
		offline = !navigator.onLine;
		try {
			r = offline ? null : await api('/api/departures', { signal, params: { stops: ids, limit: rail ? 40 : 60, mode, window: rail ? 6 * 3600 : 3 * 3600 } });
			if (r?.$Stale) offline = true;
		} catch (e) {
			if (e.name === 'AbortError') throw e;
			offline = true;
		}
		if (offline) {
			try {
				r = await offlineTimetable(signal);
			} catch (e) {
				if (e.name === 'AbortError') throw e;
				if (!r) {
					patch(notes, note(t('Offline'), t('Error')));
					patch(list);
					return 30;
				}
			}
		} else if (!prefetched) {
			prefetched = true;
			api('/api/timetable', { params: { stops: ids, date: todayKey() } }).catch(() => null);
		}
		document.documentElement.classList.toggle('offline', offline);
		last = r;
		drawHeader(r);
		const s = r.Stops[0];
		if (s && first && !offline) loadLines(r.Items);
		if (s && first) {
			first = false;
			setStops(r.Stops.map((x) => ({ Id: x.Id, Name: x.Name, Lat: x.Lat, Lon: x.Lon, Sel: true })));
			whenMap().then(() => flyTo(s.Lat, s.Lon, 16.5));
		}
		filterBar.classList.toggle('hide', r.Items.length < 15);
		patch(notes, offline ? note(t('OfflineTimetable')) : r.Errors.length && !r.Items.length ? note(t('Error')) : null);
		draw();
		return offline ? 30 : r.Refresh ?? 60;
	}, { interval: 30, min: 10 });

	const vehicles = new LiveTask(async (signal) => {
		const s = last?.Stops?.[0];
		const est = store.Get('settings').ShowEstimated;
		if (!s || offline || (!hasVehicles && !est)) {
			setVehicles([]);
			return 60;
		}
		const trips = new Set(visible(last.Items).map((d) => `${d.Provider}|${d.Trip}`));
		const span = rail ? 1.2 : 0.12;
		const bbox = [s.Lat - span, s.Lon - span * 1.5, s.Lat + span, s.Lon + span * 1.5];
		const r = await api('/api/vehicles', { signal, params: { bbox: bbox.map((x) => x.toFixed(4)), providers: providerIds, estimated: est ? 1 : 0, limit: 400 } });
		const coming = r.Vehicles.filter((v) => v.Trip && trips.has(`${v.Provider}|${v.Trip}`));
		setVehicles(coming.map(vehicleItem));
		if (!framed && coming.length) {
			framed = true;
			const order = new Map(visible(last.Items).map((d, i) => [`${d.Provider}|${d.Trip}`, i]));
			const near = (v) => Math.abs(v.Lat - s.Lat) < 0.012 && Math.abs(v.Lon - s.Lon) < 0.018;
			const next = coming.filter(near).sort((a, b) => order.get(`${a.Provider}|${a.Trip}`) - order.get(`${b.Provider}|${b.Trip}`)).slice(0, 2);
			if (next.length) whenMap().then(() => fit([[s.Lat, s.Lon], ...next.map((v) => [v.Lat, v.Lon])], 16.5));
		}
		return r.Refresh ?? 15;
	}, { interval: 15, min: 5 });

	const tick = setInterval(() => document.visibilityState === 'visible' && draw(), 15000);
	const goOnline = () => task.Now();
	addEventListener('online', goOnline);
	addEventListener('offline', goOnline);
	on('stop', (id) => id && !ids.includes(id) && ctx.go(stopHash([id]), { replace: true }));
	on('vehicle', (id) => {
		if (!id) return;
		const [p, r] = id.split('|');
		const d = last?.Items.find((x) => x.Provider === p && x.Trip === r);
		ctx.go(`trip/${p}/${encodeURIComponent(r)}${d ? `/${d.Seq}` : ''}`);
	});

	return () => {
		stopped = true;
		setLines([]);
		task.Stop();
		vehicles.Stop();
		clearInterval(tick);
		removeEventListener('online', goOnline);
		removeEventListener('offline', goOnline);
		on('stop', null);
		on('vehicle', null);
		setVehicles([]);
	};
}
