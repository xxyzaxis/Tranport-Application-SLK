import { h, icon, patch, toast } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { api, isAbort } from '../core/api.js';
import { store } from '../core/store.js';
import { city, enabled, usable, usableIds, provider, getCatalog } from '../core/catalog.js';
import { LiveTask } from '../core/live.js';
import { lastPosition, requestPosition, watchPosition, permissionState } from '../core/location.js';
import { dateLabel, nowSec } from '../core/format.js';
import { placeRow, section, skeleton, empty, note, staleNote, topBar, iconButton, badge, ticketButtons, newsItems } from '../ui/components.js';
import { flyTo, setMe, on, whenMap } from '../ui/map.js';
import { stopHash, mapFeed, addRecentPlace, favoriteTripRows } from './shared.js';

export function statusNotes(providers) {
	const out = [];
	const today = Number(new Date(nowSec() * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' }).replaceAll('-', ''));
	for (const p of providers) {
		const s = p.Status;
		if (!s) continue;
		if (s.ValidTo && s.ValidTo < today) out.push(note(`${p.Short}: ${t('TimetableExpired')}`, null, 'warn'));
		else if (s.ValidFrom && s.ValidFrom > today) out.push(note(`${p.Short}: ${t('TimetableStarts', { date: dateLabel(s.ValidFrom) })}`, null, 'warn'));
		else if (s.ServiceToday === false) out.push(note(`${p.Short}: ${t('NoServiceToday')}`, null, 'warn'));
	}
	return out;
}

export function mount(el, args, ctx) {
	const category = ctx.Name === 'sad' ? 'regional' : 'city';
	const c = city();
	const cityProviders = (getCatalog()?.Providers ?? []).filter((p) => p.Category === 'city' && c && p.Cities.includes(c.Id));
	let providers = usableIds(category);
	const noCityData = category === 'city' && !providers.length;
	const fallbackIds = noCityData ? usableIds(null) : null;
	let operator = sessionStorage.getItem('sp.op') || '';
	if (operator && !providers.includes(operator)) operator = '';
	const scope = () => (category === 'regional' && operator ? [operator] : fallbackIds ?? providers);
	const cleanups = [];

	const search = h('input', { type: 'search', placeholder: t(category === 'regional' ? 'SearchRegional' : 'Search'), enterkeyhint: 'search', 'aria-label': t('Search'), autocomplete: 'off' });
	const results = h('div');
	const body = h('div');
	const header = topBar({ title: category === 'city' ? (c?.Name ?? t('City')) : t('SAD'), actions: [iconButton('gear', t('Settings'), () => ctx.go('settings'))] });
	const searchBar = h('div', { style: { display: 'flex', gap: '8px', marginBottom: '4px' } }, h('label', { class: 'search' }, icon('search', 's'), search));
	patch(el, header, searchBar, results, body);

	const live = { favs: h('div'), disruptions: h('div'), nearby: h('div'), notes: h('div'), ops: h('div') };

	if (category === 'regional') {
		const ops = usable('regional');
		if (ops.length > 1) {
			const draw = () => patch(live.ops, h('div', { class: 'chips', style: { margin: '6px -16px 0' } },
				h('button', { class: `chip ${operator ? '' : 'on'}`, onclick: () => { operator = ''; sessionStorage.setItem('sp.op', ''); draw(); refreshAll(); } }, t('All')),
				ops.map((p) => h('button', { class: `chip ${operator === p.Id ? 'on' : ''}`, onclick: () => { operator = p.Id; sessionStorage.setItem('sp.op', p.Id); draw(); refreshAll(); } }, p.Short)),
			));
			draw();
		}
	}

	const notes = [];
	if (noCityData && cityProviders.length) notes.push(note(t('NoCityData', { name: cityProviders[0].Short }), fallbackIds.length ? t('NoCityDataSub') : null));
	if (!scope().length) notes.push(empty(t('NoData')));
	notes.push(...statusNotes(usable(category)));
	patch(live.notes, notes);

	patch(body, live.disruptions, live.ops, live.notes, ticketButtons(usable(category)), live.favs, live.nearby, category !== 'rail' && providers.length ? section(t('Lines'), h('button', { class: 'row', onclick: () => ctx.go(`lines/${category}`) }, icon(category === 'city' ? 'tram' : 'bus'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('AllLines'))), icon('chev', 's'))) : null);

	let searchCtl = null;
	let searchTimer = 0;
	search.addEventListener('input', () => {
		clearTimeout(searchTimer);
		const q = search.value.trim();
		if (q.length < 2) {
			patch(results);
			body.classList.remove('hide');
			return;
		}
		searchTimer = setTimeout(async () => {
			searchCtl?.abort();
			searchCtl = new AbortController();
			const pos = lastPosition();
			try {
				const r = await api('/api/stops/search', { signal: searchCtl.signal, params: { q, providers: scope(), lat: pos?.Lat?.toFixed(4), lon: pos?.Lon?.toFixed(4) } });
				body.classList.add('hide');
				patch(results, r.Places.length ? r.Places.map((p) => placeRow(p, () => openPlace(p), { departures: false })) : empty(t('NoResults')));
			} catch (e) {
				if (!isAbort(e)) patch(results, empty(t('Error')));
			}
		}, 220);
	});

	function openPlace(p) {
		addRecentPlace({ Key: p.Key ?? p.Name, Name: p.Name, Stops: p.Stops, Lat: p.Lat, Lon: p.Lon, Modes: p.Modes });
		ctx.go(stopHash(p.Stops));
	}

	const favTask = new LiveTask(async (signal) => {
		const favs = store.Get('favorites').Stops.filter((s) => s.Category === category);
		const favLines = store.Get('favorites').Lines.filter((l) => l.Category === category);
		const favTrips = (store.Get('favorites').Trips ?? []).filter((x) => x.Category === category);
		if (!favs.length && !favLines.length && !favTrips.length) {
			patch(live.favs);
			return 300;
		}
		const rows = await Promise.all(favs.map(async (f) => {
			const r = await api('/api/departures', { signal, params: { stops: f.Ids, limit: 3, window: 7200 } }).catch((e) => (isAbort(e) ? Promise.reject(e) : null));
			return { ...f, Departures: r?.Items ?? [], Stops: f.Ids, Refresh: r?.Refresh };
		}));
		patch(live.favs, section(t('Favorites'), h('div', null,
			favLines.length ? h('div', { class: 'chips', style: { margin: '2px -16px 6px' } }, favLines.map((l) => h('button', { class: 'chip', onclick: () => ctx.go(`line/${l.Provider}/${encodeURIComponent(l.Id)}`) }, badge(l), l.Destinations?.[0] ?? ''))) : null,
			favoriteTripRows(favTrips, ctx.go),
			rows.map((p) => placeRow(p, () => ctx.go(stopHash(p.Ids)))),
		)));
		return Math.min(60, ...rows.map((r) => r.Refresh ?? 60));
	}, { interval: 30 });
	cleanups.push(() => favTask.Stop());

	const disTask = new LiveTask(async (signal) => {
		const ids = scope().filter((id) => provider(id)?.Capabilities.Alerts);
		if (!ids.length) return 600;
		const r = await api('/api/disruptions', { signal, params: { providers: ids } });
		const n = r.Items.length;
		const open = () => ctx.go(`disruptions/${category}/${ids.join(',')}`);
		patch(live.disruptions, newsItems(r.Items, open), n ? h('button', { class: 'note warn', style: { width: '100%', textAlign: 'left' }, onclick: () => ctx.go(`disruptions/${category}/${ids.join(',')}`) }, icon('alert'), h('div', { style: { flex: 1 } }, h('b', null, `${t('Disruptions')} · ${n}`), h('div', null, r.Items.slice(0, 2).map((x) => x.Header || x.Lines.join(', ')).join(' · '))), icon('chev', 's')) : null);
		return r.Refresh ?? 120;
	}, { interval: 120 });
	cleanups.push(() => disTask.Stop());

	let nearbyTask = null;
	let stopWatch = null;
	const nearbyBody = h('div');

	async function startNearby() {
		const pos = lastPosition();
		patch(live.nearby, section(t('Nearby'), nearbyBody));
		if (!nearbyBody.firstChild) patch(nearbyBody, skeleton(3));
		nearbyTask?.Stop();
		nearbyTask = new LiveTask(async (signal) => {
			const p = lastPosition();
			if (!p || !scope().length) return 60;
			const r = await api('/api/stops/nearby', { signal, params: { lat: p.Lat.toFixed(5), lon: p.Lon.toFixed(5), providers: scope(), radius: category === 'regional' ? 2000 : 900, departures: 3, limit: 8 } });
			patch(nearbyBody, staleNote(r), r.Places.length ? r.Places.map((pl) => placeRow(pl, () => openPlace(pl))) : empty(t('NoResults')));
			return r.Refresh;
		}, { interval: 30 });
		if (pos) {
			setMe(pos);
			whenMap().then(() => flyTo(pos.Lat, pos.Lon, 15));
		}
		stopWatch?.();
		stopWatch = watchPosition((p, moved) => {
			setMe(p);
			if (moved) nearbyTask?.Now();
		});
	}

	function askNearby() {
		patch(live.nearby, section(t('Nearby'), h('button', { class: 'row', onclick: async () => {
			try {
				await requestPosition();
				store.Update('settings', (s) => { s.LocationAsked = true; });
				startNearby();
			} catch {
				toast(t('LocationDenied'));
			}
		} }, icon('locate'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('LocationAllow'))), icon('chev', 's'))));
	}

	if (scope().length) permissionState().then((st) => {
		if (st === 'granted' || (lastPosition() && st !== 'denied')) startNearby();
		else if (st !== 'denied') askNearby();
	});

	if (!lastPosition() && c) whenMap().then(() => flyTo(c.Lat, c.Lon, 13));

	let feedStop = mapFeed(scope(), { category: null, estimatedZoom: category === 'regional' ? 13 : 14 });
	on('stop', (id) => ctx.go(stopHash([id])));
	on('vehicle', (id) => {
		if (!id) return;
		const [p, ref] = id.split('|');
		ctx.go(`trip/${p}/${encodeURIComponent(ref)}`);
	});

	function refreshAll() {
		favTask.Now();
		disTask.Now();
		nearbyTask?.Now();
		feedStop();
		feedStop = mapFeed(scope(), { estimatedZoom: category === 'regional' ? 13 : 14 });
	}

	return () => {
		for (const c of cleanups) c();
		nearbyTask?.Stop();
		stopWatch?.();
		feedStop();
		searchCtl?.abort();
		on('stop', null);
		on('vehicle', null);
	};
}
