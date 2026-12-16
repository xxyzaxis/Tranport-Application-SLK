import { favKey } from './favorites.js';
import { store } from './store.js';
import { inBrowser, logDebug } from './api.js';
import { WORDS } from './words.js';
import { LOCAL_ONLY } from './prefs.js';

export const SITE = 'https://slovaktransit.xyz';
export const BASE = inBrowser && !window.__TAURI_INTERNALS__ ? '' : SITE;

let applying = false;
let timer = 0;
let started = false;

// Five random words and a number: about 10^14 combinations, so codes cannot be guessed.
export function newCode() {
	const r = crypto.getRandomValues(new Uint32Array(6));
	return [...r.slice(0, 5)].map((x) => WORDS[x % WORDS.length]).join('-') + '-' + (10 + (r[5] % 90));
}

export function legacyCode(code) {
	return /^[A-Z2-9]{16}$/.test(code);
}

export function parseCode(input) {
	const s = String(input ?? '').trim();
	const m = s.match(/sync\/([^\s?#]+)/);
	let c = m ? decodeURIComponent(m[1]) : s;
	let key = '';
	let claim = '';
	const at = c.indexOf('~');
	if (at >= 0) {
		const extra = c.slice(at + 1);
		c = c.slice(0, at);
		if (extra.startsWith('claim:')) claim = extra.slice(6);
		else key = extra;
	}
	const legacy = c.toUpperCase().replace(/[^A-Z0-9]/g, '');
	const parts = c.split(/[^A-Za-z0-9]+/).filter(Boolean);
	if (legacyCode(legacy) && parts.every((p) => p.length === 4 || parts.length === 1)) return { Code: legacy, Key: key, Claim: claim };
	const words = parts.join('-').toLowerCase();
	return { Code: /^[a-z0-9]{1,20}(-[a-z0-9]{1,20}){2,7}$/.test(words) ? words : '', Key: key, Claim: claim };
}

export function cleanCode(input) {
	return parseCode(input).Code;
}

export function formatCode(code) {
	return legacyCode(code) ? code.match(/.{1,4}/g).join('-') : code;
}

export function syncLink(code, key = '') {
	return `${SITE}/#sync/${code}${key ? '~' + key : ''}`;
}

export function syncState() {
	return store.Get('sync') ?? null;
}

export function syncing() {
	const st = syncState();
	return !!(st?.Code || st?.Token);
}

function snapshot() {
	const s = { ...store.Get('settings') };
	for (const k of LOCAL_ONLY) delete s[k];
	return { settings: s, favorites: store.Get('favorites'), recent: store.Get('recent') };
}

async function call(code, method, body, extra = {}) {
	const started = performance.now();
	const st = syncState();
	const mine = !code && !!st?.Token;
	const url = mine ? `${BASE}/account/data` : `${BASE}/sync/${encodeURIComponent(code)}`;
	const headers = { ...extra };
	if (mine) headers.authorization = `Bearer ${st.Token}`;
	if (body) headers['content-type'] = 'application/json';
	const key = st?.Key;
	if (!mine && key && !('x-key' in headers)) headers['x-key'] = key;
	const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout?.(15000) });
	if (mine && res.status === 401) store.Set('sync', null);
	logDebug({ Kind: 'sync', Url: mine ? url : `${BASE}/sync/${code.slice(0, 4)}…`, Status: res.status, Ms: Math.round(performance.now() - started), Note: method });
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

async function push(create = false, claim = '') {
	const st = syncState();
	if (!syncing()) return;
	const At = Date.now();
	const res = await call(st.Code ?? '', 'PUT', { At, Data: snapshot(), Create: create }, claim ? { 'x-claim': claim } : {});
	if (res.status === 409 && !create) return apply(await res.json());
	if (!res.ok) throw new Error(res.status === 404 ? 'not-found' : res.status === 403 ? 'protected' : res.status === 409 ? 'taken' : `HTTP ${res.status}`);
	const saved = await res.json().catch(() => ({}));
	dispatchEvent(new CustomEvent('sync-pushed', { detail: { At, Data: snapshot() } }));
	store.Set('sync', { ...syncState(), At, ...(saved.Key ? { Key: saved.Key } : {}) });
}

export async function pull() {
	const st = syncState();
	if (!syncing() || !navigator.onLine) return;
	const res = await call(st.Code ?? '', 'GET').catch(() => null);
	if (!res?.ok) return;
	const remote = await res.json();
	if ((remote.At ?? 0) > (st.At ?? 0)) apply(remote);
}

function changed() {
	if (applying || !syncing()) return;
	clearTimeout(timer);
	timer = setTimeout(() => push().catch(() => {}), 400);
}

export function startSync() {
	if (started) return;
	started = true;
	for (const k of ['settings', 'favorites', 'recent']) store.On(k, changed);
	pull();
	if (syncState()?.Token) import('./account.js').then((m) => m.refresh()).catch(() => {});
	setInterval(() => document.visibilityState === 'visible' && pull(), 60000);
	addEventListener('visibilitychange', () => document.visibilityState === 'visible' && pull());
	addEventListener('online', () => pull());
}

function union(a = [], b = []) {
	const id = (x) => (x?.Ids ? `s|${favKey(x)}` : x?.Provider && x?.Id ? `l|${x.Provider}|${x.Id}` : JSON.stringify(x));
	const seen = new Set(a.map(id));
	return [...a, ...b.filter((x) => !seen.has(id(x)))];
}

export const pushNow = () => push();

export async function adopt(state) {
	const mine = structuredClone(store.Get('favorites'));
	store.Set('sync', { ...state, At: 0 });
	const res = await call('', 'GET');
	if (res.ok) {
		const remote = await res.json();
		const both = { ...mine, ...remote.Data?.favorites };
		for (const k of ['Stops', 'Lines', 'Journeys', 'Trips']) both[k] = union(remote.Data?.favorites?.[k], mine[k]);
		apply({ ...remote, Data: { ...remote.Data, favorites: both } });
	}
	await push().catch(() => {});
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

export async function joinSync(input, password = '') {
	const p = parseCode(input);
	if (password && !p.Key) p.Key = password.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
	if (!p.Code) throw new Error('not-found');
	if (p.Claim) {
		const before = syncState();
		store.Set('sync', { Code: p.Code, At: 0 });
		try {
			await push(true, p.Claim);
		} catch (e) {
			store.Set('sync', before);
			throw e;
		}
		return p.Code;
	}
	const res = await call(p.Code, 'GET', null, p.Key ? { 'x-key': p.Key } : { 'x-key': '' });
	if (!res.ok) throw new Error(res.status === 404 ? 'not-found' : res.status === 403 ? 'protected' : `HTTP ${res.status}`);
	const remote = await res.json();
	store.Set('sync', { Code: p.Code, At: 0, ...(p.Key ? { Key: p.Key } : {}) });
	apply(remote);
	return p.Code;
}

export function receive(remote) {
	if ((remote?.At ?? 0) > (syncState()?.At ?? 0)) apply(remote);
}

export function wordKey() {
	const r = crypto.getRandomValues(new Uint32Array(4));
	return [...r.slice(0, 3)].map((x) => WORDS[x % WORDS.length]).join('-') + '-' + (10 + (r[3] % 90));
}

export async function setPassword() {
	const st = syncState();
	if (!st?.Key) return '';
	const NewKey = wordKey();
	const At = Date.now();
	const res = await call(st.Code, 'PUT', { At, Data: snapshot(), NewKey });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	const saved = await res.json();
	store.Set('sync', { ...syncState(), At, Key: saved.Key ?? NewKey });
	return saved.Key ?? NewKey;
}

export function stopSync() {
	store.Set('sync', null);
}
