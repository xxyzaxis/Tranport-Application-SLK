const memo = new Map();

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
	worker.onmessage = (e) => {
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

function local(url, signal) {
	return new Promise((resolve, reject) => {
		const id = ++seq;
		const timer = setTimeout(() => {
			if (waiting.delete(id)) reject(new DOMException('timeout', 'TimeoutError'));
		}, 90000);
		waiting.set(id, {
			resolve: (d) => {
				clearTimeout(timer);
				resolve(new Response(d.body, { status: d.status, headers: { 'content-type': 'application/json' } }));
			},
			reject: (e) => {
				clearTimeout(timer);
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

export async function api(path, { signal, ttl = 0, params } = {}) {
	let url = path;
	if (params) {
		const q = new URLSearchParams();
		for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, Array.isArray(v) ? v.join(',') : v);
		const s = q.toString();
		if (s) url += (url.includes('?') ? '&' : '?') + s;
	}
	if (ttl) {
		const hit = memo.get(url);
		if (hit && hit.Exp > Date.now()) return hit.Value;
	}
	let res;
	try {
		res = inBrowser ? await local(url, signal) : await fetch(url, { signal: withTimeout(signal, 20000), headers: { accept: 'application/json' } });
	} catch (e) {
		if (signal?.aborted) throw e;
		report(!navigator.onLine ? 'offline' : e?.name === 'TimeoutError' ? 'slow' : 'server');
		if (e?.name === 'TimeoutError') throw new ApiError('timeout');
		throw e;
	}
	if (!res.ok) {
		let body = null;
		try { body = await res.json(); } catch {}
		if (res.status >= 500 || res.status === 404 && !body) report('server-error');
		throw new ApiError(body?.Message ?? `HTTP ${res.status}`);
	}
	const data = await res.json();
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

export async function post(path, body) {
	if (inBrowser) throw new ApiError('push-disabled');
	const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
	if (!res.ok) throw new ApiError(`HTTP ${res.status}`);
	return res.json();
}

export function isAbort(e) {
	return e?.name === 'AbortError';
}
