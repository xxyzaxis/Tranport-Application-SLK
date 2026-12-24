import { api } from './api.js';
import { nowSec } from './clock.js';
import { planned, weekItems } from './sides.js';
import { store } from './store.js';
import { cfg } from './remote.js';
import { favKey } from './merge.js';

export { favKey };

const MOST = 80;

// A favorite stop is either the whole station or, with Dir, one direction. The engine answers for the
// whole station whichever of its ids it is asked for, so one direction has to be picked out here.
export const favOnly = (f) => (f.Dir ? f.Ids[0] : '');

const all = () => store.Get('favorites').Stops;

export const favoriteDir = (id) => all().find((f) => f.Dir && f.Ids[0] === id) ?? null;

const sameStation = (f, station, place) => f.Ids.some((id) => station.includes(id))
	|| (!!place?.Name && f.Name === place.Name && Math.abs(f.Lat - place.Lat) < .002 && Math.abs(f.Lon - place.Lon) < .003);

export const favoriteWhole = (station, place) => all().find((f) => !f.Dir && sameStation(f, station, place)) ?? null;

export function removeFavoriteStop(fav) {
	store.Update('favorites', (x) => { x.Stops = x.Stops.filter((f) => favKey(f) !== favKey(fav)); });
}

// The whole station and its single directions exclude each other: the newest choice counts.
export function toggleFavoriteStop(place, category, station = place.Stops) {
	const fav = place.Dir ? favoriteDir(place.Stops[0]) : favoriteWhole(station, place);
	if (fav) {
		removeFavoriteStop(fav);
		return false;
	}
	const next = { Ids: place.Stops, Name: place.Name, Category: category, Modes: place.Modes ?? [], Lat: place.Lat, Lon: place.Lon, ...(place.Dir ? { Dir: place.Dir } : {}) };
	store.Update('favorites', (x) => {
		x.Stops = [next, ...x.Stops.filter((f) => !!f.Dir === !!next.Dir || !sameStation(f, station, f.Dir ? null : place))];
	});
	return true;
}

export async function favoriteDepartures(f, { signal, limit = cfg('FavDepartures'), window = 7200 } = {}) {
	const only = favOnly(f);
	const r = await api('/api/departures', { signal, params: { stops: f.Ids, limit: only ? MOST : limit, window } });
	if (!only) return r;
	const Items = r.Items.filter((d) => d.Stop?.Id === only).slice(0, limit);
	// A busy station can fill the answer before this side gets its turn.
	if (Items.length < limit && r.Items.length >= MOST) {
		const from = r.Items.at(-1).Scheduled;
		const later = await weekItems(f.Ids).catch(() => []);
		Items.push(...later.filter((d) => d.Stop?.Id === only && d.Time > from && d.Time < nowSec() + window).slice(0, limit - Items.length).map(planned));
	}
	return { ...r, Items };
}
