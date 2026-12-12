import { store } from './store.js';
import { inBrowser, logDebug } from './api.js';

export const SITE = 'https://spoje-sk.netlify.app';
const BASE = inBrowser ? '' : SITE;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LOCAL_ONLY = ['Debug', 'LocationAsked'];

let applying = false;
let timer = 0;
let started = false;

export function newCode() {
	return [...crypto.getRandomValues(new Uint8Array(16))].map((x) => ALPHA[x % 32]).join('');
}

export function cleanCode(input) {
	const s = String(input ?? '');
	const m = s.match(/sync\/([A-Za-z0-9-]+)/);
	return (m ? m[1] : s).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function formatCode(code) {
	return code.match(/.{1,4}/g)?.join('-') ?? code;
}

export function syncLink(code) {
	return `${SITE}/#sync/${code}`;
}

export function syncState() {
	return store.Get('sync') ?? null;
}

function snapshot() {
	const s = { ...store.Get('settings') };
	for (const k of LOCAL_ONLY) delete s[k];
	return { settings: s, favorites: store.Get('favorites'), recent: store.Get('recent') };
}

async function call(code, method, body) {
	const started = performance.now();
	const url = `${BASE}/sync/${code}`;
	const res = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout?.(15000) });
	logDebug({ Kind: 'sync', Url: `${BASE}/sync/${code.slice(0, 4)}…`, Status: res.status, Ms: Math.round(performance.now() - started), Note: method });
	return res;
}

function apply(remote) {
	if (!remote?.Data) return;
	applying = true;
	try {
		const local = store.Get('settings');
		const keep = Object.fromEntries(LOCAL_ONLY.map((k) => [k, local[k]]));
		const langChanged = remote.Data.settings?.Lang && remote.Data.settings.Lang !== local.Lang;
		if (remote.Data.settings) store.Set('settings', { ...local, ...remote.Data.settings, ...keep });
		if (remote.Data.favorites) store.Set('favorites', remote.Data.favorites);
		if (remote.Data.recent) store.Set('recent', remote.Data.recent);
		store.Set('sync', { ...syncState(), At: remote.At });
		if (langChanged) location.reload();
	} finally {
		applying = false;
	}
}

async function push(create = false) {
	const st = syncState();
	if (!st?.Code) return;
	const At = Date.now();
	const res = await call(st.Code, 'PUT', { At, Data: snapshot(), Create: create });
	if (res.status === 409 && !create) return apply(await res.json());
	if (!res.ok) throw new Error(res.status === 404 ? 'not-found' : `HTTP ${res.status}`);
	store.Set('sync', { ...st, At });
}

export async function pull() {
	const st = syncState();
	if (!st?.Code || !navigator.onLine) return;
	const res = await call(st.Code, 'GET').catch(() => null);
	if (!res?.ok) return;
	const remote = await res.json();
	if ((remote.At ?? 0) > (st.At ?? 0)) apply(remote);
}

function changed() {
	if (applying || !syncState()?.Code) return;
	clearTimeout(timer);
	timer = setTimeout(() => push().catch(() => {}), 1500);
}

export function startSync() {
	if (started) return;
	started = true;
	for (const k of ['settings', 'favorites', 'recent']) store.On(k, changed);
	pull();
	setInterval(pull, 60000);
	addEventListener('visibilitychange', () => document.visibilityState === 'visible' && pull());
	addEventListener('online', () => pull());
}

export async function createSync() {
	const code = newCode();
	store.Set('sync', { Code: code, At: 0 });
	try {
		await push(true);
	} catch (e) {
		store.Set('sync', null);
		throw e;
	}
	return code;
}

export async function joinSync(input) {
	const code = cleanCode(input);
	if (code.length !== 16) throw new Error('not-found');
	const res = await call(code, 'GET');
	if (!res.ok) throw new Error(res.status === 404 ? 'not-found' : `HTTP ${res.status}`);
	const remote = await res.json();
	store.Set('sync', { Code: code, At: 0 });
	apply(remote);
	return code;
}

export function stopSync() {
	store.Set('sync', null);
}
