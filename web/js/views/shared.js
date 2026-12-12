import { api } from '../core/api.js';
import { h, icon, toast } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { badge } from '../ui/components.js';
import { store } from '../core/store.js';
import { provider, usableIds } from '../core/catalog.js';
import { LiveTask } from '../core/live.js';
import { setVehicles, setStops, on, bounds, zoom, vehicleColor } from '../ui/map.js';

export function favoriteStop(ids) {
	const key = ids.slice().sort().join(',');
	return store.Get('favorites').Stops.find((s) => s.Ids.slice().sort().join(',') === key) ?? null;
}

export function toggleFavoriteStop(place, category) {
	const fav = favoriteStop(place.Stops);
	store.Update('favorites', (f) => {
		if (fav) f.Stops = f.Stops.filter((s) => s !== fav && s.Ids.join(',') !== fav.Ids.join(','));
		else f.Stops.unshift({ Ids: place.Stops, Name: place.Name, Category: category, Modes: place.Modes ?? [], Lat: place.Lat, Lon: place.Lon });
	});
	return !fav;
}

export function tripIdOf(ref) {
	return String(ref).split('@')[0];
}

export function favoriteTrip(prov, ref) {
	const id = tripIdOf(ref);
	return (store.Get('favorites').Trips ?? []).find((f) => f.Provider === prov && f.TripId === id) ?? null;
}

export function toggleFavoriteTrip(entry) {
	const existing = favoriteTrip(entry.Provider, entry.TripId);
	store.Update('favorites', (f) => {
		f.Trips = (f.Trips ?? []).filter((x) => !(x.Provider === entry.Provider && x.TripId === entry.TripId));
		if (!existing) f.Trips.unshift(entry);
	});
	return !existing;
}

export async function openFavoriteTrip(f, go) {
	const today = Number(new Date(Date.now()).toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' }).replaceAll('-', ''));
	if (f.Number) {
		const r = await api('/api/trips/search', { params: { q: f.Number, providers: [f.Provider] } }).catch(() => null);
		const m = r?.Trips?.find((x) => x.Number === f.Number) ?? r?.Trips?.[0];
		if (m) return go(`trip/${m.Provider}/${encodeURIComponent(m.Trip)}`), true;
		return false;
	}
	const ref = `${f.TripId}@${today}`;
	const ok = await api(`/api/trips/${encodeURIComponent(f.Provider)}/${encodeURIComponent(ref)}`).then(() => true, () => false);
	if (ok) go(`trip/${f.Provider}/${encodeURIComponent(ref)}`);
	return ok;
}

export function favoriteTripRows(list, go) {
	return list.map((f) => h('button', { class: 'row', onclick: async (e) => {
		const btn = e.currentTarget;
		btn.disabled = true;
		const ok = await openFavoriteTrip(f, go);
		btn.disabled = false;
		if (!ok) toast(t('NotToday'));
	} }, badge(f.Line, 'big'), h('div', { class: 'main' }, h('span', { class: 't1' }, `${f.From} → ${f.Headsign}`), h('span', { class: 't2' }, h('span', null, f.Number ? `${t('TrainNo')} ${f.Number}` : f.Time))), icon('chev', 's')));
}

export function addRecentPlace(place) {
	store.Update('recent', (r) => {
		r.Places = [place, ...r.Places.filter((p) => p.Key !== place.Key)].slice(0, 8);
	});
}

export function stopHash(ids) {
	return 'stop/' + encodeURIComponent(ids.join(','));
}

export function stopsFeed(providerIds) {
	if (!providerIds.length) return () => {};
	let key = '';
	let ctl = null;
	const load = async () => {
		const b = bounds();
		if (!b || zoom() < 13.5) {
			if (key) setStops([]);
			key = '';
			return;
		}
		const children = zoom() >= 16.3 ? 1 : 0;
		const k = b.map((x) => x.toFixed(3)).join(',') + children;
		if (k === key) return;
		key = k;
		ctl?.abort();
		ctl = new AbortController();
		const r = await api('/api/stops/box', { signal: ctl.signal, ttl: 600000, params: { bbox: b.map((x) => x.toFixed(4)), providers: providerIds, children } }).catch(() => null);
		if (r) setStops(r.Stops);
	};
	on('move', load);
	load();
	return () => {
		ctl?.abort();
		on('move', null);
		setStops([]);
	};
}

export function vehicleItem(v) {
	const mode = v.Line?.Mode ?? 'bus';
	return { Key: v.Trip ? `${v.Provider}|${v.Trip}` : v.Id, Id: v.Trip ? `${v.Provider}|${v.Trip}` : '', Lat: v.Lat, Lon: v.Lon, Bearing: v.Bearing, Kind: v.Kind, Mode: mode, Color: vehicleColor(mode, v.Line?.Color, provider(v.Provider)?.Color, v.Line?.Name), Features: v.Features ?? [], VehicleNo: v.Label, Label: v.Line?.Name ?? '', Headsign: v.Headsign, Delay: v.Delay, NextStop: v.NextStop };
}

export function mapFeed(providerIds, { category, estimatedZoom = 14, liveOnly = false, withStops = true, only = null } = {}) {
	const rail = usableIds('rail').filter((id) => provider(id)?.Capabilities.VehiclePositions);
	providerIds = [...new Set([...providerIds, ...rail])];
	if (!providerIds.length) return () => {};
	const live = providerIds.filter((id) => provider(id)?.Capabilities.VehiclePositions);
	const canEstimate = !liveOnly && store.Get('settings').ShowEstimated;
	let stopsKey = '';
	const loadStops = async (signal) => {
		if (!withStops) return;
		const b = bounds();
		if (!b || zoom() < 13.5) {
			if (stopsKey) setStops([]);
			stopsKey = '';
			return;
		}
		const children = zoom() >= 16.3 ? 1 : 0;
		const key = b.map((x) => x.toFixed(3)).join(',') + children;
		if (key === stopsKey) return;
		stopsKey = key;
		const r = await api('/api/stops/box', { signal, ttl: 600000, params: { bbox: b.map((x) => x.toFixed(4)), providers: providerIds, category, children } }).catch(() => null);
		if (r) setStops(r.Stops);
	};
	const task = new LiveTask(async (signal) => {
		const b = bounds();
		const est = canEstimate && zoom() >= estimatedZoom;
		if (!b || (!live.length && !est)) {
			setVehicles([]);
			return 60;
		}
		const r = await api('/api/vehicles', { signal, params: { bbox: b.map((x) => x.toFixed(4)), providers: est ? providerIds : live, estimated: est ? 1 : 0 } });
		setVehicles(r.Vehicles.filter((v) => !only || only(v)).map(vehicleItem));
		return r.Refresh;
	}, { interval: 15, min: 5 });
	on('move', () => {
		task.Now();
		loadStops();
	});
	loadStops();
	return () => {
		task.Stop();
		on('move', null);
		setVehicles([]);
		setStops([]);
	};
}
