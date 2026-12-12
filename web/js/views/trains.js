import { h, icon, patch, toast } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { api, isAbort } from '../core/api.js';
import { store } from '../core/store.js';
import { usableIds, provider, usable } from '../core/catalog.js';
import { LiveTask } from '../core/live.js';
import { lastPosition, requestPosition, permissionState } from '../core/location.js';
import { hm, delayText } from '../core/format.js';
import { placeRow, section, skeleton, empty, staleNote, topBar, iconButton, badge, note } from '../ui/components.js';
import { flyTo, setMe, on, whenMap } from '../ui/map.js';
import { stopHash, mapFeed, addRecentPlace, favoriteTripRows } from './shared.js';
import { statusNotes } from './home.js';

export function mount(el, args, ctx) {
	const providers = usableIds('rail');
	const search = h('input', { type: 'search', placeholder: t('SearchStation'), enterkeyhint: 'search', 'aria-label': t('SearchStation'), autocomplete: 'off' });
	const results = h('div');
	const body = h('div');
	patch(el, topBar({ title: t('Trains'), actions: [iconButton('gear', t('Settings'), () => ctx.go('settings'))] }), h('div', { style: { display: 'flex', gap: '8px', marginBottom: '4px' } }, h('label', { class: 'search' }, icon('search', 's'), search)), results, body);

	if (!providers.length) {
		patch(body, empty(t('NoData')));
		return () => {};
	}

	const parts = { notes: h('div'), dis: h('div'), favs: h('div'), near: h('div') };
	patch(parts.notes, statusNotes(usable('rail')));
	patch(body, parts.notes, parts.dis, parts.favs, parts.near);

	let ctl = null, timer = 0;
	search.addEventListener('input', () => {
		clearTimeout(timer);
		const q = search.value.trim();
		if (q.length < 2) {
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
					numeric ? { Places: [] } : api('/api/stops/search', { signal: ctl.signal, params: { q, providers } }),
					numeric ? api('/api/trips/search', { signal: ctl.signal, params: { q, providers } }) : { Trips: [] },
				]);
				body.classList.add('hide');
				patch(results,
					tr.Trips.map((x) => h('button', { class: 'row', onclick: () => ctx.go(`trip/${x.Provider}/${encodeURIComponent(x.Trip)}`) }, badge(x.Line, 'big'), h('div', { class: 'main' }, h('span', { class: 't1' }, `${x.From} → ${x.Headsign}`), h('span', { class: 't2' }, `${hm(x.Departure)} – ${hm(x.Arrival)}`)), icon('chev', 's'))),
					st.Places.map((p) => placeRow(p, () => {
						addRecentPlace({ Key: p.Key, Name: p.Name, Stops: p.Stops, Lat: p.Lat, Lon: p.Lon, Modes: p.Modes });
						ctx.go(stopHash(p.Stops));
					}, { departures: false })),
					!tr.Trips.length && !st.Places.length ? empty(t('NoResults')) : null,
				);
			} catch (e) {
				if (!isAbort(e)) patch(results, empty(t('Error')));
			}
		}, 220);
	});

	const tasks = [];
	tasks.push(new LiveTask(async (signal) => {
		const ids = providers.filter((id) => provider(id)?.Capabilities.Alerts);
		if (!ids.length) return 600;
		const r = await api('/api/disruptions', { signal, params: { providers: ids, threshold: 10 } });
		const delayed = r.Items.filter((x) => x.Kind === 'delayed').flatMap((x) => x.Items.map((i) => ({ ...i, Line: x.Lines[0] }))).sort((a, b) => b.Delay - a.Delay);
		const other = r.Items.filter((x) => x.Kind !== 'delayed');
		patch(parts.dis,
			other.length ? h('button', { class: 'note warn', style: { width: '100%', textAlign: 'left' }, onclick: () => ctx.go('disruptions/rail') }, icon('alert'), h('div', { style: { flex: 1 } }, h('b', null, `${t('Disruptions')} · ${other.length}`)), icon('chev', 's')) : null,
			delayed.length ? section(t('DelayedServices'), h('div', null, delayed.slice(0, 4).map((d) => h('button', { class: 'row', onclick: () => ctx.go(`trip/${providers[0]}/${encodeURIComponent(d.Trip)}`) }, h('span', { class: 'badge train' }, d.Line), h('div', { class: 'main' }, h('span', { class: 't1' }, d.Headsign)), h('span', { class: 'dl bad' }, delayText(d.Delay))))), delayed.length > 4 ? { Label: `${delayed.length}`, onClick: () => ctx.go('disruptions/rail') } : null) : null,
		);
		return r.Refresh ?? 120;
	}, { interval: 120 }));

	const favs = store.Get('favorites').Stops.filter((s) => s.Category === 'rail');
	const favTrains = (store.Get('favorites').Trips ?? []).filter((x) => x.Category === 'rail');
	if (favs.length || favTrains.length) {
		tasks.push(new LiveTask(async (signal) => {
			const rows = await Promise.all(favs.map(async (f) => ({ ...f, Stops: f.Ids, Departures: (await api('/api/departures', { signal, params: { stops: f.Ids, limit: 3, window: 4 * 3600 } }).catch(() => ({ Items: [] }))).Items })));
			patch(parts.favs, section(t('Favorites'), h('div', null, favoriteTripRows(favTrains, ctx.go), rows.map((p) => placeRow(p, () => ctx.go(stopHash(p.Ids)))))));
			return 60;
		}, { interval: 60 }));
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
				await requestPosition();
				startNear();
			} catch {
				toast(t('LocationDenied'));
			}
		} }, icon('locate'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('LocationAllow'))), icon('chev', 's'))));
	});

	const feed = mapFeed(providers, { liveOnly: true });
	whenMap().then(() => {
		const p = lastPosition();
		if (p) flyTo(p.Lat, p.Lon, 9);
	});
	on('stop', (id) => ctx.go(stopHash([id])));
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
