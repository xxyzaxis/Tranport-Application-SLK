import { store } from './store.js';
import { pref } from './prefs.js';
import { setEngineTraffic, setStopFixes, upGet, wantRoads } from './api.js';
import { setIconSet } from './iconset.js';

// Traffic events from the Slovak police (closures, accidents, slow traffic). The site reads them every
// 5 minutes for everybody and pushes them over the live connection only when they change. Asking the normal
// way is the fallback when nothing came through it.
const EVERY = 300000;
const WAIT = 5000;
let timer = 0;
let at = 0;
let shown = [];
// Every current event, also with the traffic layer switched off: routes still show where they may be slowed.
let every = [];
export const riskEvents = () => every;
let stopKey = '';
const listeners = new Set();

export const trafficEvents = () => shown;

export function onTraffic(fn) {
	listeners.add(fn);
	fn(shown);
	return () => listeners.delete(fn);
}

function tell(list, stops, icons) {
	if (icons && typeof icons === 'object') setIconSet(icons);
	if (Array.isArray(stops)) {
		const key = JSON.stringify(stops);
		if (key !== stopKey) {
			stopKey = key;
			setStopFixes(stops);
		}
	}
	at = Date.now();
	every = list.filter((e) => !e.To || e.To > at);
	setEngineTraffic(every);
	dispatchEvent(new CustomEvent('risk-events'));
	shown = pref('Map.Traffic') ? list.filter((e) => !e.To || e.To > at) : [];
	for (const fn of listeners) fn(shown);
}

// Wanted also with traffic switched off: stop fixes and replaced icons come the same way.
const wanted = () => document.visibilityState === 'visible';

// Only when the pushed copy is missing or older than it should be.
async function fallback() {
	clearTimeout(timer);
	if (!wanted()) return;
	if (Date.now() - at > EVERY + 60000) {
		try {
			const r = await upGet('/up/traffic');
			if (Array.isArray(r?.Events)) tell(r.Events, r.Stops, r.Icons);
		} catch {}
	}
	timer = setTimeout(fallback, EVERY + 60000);
}

function update() {
	clearTimeout(timer);
	const on = wanted();
	wantRoads(on);
	if (!pref('Map.Traffic') && shown.length) {
		shown = [];
		for (const fn of listeners) fn(shown);
	}
	if (on) timer = setTimeout(fallback, at ? EVERY + 60000 : WAIT);
}

export function startTraffic() {
	addEventListener('roads-push', (e) => {
		try {
			const r = JSON.parse(e.detail);
			if (Array.isArray(r?.Events)) tell(r.Events, r.Stops, r.Icons);
		} catch {}
	});
	update();
	let was = pref('Map.Traffic');
	store.On('settings', () => {
		if (pref('Map.Traffic') === was) return;
		was = pref('Map.Traffic');
		update();
	});
	document.addEventListener('visibilitychange', update);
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
