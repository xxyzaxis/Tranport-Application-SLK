import { h, icon, patch, toast } from '../core/dom.js';
import { modern } from '../core/design.js';
import { cfg } from '../core/remote.js';
import { t } from '../core/i18n.js';
import { api, isAbort } from '../core/api.js';
import { findPlaces } from '../core/find.js';
import { store } from '../core/store.js';
import { city, enabled, usable, usableIds, provider, getCatalog } from '../core/catalog.js';
import { LiveTask } from '../core/live.js';
import { lastPosition, requestPosition, watchPosition, permissionState } from '../core/location.js';
import { dateLabel, nowSec, hm } from '../core/format.js';
import { normalize } from '../core/text.js';
import { placeRow, section, skeleton, empty, note, staleNote, topBar, badge, ticketButtons, newsItems, searchField, favCard, favStop, alertCard } from '../ui/components.js';
import { flyTo, movedSince, setMe, on, whenMap } from '../ui/map.js';
import { homeParts } from '../core/layout.js';
import { pref } from '../core/prefs.js';
import { currentPlan } from '../core/plans.js';
import { allWays, cityWithoutBuses, setWays } from '../core/ways.js';
import { favOnly, favoriteDepartures } from '../core/favorites.js';
import { smartBox } from './smart.js';
import { stopHash, mapStopHash, mapFeed, addRecentPlace, favoriteTripRows, openTrip } from './shared.js';
import { openVoice, voiceSupported } from '../ui/voice.js';

export function statusNotes(providers) {
	const out = [];
	const today = Number(new Date(nowSec() * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' }).replaceAll('-', ''));
	for (const p of providers) {
		const s = p.Status;
		if (!s) continue;
		if (s.ValidTo && s.ValidTo < today) out.push(note(`${p.Short}: ${t('TimetableExpired')} (${dateLabel(s.ValidTo)})`, null, 'warn'));
		else if (s.ValidFrom && s.ValidFrom > today) out.push(note(`${p.Short}: ${t('TimetableStarts', { date: dateLabel(s.ValidFrom) })}`, null, 'warn'));
		else if (s.ServiceToday === false) out.push(note(`${p.Short}: ${t('NoServiceToday')}`, null, 'warn'));
	}
	return out;
}

const framed = new Set();
// The map has shown where the person is. Until then the first position moves it there.
let met = false;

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

	const results = h('div', { class: 'multi' });
	const body = h('div', { class: 'multi' });
	const header = topBar({ title: category === 'city' ? (c?.Name ?? t('City')) : t('SAD') });
	const field = searchField({ placeholder: t(category === 'regional' ? 'SearchRegional' : 'Search'), label: t('Search'), onInput: (v) => onSearch(v) });
	const search = field.input;
	search.addEventListener('focus', () => !search.value.trim() && showRecent());
	const searchBar = h('div', { class: 'searchbar' }, field.el);
	const smart = smartBox({ go: ctx.go, openPlace: (p) => openPlace(p) });
	// One tap to a plan with everything that serves this city.
	const ways = category === 'city' && cfg('TabPlanner') ? allWays() : [];
	const plan = category === 'city' && cfg('TabPlanner') ? currentPlan() : null;
	const myPlan = plan ? h('button', { class: 'row planrow', type: 'button', onclick: () => ctx.go('planner') }, h('span', { class: 'ico' }, icon('flag')), h('div', { class: 'main' }, h('span', { class: 't1' }, `${plan.From.Label} → ${plan.To.Label}`), h('span', { class: 't2' }, [t('PN_Mine'), plan.Trip ? `${hm(plan.Trip.Departure)} – ${hm(plan.Trip.Arrival)}` : ''].filter(Boolean).join(' · '))), icon('chev', 's')) : null;
	const planBtn = ways.length ? h('div', { class: 'gobox' }, h('button', { class: 'plango', type: 'button', onclick: () => {
		setWays(ways);
		sessionStorage.setItem('sp.newplan', '1');
		ctx.go('planner');
	} }, icon('route'), h('span', null, h('b', null, t('PL_Where')), h('small', null, t('PL_WhereSub')))),
		voiceSupported() ? h('button', { class: 'gosay', type: 'button', 'aria-label': t('PL_Say'), title: t('PL_Say'), onclick: () => openVoice({ onRoute: (r) => openTrip(r, ctx.go), onText: (text) => {
			search.value = text;
			search.dispatchEvent(new Event('input'));
			search.focus();
		} }) }, icon('mic')) : null) : null;
	const [firstPart] = homeParts().filter((x) => x.On);
	const planTop = firstPart?.Id === 'plan';
	patch(el, header, planTop ? planBtn : null, searchBar, smart.el, results, body);

	function showRecent() {
		const recent = store.Get('recent').Places.filter((p) => !p.Category || p.Category === category).slice(0, 5);
		if (!recent.length) return;
		patch(results, section(t('Recent'), h('div', null, recent.map((p) => h('button', { class: 'row', onclick: () => openPlace(p) }, h('span', { class: 'ico' }, icon('history')), h('div', { class: 'main' }, h('span', { class: 't1' }, p.Name)), icon('chev', 's'))))));
	}

	const live = { favs: h('div'), disruptions: h('div'), nearby: h('div'), notes: h('div'), ops: h('div') };

	if (category === 'regional') {
		const ops = usable('regional');
		if (ops.length > 1) {
			const draw = () => patch(live.ops, h('div', { class: 'chips tabsrow', style: modern ? null : { margin: '6px -16px 0' } },
				h('button', { class: `chip ${operator ? '' : 'on'}`, onclick: () => { operator = ''; sessionStorage.setItem('sp.op', ''); draw(); refreshAll(); } }, t('All')),
				ops.map((p) => h('button', { class: `chip ${operator === p.Id ? 'on' : ''}`, onclick: () => { operator = p.Id; sessionStorage.setItem('sp.op', p.Id); draw(); refreshAll(); } }, p.Short)),
			));
			draw();
		}
	}

	const notes = [];
	if (category === 'city' && cityWithoutBuses(c) && !cityProviders.length) notes.push(note(t('PL_NoCity', { city: c.Name }), null, 'warn'));
	if (noCityData && cityProviders.length) notes.push(note(t('NoCityData', { name: cityProviders[0].Short }), fallbackIds.length ? t('NoCityDataSub') : null));
	if (!scope().length) notes.push(empty(t('NoData')));
	notes.push(...statusNotes(usable(category)));
	patch(live.notes, notes);

	const parts = homeParts().filter((x) => x.On).map((x) => x.Id);
	const shown = (id) => parts.includes(id);
	const part = {
		plan: planTop ? myPlan : [planBtn, myPlan],
		news: live.disruptions,
		favorites: live.favs,
		tickets: ticketButtons(usable(category)),
		nearby: live.nearby,
		lines: category !== 'rail' && providers.length ? section(t('Lines'), h('button', { class: 'row', onclick: () => ctx.go(`lines/${category}`) }, h('span', { class: 'ico' }, icon(category === 'city' ? 'bus' : 'coach')), h('div', { class: 'main' }, h('span', { class: 't1' }, t('AllLines'))), icon('chev', 's'))) : null,
	};
	patch(body, live.ops, live.notes, parts.map((id) => part[id]), h('button', { class: 'editrow', type: 'button', onclick: () => ctx.go('settings/layout') }, icon('sliders', 's'), t('L_Edit')));

	let searchCtl = null;
	let searchTimer = 0;
	function onSearch(value) {
		clearTimeout(searchTimer);
		smart.clear();
		const q = value.trim();
		if (q.length < 2) {
			searchCtl?.abort();
			patch(results);
			body.classList.remove('hide');
			if (!q && document.activeElement === search) showRecent();
			return;
		}
		searchTimer = setTimeout(async () => {
			searchCtl?.abort();
			searchCtl = new AbortController();
			const pos = lastPosition();
			try {
				const digits = /\d/.test(q);
				const tripScope = [...new Set([...(category === 'regional' ? scope() : []), ...usableIds('rail')])];
				const [r, tr, ln] = await Promise.all([
					findPlaces(q, { signal: searchCtl.signal, providers: scope(), pos }),
					tripScope.length && (digits || q.length >= 4) ? api('/api/trips/search', { signal: searchCtl.signal, params: { q, providers: tripScope } }).catch(() => ({ Trips: [] })) : { Trips: [] },
					scope().length ? api('/api/lines', { ttl: 600000, params: { providers: scope() } }).catch(() => ({ Lines: [] })) : { Lines: [] },
				]);
				body.classList.add('hide');
				const nq = normalize(q).replace(/\s+/g, '');
				const lines = (ln.Lines ?? []).filter((l) => {
					const name = normalize(String(l.Name)).replace(/\s+/g, '');
					return digits ? name === nq || (nq.length >= 3 && name.startsWith(nq)) : nq.length >= 3 && normalize(`${l.Destinations.join(' ')} ${l.Long}`).replace(/\s+/g, '').includes(nq);
				}).slice(0, 8);
				const lineRows = lines.map((l) => h('button', { class: 'row', onclick: () => ctx.go(`line/${l.Provider}/${encodeURIComponent(l.Id)}`) }, badge(l, 'big'), h('div', { class: 'main' }, h('span', { class: 't1' }, l.Destinations.join(' ↔ ') || l.Long), h('span', { class: 't2' }, provider(l.Provider)?.Short ?? '')), icon('chev', 's')));
				const tripRows = tr.Trips.slice(0, 10).map((x) => h('button', { class: 'row', onclick: () => ctx.go(`trip/${x.Provider}/${encodeURIComponent(x.Trip)}`) }, badge(x.Line, 'big'), h('div', { class: 'main' }, h('span', { class: 't1' }, `${x.From} → ${x.Headsign}`), h('span', { class: 't2' }, `${hm(x.Departure)} – ${hm(x.Arrival)}${x.Number && !String(x.Line.Name).includes(x.Number) ? ` · ${t('TrainNo')} ${x.Number}` : ''}`)), icon('chev', 's')));
				const stations = r.Places.filter((p) => p.Modes?.includes('train'));
				const stops = r.Places.filter((p) => !p.Modes?.includes('train'));
				const rows = (list) => h('div', null, list.map((p) => placeRow(p, () => openPlace(p), { departures: false, query: q })));
				const any = r.Places.length || lineRows.length || tripRows.length;
				const found = [lineRows.length ? section(t('Lines'), h('div', null, lineRows)) : null, tripRows.length ? section(t('Connections'), h('div', null, tripRows)) : null];
				const places = [stops.length ? section(t('StopsTitle'), rows(stops)) : null, stations.length ? section(t('Rail'), rows(stations)) : null];
				patch(results, any ? (digits ? [...found, ...places] : [...places, ...found]) : empty(t('NoResults'), 'search'));
				smart.run(q, !!any, r.Places.map((p) => p.Stops.join()));
			} catch (e) {
				if (!isAbort(e)) patch(results, empty(t('Error'), 'alert'));
			}
		}, 220);
	}

	function openPlace(p) {
		addRecentPlace({ Key: p.Key ?? p.Name, Name: p.Name, Stops: p.Stops, Lat: p.Lat, Lon: p.Lon, Modes: p.Modes, Category: category });
		ctx.go(stopHash(p.Stops));
	}

	const favTask = new LiveTask(async (signal) => {
		const favs = store.Get('favorites').Stops.filter((s) => s.Category === category);
		const favLines = store.Get('favorites').Lines.filter((l) => l.Category === category);
		const favTrips = (store.Get('favorites').Trips ?? []).filter((x) => x.Category === category);
		if (!shown('favorites') || (!favs.length && !favLines.length && !favTrips.length)) {
			patch(live.favs);
			return 300;
		}
		const rows = await Promise.all(favs.map(async (f) => {
			const r = await favoriteDepartures(f, { signal }).catch((e) => (isAbort(e) ? Promise.reject(e) : null));
			return { ...f, Departures: r?.Items ?? [], Stops: f.Ids, Refresh: r?.Refresh };
		}));
		const by = pref('Layout.FavSort');
		const next = (f) => f.Departures[0]?.Predicted ?? f.Departures[0]?.Scheduled ?? Infinity;
		if (by === 'soon') rows.sort((a, b) => next(a) - next(b) || 0);
		if (by === 'name') rows.sort((a, b) => a.Name.localeCompare(b.Name) || (a.Dir ?? '').localeCompare(b.Dir ?? ''));
		patch(live.favs, section(t('Favorites'), h('div', null,
			modern ? rows.map((p) => favStop(p, () => ctx.go(stopHash(p.Ids, favOnly(p))))) : rows.length ? h('div', { class: 'favs' }, rows.map((p) => favCard(p, () => ctx.go(stopHash(p.Ids, favOnly(p)))))) : null,
			modern ? favLines.map((l) => h('button', { class: 'row', onclick: () => ctx.go(`line/${l.Provider}/${encodeURIComponent(l.Id)}`) }, badge(l, 'big'), h('div', { class: 'main' }, h('span', { class: 't1' }, (l.Destinations ?? []).join(' ↔ ') || l.Name), h('span', { class: 't2' }, provider(l.Provider)?.Short ?? '')), icon('chev', 's'))) : favLines.length ? h('div', { class: 'chips', style: { margin: '8px -16px 2px' } }, favLines.map((l) => h('button', { class: 'chip', onclick: () => ctx.go(`line/${l.Provider}/${encodeURIComponent(l.Id)}`) }, badge(l), l.Destinations?.[0] ?? ''))) : null,
			favoriteTripRows(favTrips, ctx.go),
		)));
		return Math.min(60, ...rows.map((r) => r.Refresh ?? 60));
	}, { interval: 30 });
	cleanups.push(() => favTask.Stop());

	const disTask = new LiveTask(async (signal) => {
		const ids = scope().filter((id) => provider(id)?.Capabilities.Alerts);
		if (!ids.length || !shown('news')) return 600;
		const r = await api('/api/disruptions', { signal, params: { providers: ids } });
		const n = r.Items.length;
		const open = () => ctx.go(`disruptions/${category}/${ids.join(',')}`);
		patch(live.disruptions, n ? alertCard(n, r.Items.slice(0, 3).map((x) => x.Header || x.Lines.join(', ')).join(' · '), open) : null, newsItems(r.Items, open));
		return r.Refresh ?? 120;
	}, { interval: 120 });
	cleanups.push(() => disTask.Stop());

	let nearbyTask = null;
	let stopWatch = null;
	const nearbyBody = h('div');

	async function startNearby(now = false) {
		const began = Date.now();
		const show = (p, always) => {
			met = true;
			framed.add(category);
			whenMap().then(() => (always || !movedSince(began)) && flyTo(p.Lat, p.Lon, 15));
		};
		const pos = lastPosition();
		patch(live.nearby, section(t('Nearby'), nearbyBody));
		if (!nearbyBody.firstChild) patch(nearbyBody, skeleton(3));
		nearbyTask?.Stop();
		nearbyTask = new LiveTask(async (signal) => {
			const p = lastPosition();
			if (!p || !scope().length) return 60;
			const r = await api('/api/stops/nearby', { signal, params: { lat: p.Lat.toFixed(5), lon: p.Lon.toFixed(5), providers: scope(), radius: cfg(category === 'regional' ? 'NearbySad' : 'NearbyCity'), departures: cfg('NearbyDepartures'), limit: cfg('NearbyCount') } });
			patch(nearbyBody, staleNote(r), r.Places.length ? r.Places.map((pl) => placeRow(pl, () => openPlace(pl))) : empty(t('NoResults')));
			return r.Refresh;
		}, { interval: 30 });
		if (pos) {
			setMe(pos);
			if (now || !met || !framed.has(category)) show(pos, now);
		}
		stopWatch?.();
		stopWatch = watchPosition((p, moved) => {
			setMe(p);
			if (!met) show(p, false);
			if (moved) nearbyTask?.Now();
		});
	}

	function askNearby() {
		patch(live.nearby, section(t('Nearby'), h('button', { class: 'row wraptext', onclick: async () => {
			try {
				await requestPosition();
				store.Update('settings', (s) => { s.LocationAsked = true; });
				startNearby(true);
			} catch {
				toast(t('LocationDenied'));
			}
		} }, h('span', { class: 'ico' }, icon('locate')), h('div', { class: 'main' }, h('span', { class: 't1' }, t('LocationAllow')), h('span', { class: 't2' }, t('EnableLocationSub'))), icon('chev', 's'))));
	}

	if (ctx.ToCity && c) {
		met = true;
		framed.add(category);
		whenMap().then(() => flyTo(c.Lat, c.Lon, matchMedia('(min-width: 900px)').matches ? cfg('CityZoom') : cfg('CityZoom') - .7));
	}

	if (shown('nearby') && scope().length) permissionState().then((st) => {
		if (st === 'granted' || (lastPosition() && st !== 'denied')) startNearby();
		else if (st !== 'denied') askNearby();
	});

	if (!lastPosition() && c && !framed.has(category)) {
		framed.add(category);
		whenMap().then(() => flyTo(c.Lat, c.Lon, 13));
	}

	let feedStop = mapFeed(scope(), { category: null });
	on('stop', (id, o) => ctx.go(mapStopHash(id, o)));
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
		feedStop = mapFeed(scope(), {});
	}

	return () => {
		for (const c of cleanups) c();
		smart.clear();
		nearbyTask?.Stop();
		stopWatch?.();
		feedStop();
		searchCtl?.abort();
		on('stop', null);
		on('vehicle', null);
	};
}
