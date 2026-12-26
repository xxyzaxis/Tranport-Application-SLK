import { store } from './store.js';
import { inBrowser, logDebug } from './api.js';
import { WORDS } from './words.js';
import { LOCAL_ONLY, pref } from './prefs.js';
import { merge, project, equal } from './merge.js';
import { cfg } from './remote.js';

export const SITE = 'https://slovaktransit.xyz';
export const BASE = inBrowser && !window.__TAURI_INTERNALS__ ? '' : SITE;

const PARTS = ['settings', 'favorites', 'recent', 'plan'];
let applying = false;
let timer = 0;
let poll = 0;
let started = false;
let linked = false;
let relink = null;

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

const use = () => pref('SyncUse');

// The last copy this device and the server agreed on. It tells a removed favorite from a new one.
const owner = (st) => (st?.Token ? `a:${st.Email}` : `c:${st?.Code ?? ''}`);

function agreed(st) {
	const b = store.Get('syncbase');
	return b?.Owner === owner(st) ? b : null;
}

function remember(doc) {
	const st = syncState();
	store.Set('syncbase', { Owner: owner(st), At: doc.At, Data: doc.Data, Use: use() });
	if (st.At !== doc.At) store.Set('sync', { ...st, At: doc.At });
}

const here = () => Object.fromEntries(PARTS.map((k) => [k, store.Get(k)]));

// For a new code: everything this device agrees to share.
function shared() {
	return merge({ base: null, local: here(), remote: null, use: use(), skip: LOCAL_ONLY });
}

const state = { State: 'idle', At: 0, Error: '', Devices: 0 };

export const syncStatus = () => ({ ...state });

export function setStatus(x) {
	Object.assign(state, x);
	dispatchEvent(new CustomEvent('sync-status', { detail: syncStatus() }));
}

// With a live connection to the other devices, asking for missed changes can be rare.
export function setLinked(on) {
	if (on === linked) return;
	linked = on;
	relink?.();
}

async function call(code, method, body, extra = {}) {
	const began = performance.now();
	const st = syncState();
	const mine = !code && !!st?.Token;
	const url = mine ? `${BASE}/account/data` : `${BASE}/sync/${encodeURIComponent(code)}`;
	const headers = { ...extra };
	if (mine) headers.authorization = `Bearer ${st.Token}`;
	if (body) headers['content-type'] = 'application/json';
	const key = st?.Key;
	if (!mine && key && !('x-key' in headers)) headers['x-key'] = key;
	const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout?.(15000) });
	if (mine && res.status === 401 && syncState()?.Token === st.Token) store.Set('sync', null);
	logDebug({ Kind: 'sync', Url: mine ? url : `${BASE}/sync/${code.slice(0, 4)}…`, Status: res.status, Ms: Math.round(performance.now() - began), Note: method });
	return res;
}

// Puts a merged copy on this device. Returns true when the language changed and the page has to reload.
function apply(doc) {
	const local = here();
	const next = project(doc, local, use(), LOCAL_ONLY);
	const lang = next.settings.Lang !== local.settings.Lang;
	applying = true;
	try {
		for (const k of PARTS) if (!equal(next[k], local[k])) store.Set(k, next[k]);
	} finally {
		applying = false;
	}
	return lang;
}

const FAIL = { 403: 'protected', 404: 'not-found', 413: 'too-large', 429: 'slow-down' };
const failed = (res) => new Error(FAIL[res.status] ?? `HTTP ${res.status}`);

async function latest(st) {
	const res = await call(st.Code ?? '', 'GET');
	if (res.ok) return res.json();
	// A new account has nothing stored yet. A code that is gone was deleted from another device.
	if (res.status === 404 && st.Token) return { At: 0, Data: null };
	throw failed(res);
}

// One round: take the newest copy, merge, show it here, and send it back if this device added anything.
// The server accepts a copy only if it was made from the newest one; otherwise it answers with the
// newest and the round repeats, so no device can write over changes it has not seen.
async function round(given, ask) {
	const who = owner(syncState());
	let reload = false;
	const have = agreed(syncState());
	let remote = given && have && given.At <= have.At ? null : given;
	for (let i = 0; i < 8; i++) {
		let st = syncState();
		if (!syncing() || owner(st) !== who) return;
		if (!remote) {
			const b = agreed(st);
			remote = !ask && b ? { At: b.At, Data: b.Data } : await latest(st);
			st = syncState();
			if (!syncing() || owner(st) !== who) return;
		}
		let known = agreed(st);
		// Older versions kept no copy. If the server has not changed since, its copy is the one we agreed on.
		if (!known && st.At && st.At === remote.At) known = remote;
		if (known && remote.At < known.At) known = null;
		const doc = merge({ base: known?.Data, local: here(), remote: remote.Data, use: use(), was: known?.Use, skip: LOCAL_ONLY });
		reload = apply(doc) || reload;
		if (equal(doc, remote.Data)) {
			remember(remote);
			break;
		}
		if (remote.Data) remember(remote);
		const res = await call(st.Code ?? '', 'PUT', { At: Math.max(Date.now(), remote.At + 1), Prev: remote.At, Data: doc });
		if (res.status === 409) {
			remote = await res.json();
			continue;
		}
		if (!res.ok) throw failed(res);
		const saved = await res.json();
		if (!syncing() || owner(syncState()) !== who) return;
		remote = { At: saved.At, Data: doc };
		remember(remote);
		break;
	}
	if (reload) location.reload();
}

let running = null;
let next = null;

// Only one round runs at a time. Whatever comes in meanwhile waits for the next one.
function exchange({ given = null, ask = false } = {}) {
	if (!syncing()) return Promise.resolve();
	if (running) {
		next = { given: (given?.At ?? 0) > (next?.given?.At ?? 0) ? given : next?.given ?? null, ask: ask || !!next?.ask };
		return running;
	}
	setStatus({ State: 'busy' });
	running = (async () => {
		try {
			let job = { given, ask };
			while (job) {
				next = null;
				await round(job.given, job.ask);
				job = next;
			}
			setStatus({ State: 'ok', At: Date.now(), Error: '' });
		} catch (e) {
			const gone = e.message === 'not-found' && !!syncState()?.Code;
			setStatus({ State: 'error', Error: navigator.onLine ? e.message : 'offline' });
			if (gone) {
				store.Set('sync', null);
				dispatchEvent(new CustomEvent('sync-gone'));
			}
			throw e;
		} finally {
			running = null;
		}
	})();
	return running;
}

export const syncNow = () => exchange({ ask: true });

export async function pull() {
	if (navigator.onLine) await syncNow().catch(() => {});
}

function changed() {
	if (applying || !syncing()) return;
	clearTimeout(timer);
	timer = setTimeout(() => {
		timer = 0;
		exchange().catch(() => {});
	}, cfg('SyncDelay'));
}

// Changes made just before the app is closed or put away are sent at once.
function flush() {
	if (!timer) return;
	clearTimeout(timer);
	timer = 0;
	exchange().catch(() => {});
}

export function startSync() {
	if (started) return;
	started = true;
	for (const k of PARTS) store.On(k, changed);
	pull();
	if (syncState()?.Token) import('./account.js').then((m) => m.refresh()).catch(() => {});
	const wait = () => {
		clearTimeout(poll);
		poll = setTimeout(() => {
			if (document.visibilityState === 'visible') pull();
			wait();
		}, (linked ? cfg('SyncEvery') : Math.min(60, cfg('SyncEvery'))) * 1000);
	};
	relink = wait;
	wait();
	addEventListener('visibilitychange', () => (document.visibilityState === 'visible' ? pull() : flush()));
	addEventListener('pagehide', flush);
	addEventListener('online', () => pull());
}

export const pushNow = syncNow;

// Signing in: favorites from this device and from the account are kept together.
export async function adopt(next) {
	store.Set('syncbase', null);
	store.Set('sync', { ...next, At: 0 });
	await syncNow().catch(() => {});
}

async function create(code, claim = '') {
	const doc = { At: Date.now(), Data: shared() };
	const res = await call(code, 'PUT', { ...doc, Create: true }, { 'x-key': '', ...(claim ? { 'x-claim': claim } : {}) });
	if (!res.ok) {
		const why = await res.json().catch(() => ({}));
		throw why.Error === 'closed' ? new Error('closed') : res.status === 409 ? new Error('taken') : failed(res);
	}
	const saved = await res.json();
	store.Set('sync', { Code: code, At: saved.At, ...(saved.Key ? { Key: saved.Key } : {}) });
	remember({ At: saved.At, Data: doc.Data });
	setStatus({ State: 'ok', At: Date.now(), Error: '' });
	// Anything changed here in the meantime.
	exchange().catch(() => {});
	return code;
}

export const createSync = () => create(newCode());

// keep: combine this device's favorites and history with the shared ones. Without it, the shared ones replace them.
export async function joinSync(input, password = '', keep = true) {
	const p = parseCode(input);
	if (password && !p.Key) p.Key = password.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
	if (!p.Code) throw new Error('not-found');
	if (p.Claim) return create(p.Code, p.Claim);
	const res = await call(p.Code, 'GET', null, { 'x-key': p.Key });
	if (!res.ok) throw failed(res);
	const remote = await res.json();
	const st = { Code: p.Code, At: 0, ...(p.Key ? { Key: p.Key } : {}) };
	store.Set('syncbase', keep ? null : { Owner: owner(st), At: 0, Data: shared(), Use: use() });
	store.Set('sync', st);
	await exchange({ given: remote });
	return p.Code;
}

export function receive(remote) {
	if ((remote?.At ?? 0) > (syncState()?.At ?? 0) && remote.Data) exchange({ given: { At: remote.At, Data: remote.Data } }).catch(() => {});
}

export function wordKey() {
	const r = crypto.getRandomValues(new Uint32Array(4));
	return [...r.slice(0, 3)].map((x) => WORDS[x % WORDS.length]).join('-') + '-' + (10 + (r[3] % 90));
}

export async function setPassword() {
	if (!syncState()?.Key) return '';
	await syncNow();
	const st = syncState();
	const b = agreed(st);
	const NewKey = wordKey();
	const res = await call(st.Code, 'PUT', { At: Math.max(Date.now(), b.At + 1), Prev: b.At, Data: b.Data, NewKey });
	if (!res.ok) throw failed(res);
	const saved = await res.json();
	store.Set('sync', { ...syncState(), Key: saved.Key ?? NewKey });
	remember({ At: saved.At, Data: b.Data });
	return saved.Key ?? NewKey;
}

export function stopSync() {
	store.Set('sync', null);
	store.Set('syncbase', null);
}

// Deletes the shared copy. Every device keeps what it has and stops syncing.
export async function deleteSync() {
	const st = syncState();
	if (!st?.Code) return;
	const res = await call(st.Code, 'DELETE');
	if (!res.ok && res.status !== 404) throw failed(res);
	stopSync();
}
