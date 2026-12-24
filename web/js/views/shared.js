import { cfg } from '../core/remote.js';
import { api } from '../core/api.js';
import { h, icon, toast } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { badge } from '../ui/components.js';
import { store } from '../core/store.js';
import { keepHistory } from '../core/prefs.js';
import { favKey } from '../core/favorites.js';
import { provider, usableIds } from '../core/catalog.js';
import { lastPosition } from '../core/location.js';
import { LiveTask } from '../core/live.js';
import { track, motion } from '../core/motion.js';
import { setVehicles, setStops, setMajor, on, bounds, zoom, vehicleColor } from '../ui/map.js';

export function tripIdOf(ref) {
	return String(ref).split('@')[0];
}

// A train is the same train every day by its number, but its trip id changes with the day and timetable.
// A favorite train is therefore found by its number too, so the star of today's run removes it.
const sameTrip = (f, prov, id, number) => f.Provider === prov && (f.TripId === id || (!!number && f.Number === String(number)));

export function favoriteTrip(prov, ref, number = null) {
	const id = tripIdOf(ref);
	return (store.Get('favorites').Trips ?? []).find((f) => sameTrip(f, prov, id, number)) ?? null;
}

export function toggleFavoriteTrip(entry) {
	const existing = favoriteTrip(entry.Provider, entry.TripId, entry.Number);
	store.Update('favorites', (f) => {
		f.Trips = (f.Trips ?? []).filter((x) => !sameTrip(x, entry.Provider, entry.TripId, entry.Number ?? existing?.Number));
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

// Opens the planner with a trip that was said or typed. Without a start it begins where the person is.
export async function openTrip({ From = null, To, Time = null }, go) {
	await import('./planner.js');
	const pos = From ? null : lastPosition();
	const start = From ?? (pos ? { Label: t('CurrentLocation'), Spec: `${pos.Lat.toFixed(5)},${pos.Lon.toFixed(5)}`, Lat: pos.Lat, Lon: pos.Lon } : null);
	dispatchEvent(new CustomEvent('mirror-plan', { detail: { From: start, To, Time, Own: true } }));
	go('planner');
}

export function addRecentPlace(place) {
	if (!keepHistory()) return;
	store.Update('recent', (r) => {
		r.Places = [{ ...place, At: Date.now() }, ...r.Places.filter((p) => p.Key !== place.Key)].slice(0, 8);
	});
}

export function majorFeed(providerIds) {
	let major = [];
	let alive = true;
	const draw = () => {
		if (!alive) return;
		const favs = store.Get('favorites').Stops.filter((f) => Number.isFinite(f.Lat) && Number.isFinite(f.Lon));
		const favKeys = new Set(favs.map(favKey));
		const near = (a, b) => Math.abs(a.Lat - b.Lat) < .002 && Math.abs(a.Lon - b.Lon) < .003;
		const list = [
			...favs.map((f) => ({ Name: f.Name, Lat: f.Lat, Lon: f.Lon, Ids: f.Ids, Fav: true, Whole: !f.Dir })),
			...major.filter((m) => !favKeys.has(favKey(m)) && !favs.some((f) => f.Name === m.Name && near(f, m))),
		];
		setMajor(list, major);
	};
	api('/api/stops/major', { ttl: 3600000, params: { providers: providerIds } }).then((r) => {
		major = r.Stops ?? [];
		draw();
	}, () => {});
	draw();
	const off = store.On('favorites', draw);
	return () => {
		alive = false;
		off();
		setMajor([]);
	};
}

export function stopHash(ids, only = '') {
	return 'stop/' + encodeURIComponent(ids.join(',')) + (only ? '/' + encodeURIComponent(only) : '');
}

// A tap on a stop on the map: one platform of a split stop opens the stop with only that
// platform's direction; a whole stop opens all directions.
export function mapStopHash(id, o) {
	return stopHash([id], o?.Platform ? id : '');
}

const asPlatforms = (list) => list.map((s) => ({ ...s, Platform: true }));

export function stopsFeed(providerIds, { platforms = false } = {}) {
	if (!providerIds.length) return () => {};
	let key = '';
	let ctl = null;
	const load = async () => {
		const b = bounds();
		if (!b || zoom() < cfg('StopZoom')) {
			if (key) setStops([]);
			key = '';
			return;
		}
		const children = platforms || zoom() >= 16.3 ? 1 : 0;
		const k = b.map((x) => x.toFixed(3)).join(',') + children;
		if (k === key) return;
		key = k;
		ctl?.abort();
		ctl = new AbortController();
		const r = await api('/api/stops/box', { signal: ctl.signal, ttl: 600000, params: { bbox: b.map((x) => x.toFixed(4)), providers: providerIds, children } }).catch(() => null);
		if (r) setStops(children ? asPlatforms(r.Stops) : r.Stops);
	};
	on('move', load);
	load();
	return () => {
		ctl?.abort();
		on('move', null);
		setStops([]);
	};
}

export function motionKey(v) {
	return `${v.Provider}:${v.Label || v.Id || v.Trip}`;
}

export function vehicleItem(v) {
	const mode = v.Line?.Mode ?? 'bus';
	const mk = motionKey(v);
	if (v.Kind === 'live') track(mk, v.Lat, v.Lon, v.Ts, { Delay: v.Delay });
	const m = v.Kind === 'live' ? motion(mk) : null;
	return { Heading: Number.isFinite(v.Bearing) ? v.Bearing : m?.Heading ?? null, Key: v.Trip ? `${v.Provider}|${v.Trip}` : v.Id, Id: v.Trip ? `${v.Provider}|${v.Trip}` : '', Lat: v.Lat, Lon: v.Lon, Bearing: v.Bearing, Kind: v.Kind, Mode: mode, Color: vehicleColor(mode, v.Line?.Color, provider(v.Provider)?.Color, v.Line?.Name), Features: v.Features ?? [], VehicleNo: v.Label, Label: v.Line?.Name ?? '', Headsign: v.Headsign, Delay: v.Delay, NextStop: v.NextStop, Provider: v.Provider, Trip: v.Trip, Ts: v.Ts, StopSeq: v.StopSeq, AtStop: v.AtStop, Moving: v.Moving, Progress: v.Progress };
}

export function mapFeed(providerIds, { category, liveOnly = false, withStops = true, only = null } = {}) {
	const rail = usableIds('rail').filter((id) => provider(id)?.Capabilities.VehiclePositions);
	providerIds = [...new Set([...providerIds, ...rail])];
	if (!providerIds.length) return () => {};
	const live = providerIds.filter((id) => provider(id)?.Capabilities.VehiclePositions);
	const canEstimate = !liveOnly && (store.Get('settings').ShowEstimated && cfg('LabEstimated'));
	let stopsKey = '';
	const loadStops = async (signal) => {
		if (!withStops) return;
		const b = bounds();
		if (!b || zoom() < cfg('StopZoom')) {
			if (stopsKey) setStops([]);
			stopsKey = '';
			return;
		}
		const children = zoom() >= 16.3 ? 1 : 0;
		const key = b.map((x) => x.toFixed(3)).join(',') + children;
		if (key === stopsKey) return;
		stopsKey = key;
		const r = await api('/api/stops/box', { signal, ttl: 600000, params: { bbox: b.map((x) => x.toFixed(4)), providers: providerIds, category, children } }).catch(() => null);
		if (r) setStops(children ? asPlatforms(r.Stops) : r.Stops);
	};
	const task = new LiveTask(async (signal) => {
		const b = bounds();
		const est = canEstimate;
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
	const stopMajor = withStops ? majorFeed(providerIds) : () => {};
	return () => {
		task.Stop();
		stopMajor();
		on('move', null);
		setVehicles([]);
		setStops([]);
	};
}
