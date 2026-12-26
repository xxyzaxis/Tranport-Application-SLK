// The borders are loaded only when the planner first needs them.
let BORDERS = null;
const borders = import('./borders.js').then((m) => (BORDERS = m.BORDERS));
import { api } from './api.js';
import { lang } from './i18n.js';

function inRing(ring, x, y) {
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i], [xj, yj] = ring[j];
		if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

// The country a place outside Slovakia is in, as a two-letter code; empty at home or when unknown.
export function countryOf(lon, lat) {
	if (!BORDERS || !Number.isFinite(lon) || !Number.isFinite(lat) || BORDERS.SK.some((r) => inRing(r, lon, lat))) return '';
	for (const [code, rings] of Object.entries(BORDERS)) if (code !== 'SK' && rings.some((r) => inRing(r, lon, lat))) return code;
	return '';
}

export const countryName = (code) => {
	try {
		return new Intl.DisplayNames([lang()], { type: 'region' }).of(code) ?? code;
	} catch {
		return code;
	}
};

const cache = new Map();

// Stations abroad that the chosen timetables reach, by country: most lines first, countries with most stations first.
export async function abroad(providers) {
	const key = [...providers].sort().join(',');
	if (!cache.has(key)) cache.set(key, Promise.all([api('/api/stops/abroad', { params: { providers } }), borders]).then(([r]) => {
		const by = new Map();
		for (const s of r.Stops ?? []) {
			const code = countryOf(s.Lon, s.Lat);
			if (!code) continue;
			if (!by.has(code)) by.set(code, []);
			by.get(code).push(s);
		}
		return [...by].map(([Code, Stops]) => ({ Code, Name: countryName(Code), Stops: Stops.sort((a, b) => b.Lines - a.Lines || a.Name.localeCompare(b.Name)) })).sort((a, b) => b.Stops.length - a.Stops.length);
	}).catch((e) => {
		cache.delete(key);
		throw e;
	}));
	return cache.get(key);
}
