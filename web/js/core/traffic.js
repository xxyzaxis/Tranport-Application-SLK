import { store } from './store.js';
import { pref } from './prefs.js';
import { upGet } from './api.js';

// Traffic events from the Slovak police (closures, accidents, slow traffic). The site reads them once for
// everybody every 5 minutes; this device asks at most as often, and only while they are shown.
const EVERY = 300000;
let timer = 0;
let at = 0;
let shown = [];
const listeners = new Set();

export const trafficEvents = () => shown;

export function onTraffic(fn) {
	listeners.add(fn);
	fn(shown);
	return () => listeners.delete(fn);
}

function tell(list) {
	shown = list;
	for (const fn of listeners) fn(list);
}

async function load() {
	clearTimeout(timer);
	if (!pref('Map.Traffic')) {
		at = 0;
		return tell([]);
	}
	if (document.visibilityState === 'visible') {
		try {
			const r = await upGet('/up/traffic');
			const now = Date.now();
			if (Array.isArray(r?.Events)) {
				at = now;
				tell(r.Events.filter((e) => !e.To || e.To > now));
			}
		} catch {}
	}
	timer = setTimeout(load, at ? EVERY : 60000);
}

export function startTraffic() {
	load();
	let was = pref('Map.Traffic');
	store.On('settings', () => {
		if (pref('Map.Traffic') === was) return;
		was = pref('Map.Traffic');
		load();
	});
	document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && Date.now() - at > EVERY && load());
}

const R = 6371000;
const rad = Math.PI / 180;

function toLine(p, a, b) {
	const k = Math.cos(p[1] * rad);
	const ax = (a[0] - p[0]) * k, ay = a[1] - p[1], bx = (b[0] - p[0]) * k, by = b[1] - p[1];
	const dx = bx - ax, dy = by - ay;
	const len = dx * dx + dy * dy;
	const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
	return Math.hypot(ax + t * dx, ay + t * dy) * rad * R;
}

// Events within reach of a way given as [lon, lat] points.
export function eventsAlong(way, meters = 60, list = shown) {
	if (!way?.length || !list.length) return [];
	const segs = way.length > 1 ? way.slice(1).map((b, i) => [way[i], b]) : [[way[0], way[0]]];
	const near = (p) => segs.some(([a, b]) => toLine(p, a, b) <= meters);
	return list.filter((e) => [...e.Points, ...e.Lines.flat(), ...e.Areas.flat()].some(near));
}
