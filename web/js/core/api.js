import { setEngineClockHook } from './clock.js';

const memo = new Map();
let clockSec = 0;

export class ApiError extends Error {}

let problem = null;

function report(kind) {
	if (problem === kind) return;
	problem = kind;
	dispatchEvent(new CustomEvent('net', { detail: kind }));
}

export function netProblem() {
	return problem;
}

function withTimeout(signal, ms) {
	const t = AbortSignal.timeout ? AbortSignal.timeout(ms) : null;
	if (!t) return signal;
	if (!signal) return t;
	return AbortSignal.any ? AbortSignal.any([signal, t]) : signal;
}

export const inBrowser = document.querySelector('meta[name="spoje-engine"]')?.content === 'browser';

export const debug = { On: false, Log: [], Vehicles: null };

export function logDebug(entry) {
	if (!debug.On) return;
	debug.Log.unshift({ At: Date.now(), ...entry });
	if (debug.Log.length > 400) debug.Log.length = 400;
	dispatchEvent(new CustomEvent('debug'));
}

export function setDebug(on) {
	debug.On = on;
	worker?.postMessage({ debug: on });
	if (!on) debug.Log.length = 0;
}

function summarize(path, data) {
	const parts = [];
	if (Array.isArray(data?.Vehicles)) {
		const by = {};
		for (const v of data.Vehicles) {
			const k = by[v.Provider] ??= { live: 0, estimated: 0, scheduled: 0 };
			k[v.Kind] = (k[v.Kind] ?? 0) + 1;
		}
		debug.Vehicles = { At: Date.now(), By: by, Live: data.Live ?? [] };
		parts.push(Object.entries(by).map(([p, c]) => `${p}: ${c.live} live, ${c.estimated} est`).join('; ') || '0 vehicles');
	}
	for (const k of ['Items', 'Places', 'Stops', 'Lines', 'Trips', 'Journeys']) if (Array.isArray(data?.[k])) parts.push(`${data[k].length} ${k.toLowerCase()}`);
	if (data?.Refresh) parts.push(`next in ${data.Refresh}s`);
	const errors = (data?.Errors ?? []).map((e) => `${e.Provider}: ${e.Error}`);
	return { Note: parts.join(' · '), Errors: errors };
}

let worker = null;
let seq = 0;
const waiting = new Map();

function reset() {
	worker?.terminate();
	worker = null;
}

function engine() {
	if (worker) return worker;
	worker = new Worker('/engine/worker.js', { type: 'module' });
	if (debug.On) worker.postMessage({ debug: true });
	if (roadsOn) worker.postMessage({ roads: true });
	if (traffic) worker.postMessage({ traffic });
	if (localStorage.getItem(FIXES)) worker.postMessage({ fixes: localStorage.getItem(FIXES) });
	if (clockSec) worker.postMessage({ clock: clockSec });
	worker.onmessage = (e) => {
		if (e.data.log) return logDebug({ Kind: 'upstream', ...e.data.log });
		if (e.data.pushed) return dispatchEvent(new CustomEvent('live-push'));
		if ('roads' in e.data && e.data.id === undefined) return dispatchEvent(new CustomEvent('roads-push', { detail: e.data.roads }));
		const w = waiting.get(e.data.id);
		waiting.delete(e.data.id);
		w?.resolve(e.data);
		if (e.data.fatal) reset();
	};
	worker.onerror = () => {
		for (const w of waiting.values()) w.reject(new TypeError('engine'));
		waiting.clear();
		reset();
	};
	return worker;
}

// The timetables take a lot of memory. After ten minutes out of sight they are let go and load again
// from the device when the app is opened.
let asleep = 0;
document.addEventListener('visibilitychange', () => {
	clearTimeout(asleep);
	if (document.visibilityState === 'hidden') asleep = setTimeout(rest, 600000);
});

function rest() {
	if (document.visibilityState !== 'hidden') return;
	if (waiting.size) asleep = setTimeout(rest, 60000);
	else {
		reset();
		memo.clear();
	}
}

const startedAt = Date.now();
let failures = 0;

function engineFailed() {
	failures++;
	if (failures >= 3 && Date.now() - startedAt < 60000 && !sessionStorage.getItem('sp.reloaded')) {
		sessionStorage.setItem('sp.reloaded', '1');
		location.reload();
	}
}

function local(url, signal, retry = true) {
	return new Promise((resolve, reject) => {
		const id = ++seq;
		const timer = setTimeout(() => {
			if (waiting.delete(id)) reject(new DOMException('timeout', 'TimeoutError'));
		}, 90000);
		waiting.set(id, {
			resolve: (d) => {
				clearTimeout(timer);
				if (d.fatal) {
					engineFailed();
					if (retry) return resolve(local(url, signal, false));
				}
				resolve(new Response(d.body, { status: d.status, headers: { 'content-type': 'application/json' } }));
			},
			reject: (e) => {
				clearTimeout(timer);
				engineFailed();
				if (retry && !signal?.aborted) return resolve(local(url, signal, false));
				reject(e);
			},
		});
		signal?.addEventListener('abort', () => {
			if (waiting.delete(id)) {
				clearTimeout(timer);
				reject(new DOMException('aborted', 'AbortError'));
			}
		}, { once: true });
		engine().postMessage({ id, url });
	});
}

export async function api(path, { signal, ttl = 0, params, quiet = false } = {}) {
	let url = path;
	if (params) {
		const q = new URLSearchParams();
		for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, Array.isArray(v) ? v.join(',') : v);
		const s = q.toString();
		if (s) url += (url.includes('?') ? '&' : '?') + s;
	}
	if (ttl) {
		const hit = memo.get(url);
		if (hit && hit.Exp > Date.now()) {
			if (!quiet) logDebug({ Kind: 'memory', Url: url, Status: 200, Ms: 0, Note: 'answered from this page’s memory' });
			return hit.Value;
		}
	}
	const started = performance.now();
	let res;
	try {
		res = inBrowser ? await local(url, signal) : await fetch(url, { signal: withTimeout(signal, 20000), headers: { accept: 'application/json' } });
	} catch (e) {
		if (!quiet) logDebug({ Kind: 'api', Url: url, Status: 0, Ms: Math.round(performance.now() - started), Errors: [signal?.aborted ? 'cancelled (view changed)' : String(e?.message ?? e)] });
		if (signal?.aborted) throw e;
		report(!navigator.onLine ? 'offline' : e?.name === 'TimeoutError' ? 'slow' : 'server');
		if (e?.name === 'TimeoutError') throw new ApiError('timeout');
		throw e;
	}
	if (!res.ok) {
		let body = null;
		try { body = await res.json(); } catch {}
		if (!quiet) logDebug({ Kind: 'api', Url: url, Status: res.status, Ms: Math.round(performance.now() - started), Errors: [body?.Message ?? `HTTP ${res.status}`] });
		if (res.status >= 500 || res.status === 404 && !body) report('server-error');
		throw new ApiError(body?.Message ?? `HTTP ${res.status}`);
	}
	const data = await res.json();
	if (debug.On && !quiet) logDebug({ Kind: 'api', Url: url, Status: res.status, Ms: Math.round(performance.now() - started), ...summarize(path, data) });
	const cachedAt = res.headers.get('x-cached-at');
	if (cachedAt) {
		Object.defineProperty(data, '$Stale', { value: +cachedAt, enumerable: false });
		report(navigator.onLine ? 'server' : 'offline');
	} else {
		report(null);
	}
	if (ttl) {
		memo.set(url, { Value: data, Exp: Date.now() + ttl });
		if (memo.size > 200) memo.delete(memo.keys().next().value);
	}
	return data;
}

if (inBrowser) setEngineClockHook((sec) => {
	clockSec = sec;
	worker?.postMessage({ clock: sec });
});

// Stops an administrator moved, renamed or hidden. Kept on the device, so the timetables read at the next
// start already have them.
const FIXES = 'sp.stopfixes';
let fixList = null;
export function stopFixes() {
	if (fixList) return fixList;
	try {
		fixList = JSON.parse(localStorage.getItem(FIXES)) ?? [];
	} catch {
		fixList = [];
	}
	return fixList;
}

export function setStopFixes(list) {
	const json = JSON.stringify(list);
	if (json === localStorage.getItem(FIXES)) return dispatchEvent(new CustomEvent('stop-fixes'));
	localStorage.setItem(FIXES, json);
	fixList = list;
	if (inBrowser) engine().postMessage({ fixes: json });
	dispatchEvent(new CustomEvent('stop-fixes'));
}

// Traffic events, for the engine to mark trips whose way passes one.
let traffic = '';
export function setEngineTraffic(events) {
	const json = JSON.stringify({ Events: events });
	if (json === traffic) return;
	traffic = json;
	if (inBrowser) engine().postMessage({ traffic: json });
}

// Traffic events pushed by the site whenever they change. Off when nobody looks.
let roadsOn = false;
export function wantRoads(on) {
	roadsOn = on;
	if (inBrowser) engine().postMessage({ roads: on });
}

// Shared data the site itself serves (/up/…): through the app's live connection where there is one.
export async function upGet(path) {
	const res = inBrowser ? await local(path) : await fetch(`${location.protocol.startsWith('http') && !window.__TAURI_INTERNALS__ ? '' : 'https://slovaktransit.xyz'}${path}`, { signal: withTimeout(null, 20000) });
	if (!res.ok) throw new ApiError(`HTTP ${res.status}`);
	return res.json();
}

export async function post(path, body) {
	if (inBrowser) throw new ApiError('push-disabled');
	const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
	if (!res.ok) throw new ApiError(`HTTP ${res.status}`);
	return res.json();
}

export function isAbort(e) {
	return e?.name === 'AbortError';
}
