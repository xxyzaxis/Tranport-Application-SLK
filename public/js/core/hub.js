import { inBrowser } from './api.js';
import { SITE } from './sync.js';
import { pref } from './prefs.js';
import { store } from './store.js';
import { APP_VERSION } from './version.js';
import { applyRemote, preview } from './remote.js';
import { applyNotices } from './notices.js';

const native = !!window.__TAURI_INTERNALS__;
const refused = () => !pref('Stats') || !!navigator.globalPrivacyControl || navigator.doNotTrack === '1';
let counted = false;
const LEAVE = 60000;
const PING = 60000;
let ws = null;
let fails = 0;
let timer = 0;
let leaving = 0;
let beat = 0;

function base() {
	return native ? SITE : location.origin;
}

function query() {
	const q = new URLSearchParams({ p: native ? (/android/i.test(navigator.userAgent) ? 'android' : 'windows') : 'web', v: APP_VERSION });
	if (refused()) q.set('o', '1');
	else if (!counted) q.set('s', '1');
	return q;
}

function drop() {
	clearTimeout(timer);
	clearInterval(beat);
	if (!ws) return;
	ws.onclose = null;
	ws.close();
	ws = null;
}

function connect() {
	clearTimeout(leaving);
	clearTimeout(timer);
	if (ws || document.visibilityState !== 'visible' || !navigator.onLine) return;
	const sock = new WebSocket(`${base().replace(/^http/, 'ws')}/hub/ws?${query()}`);
	ws = sock;
	sock.onopen = () => {
		fails = 0;
		counted = true;
		clearInterval(beat);
		beat = setInterval(() => sock.readyState === WebSocket.OPEN && sock.send('ping'), PING);
	};
	sock.onmessage = (e) => {
		if (e.data === 'pong') return;
		try {
			const m = JSON.parse(e.data);
			if (m.T === 'config') applyRemote(m.Values);
			applyNotices(m.Notices);
		} catch {}
	};
	sock.onclose = () => {
		if (ws !== sock) return;
		ws = null;
		clearInterval(beat);
		if (!fails++) fetch(`${base()}/hub/config`).then((r) => r.json()).then((c) => {
			applyRemote(c.Values);
			applyNotices(c.Notices);
		}).catch(() => {});
		timer = setTimeout(connect, Math.min(300000, 3000 * 2 ** fails));
	};
}

// The very first start asks for the configuration before anything is shown, but never waits long for it.
export async function firstConfig() {
	if (preview || !(native || inBrowser)) return;
	try {
		const c = await (await fetch(`${base()}/hub/config`, { signal: AbortSignal.timeout?.(2500) })).json();
		applyRemote(c.Values);
	} catch {}
}

export function startHub() {
	if (preview || navigator.webdriver && !localStorage.getItem('sp.hubtest') || !(native || inBrowser)) return;
	sessionStorage.removeItem('sp.visit');
	localStorage.removeItem('sp.seen');
	connect();
	let was = refused();
	store.On('settings', () => {
		if (refused() === was) return;
		was = refused();
		drop();
		connect();
	});
	addEventListener('online', connect);
	addEventListener('pagehide', drop);
	addEventListener('pageshow', connect);
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') return connect();
		clearTimeout(leaving);
		leaving = setTimeout(drop, LEAVE);
	});
}
