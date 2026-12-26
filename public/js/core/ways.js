import { city, getCatalog, provider, usableIds } from './catalog.js';
import { pref, setPref } from './prefs.js';
import { store } from './store.js';

const ORDER = ['city', 'rail', 'regional'];

const EXTRA = 'sp.extraways';

// City transport of another city someone turned on only until the app is closed.
export function sessionWays() {
	try {
		return JSON.parse(sessionStorage.getItem(EXTRA)) ?? [];
	} catch {
		return [];
	}
}

// Turns on operators for the planner: until the app is closed, or for good like in Settings.
export function addWays(ids, sessionOnly) {
	if (sessionOnly) return sessionStorage.setItem(EXTRA, JSON.stringify([...new Set([...sessionWays(), ...ids])]));
	store.Update('settings', (s) => {
		s.Providers = [...new Set([...(s.Providers ?? []), ...ids])];
	});
}

const R = 6371;
const km = (a, b) => {
	const p = Math.PI / 180;
	const x = Math.sin(((b.Lat - a.Lat) * p) / 2) ** 2 + Math.cos(a.Lat * p) * Math.cos(b.Lat * p) * Math.sin(((b.Lon - a.Lon) * p) / 2) ** 2;
	return 2 * R * Math.asin(Math.sqrt(x));
};

// The city a place is in, with its own transport that this person does not use yet.
export function cityToOffer(place) {
	if (!place || !Number.isFinite(place.Lat) || !Number.isFinite(place.Lon)) return null;
	const cat = getCatalog();
	const using = new Set([...usableIds(null), ...sessionWays()]);
	for (const c of cat?.Cities ?? []) {
		if (km(place, c) > (c.Id === 'bratislava' ? 14 : 8)) continue;
		const ops = (cat.Providers ?? []).filter((p) => p.Category === 'city' && p.Cities?.includes(c.Id) && p.Capabilities?.Schedule && !using.has(p.Id));
		if (ops.length) return { City: c, Ids: ops.map((p) => p.Id) };
	}
	return null;
}

// A city whose own buses publish no timetable, so they are missing from every trip there.
export function cityWithoutBuses(place) {
	if (!Number.isFinite(place?.Lat) || !Number.isFinite(place?.Lon)) return null;
	const cat = getCatalog();
	return (cat?.Cities ?? []).find((c) => km(place, c) < 6 && !(cat.Providers ?? []).some((p) => p.Category === 'city' && p.Cities?.includes(c.Id) && p.Capabilities?.Schedule)) ?? null;
}

// Who can take someone from this city: the operators they use and the ones that serve it.
export function allWays() {
	const ids = [...new Set([...usableIds(null), ...(city()?.Suggested ?? []), ...sessionWays()])];
	const known = new Set((getCatalog()?.Providers ?? []).map((p) => p.Id));
	return ids.filter((id) => known.has(id) && provider(id).Capabilities.Schedule).sort((a, b) => ORDER.indexOf(provider(a).Category) - ORDER.indexOf(provider(b).Category));
}

export function chosenWays() {
	const all = allWays();
	const extra = sessionWays().filter((id) => all.includes(id));
	const own = pref('Planner.Providers').filter((id) => all.includes(id));
	if (own.length) return [...new Set([...own, ...extra])];
	const mine = [...usableIds(null), ...extra];
	return mine.length ? all.filter((id) => mine.includes(id)) : all;
}

// An empty list means the operators chosen in Settings, so a later change there counts here too.
export function setWays(ids) {
	const mine = usableIds(null);
	const same = mine.length === ids.length && mine.every((id) => ids.includes(id));
	setPref('Planner.Providers', same ? [] : ids);
}
