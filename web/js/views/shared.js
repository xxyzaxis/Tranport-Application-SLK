import { api } from '../core/api.js';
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
		const k = b.map((x) => x.toFixed(3)).join(',');
		if (k === key) return;
		key = k;
		ctl?.abort();
		ctl = new AbortController();
		const r = await api('/api/stops/box', { signal: ctl.signal, ttl: 600000, params: { bbox: b.map((x) => x.toFixed(4)), providers: providerIds } }).catch(() => null);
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

export function mapFeed(providerIds, { category, estimatedZoom = 14, liveOnly = false, withStops = true } = {}) {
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
		const key = b.map((x) => x.toFixed(3)).join(',');
		if (key === stopsKey) return;
		stopsKey = key;
		const r = await api('/api/stops/box', { signal, ttl: 600000, params: { bbox: b.map((x) => x.toFixed(4)), providers: providerIds, category } }).catch(() => null);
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
		setVehicles(r.Vehicles.map(vehicleItem));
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
