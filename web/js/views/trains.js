import { favOnly, favoriteDepartures } from '../core/favorites.js';
import { h, icon, patch, toast } from '../core/dom.js';
import { modern } from '../core/design.js';
import { t } from '../core/i18n.js';
import { api, isAbort } from '../core/api.js';
import { findPlaces } from '../core/find.js';
import { store } from '../core/store.js';
import { usableIds, provider, usable } from '../core/catalog.js';
import { LiveTask } from '../core/live.js';
import { lastPosition, requestPosition, permissionState } from '../core/location.js';
import { hm, delayText } from '../core/format.js';
import { placeRow, favStop, alertCard, section, skeleton, empty, staleNote, topBar, iconButton, badge, note, searchField } from '../ui/components.js';
import { flyTo, setMe, on, whenMap } from '../ui/map.js';
import { stopHash, mapStopHash, mapFeed, addRecentPlace, favoriteTripRows } from './shared.js';
import { statusNotes } from './home.js';

let framedOnce = false;

export function mount(el, args, ctx) {
	const providers = usableIds('rail');
	const field = searchField({ placeholder: t('SearchStation'), label: t('SearchStation'), onInput: () => onSearch() });
	const search = field.input;
	const results = h('div', { class: 'multi' });
	const body = h('div', { class: 'multi' });
	patch(el, topBar({ title: t('Trains') }), h('div', { class: 'searchbar' }, field.el), results, body);

	if (!providers.length) {
		patch(body, empty(t('NoData')));
		return () => {};
	}

	const parts = { notes: h('div'), dis: h('div'), favs: h('div'), near: h('div') };
	patch(parts.notes, statusNotes(usable('rail')));
	patch(body, parts.notes, parts.dis, parts.favs, parts.near);

	let ctl = null, timer = 0;
	function onSearch() {
		clearTimeout(timer);
		const q = search.value.trim();
		if (q.length < 2) {
			ctl?.abort();
			patch(results);
			body.classList.remove('hide');
			return;
		}
		timer = setTimeout(async () => {
			ctl?.abort();
			ctl = new AbortController();
			try {
				const numeric = /\d/.test(q);
				const [st, tr] = await Promise.all([
					numeric ? { Places: [] } : findPlaces(q, { signal: ctl.signal, providers }),
					numeric || q.length >= 3 ? api('/api/trips/search', { signal: ctl.signal, params: { q, providers } }).catch(() => ({ Trips: [] })) : { Trips: [] },
				]);
				body.classList.add('hide');
				patch(results,
					tr.Trips.map((x) => h('button', { class: 'row', onclick: () => ctx.go(`trip/${x.Provider}/${encodeURIComponent(x.Trip)}`) }, badge(x.Line, 'big'), h('div', { class: 'main' }, h('span', { class: 't1' }, `${x.From} → ${x.Headsign}`), h('span', { class: 't2' }, `${hm(x.Departure)} – ${hm(x.Arrival)}`)), icon('chev', 's'))),
					st.Places.map((p) => placeRow(p, () => {
						addRecentPlace({ Key: p.Key, Name: p.Name, Stops: p.Stops, Lat: p.Lat, Lon: p.Lon, Modes: p.Modes, Category: 'rail' });
						ctx.go(stopHash(p.Stops));
					}, { departures: false, query: q })),
					!tr.Trips.length && !st.Places.length ? empty(t('NoResults'), 'search') : null,
				);
			} catch (e) {
				if (!isAbort(e)) patch(results, empty(t('Error'), 'alert'));
			}
		}, 220);
	};

	const tasks = [];
	tasks.push(new LiveTask(async (signal) => {
		const ids = providers.filter((id) => provider(id)?.Capabilities.Alerts);
		if (!ids.length) return 600;
		const r = await api('/api/disruptions', { signal, params: { providers: ids, threshold: 10 } });
		const delayed = r.Items.filter((x) => x.Kind === 'delayed').flatMap((x) => x.Items.map((i) => ({ ...i, Line: x.Lines[0] }))).sort((a, b) => b.Delay - a.Delay);
		const other = r.Items.filter((x) => x.Kind !== 'delayed');
		patch(parts.dis,
			other.length ? modern ? alertCard(other.length, other.slice(0, 3).map((x) => x.Header || x.Lines.join(', ')).join(' · '), () => ctx.go('disruptions/rail')) : h('button', { class: 'note warn', style: { width: '100%', textAlign: 'left' }, onclick: () => ctx.go('disruptions/rail') }, icon('alert'), h('div', { style: { flex: 1 } }, h('b', null, `${t('Disruptions')} · ${other.length}`)), icon('chev', 's')) : null,
			delayed.length ? section(t('DelayedServices'), h('div', null, delayed.slice(0, 4).map((d) => h('button', { class: 'row', onclick: () => ctx.go(`trip/${providers[0]}/${encodeURIComponent(d.Trip)}`) }, h('span', { class: 'badge train' }, d.Line), h('div', { class: 'main' }, h('span', { class: 't1' }, d.Headsign)), h('span', { class: 'dl bad' }, delayText(d.Delay))))), delayed.length > 4 ? { Label: `${delayed.length}`, onClick: () => ctx.go('disruptions/rail') } : null) : null,
		);
		return r.Refresh ?? 120;
	}, { interval: 120 }));

	// Read again each time: a train or station added or removed elsewhere shows here at once.
	{
		const favTask = new LiveTask(async (signal) => {
			const favs = store.Get('favorites').Stops.filter((s) => s.Category === 'rail');
			const favTrains = (store.Get('favorites').Trips ?? []).filter((x) => x.Category === 'rail');
			if (!favs.length && !favTrains.length) {
				patch(parts.favs);
				return 60;
			}
			const rows = await Promise.all(favs.map(async (f) => ({ ...f, Stops: f.Ids, Departures: (await favoriteDepartures(f, { signal, window: 4 * 3600 }).catch(() => ({ Items: [] }))).Items })));
			patch(parts.favs, section(t('Favorites'), h('div', null, favoriteTripRows(favTrains, ctx.go), rows.map((p) => (modern ? favStop : placeRow)(p, () => ctx.go(stopHash(p.Ids, favOnly(p))))))));
			return 60;
		}, { interval: 60 });
		tasks.push(favTask);
		const offFav = store.On('favorites', () => favTask.Now());
		tasks.push({ Stop: offFav });
	}

	const nearBody = h('div', null, skeleton(3));
	const startNear = () => {
		patch(parts.near, section(t('Nearby'), nearBody));
		tasks.push(new LiveTask(async (signal) => {
			const p = lastPosition();
			if (!p) return 60;
			setMe(p);
			const r = await api('/api/stops/nearby', { signal, params: { lat: p.Lat.toFixed(4), lon: p.Lon.toFixed(4), providers, radius: 3000, departures: 3, limit: 4 } });
			patch(nearBody, staleNote(r), r.Places.length ? r.Places.map((pl) => placeRow(pl, () => ctx.go(stopHash(pl.Stops)))) : empty(t('NoResults')));
			return r.Refresh;
		}, { interval: 60 }));
	};
	permissionState().then((st) => {
		if (st === 'granted' || lastPosition()) startNear();
		else if (st !== 'denied') patch(parts.near, section(t('Nearby'), h('button', { class: 'row', onclick: async () => {
			try {
				const p = await requestPosition();
				startNear();
				whenMap().then(() => flyTo(p.Lat, p.Lon, 13));
			} catch {
				toast(t('LocationDenied'));
			}
		} }, icon('locate'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('LocationAllow'))), icon('chev', 's'))));
	});

	const feed = mapFeed(providers, { liveOnly: true });
	if (!framedOnce) whenMap().then(() => {
		const p = lastPosition();
		if (p) flyTo(p.Lat, p.Lon, 9);
	});
	framedOnce = true;
	on('stop', (id, o) => ctx.go(mapStopHash(id, o)));
	on('vehicle', (id) => {
		if (!id) return;
		const [p, ref] = id.split('|');
		ctx.go(`trip/${p}/${encodeURIComponent(ref)}`);
	});

	return () => {
		for (const tk of tasks) tk.Stop();
		feed();
		ctl?.abort();
		on('stop', null);
		on('vehicle', null);
	};
}
