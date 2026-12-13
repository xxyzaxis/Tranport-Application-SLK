import { store } from './store.js';
import { inBrowser } from './api.js';
import { SITE } from './sync.js';

const SKIP = /^#(settings|sync|widget|debug)?(\/|$)/;
const device = localStorage.getItem('sp.device') || (() => {
	const id = crypto.getRandomValues(new Uint32Array(2)).join('-');
	localStorage.setItem('sp.device', id);
	return id;
})();

let ws = null;
let code = '';
let retry = 0;
let timer = 0;
let remote = '';
let navigate = null;

function url(c) {
	const base = inBrowser && location.protocol.startsWith('http') && !window.__TAURI_INTERNALS__ ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}` : SITE.replace(/^http/, 'ws');
	const key = store.Get('sync')?.Key;
	return `${base}/live/${encodeURIComponent(c)}${key ? `?key=${encodeURIComponent(key)}` : ''}`;
}

function wanted() {
	const s = store.Get('settings');
	const c = store.Get('sync')?.Code ?? '';
	return s.Mirror && c ? c : '';
}

function close() {
	clearTimeout(timer);
	if (ws) {
		ws.onclose = null;
		ws.close();
	}
	ws = null;
	code = '';
}

function connect() {
	const c = wanted();
	if (c === code && ws) return;
	close();
	if (!c) return;
	code = c;
	const sock = new WebSocket(url(c));
	ws = sock;
	sock.onopen = () => {
		retry = 0;
	};
	sock.onmessage = (e) => {
		let m;
		try {
			m = JSON.parse(e.data);
		} catch {
			return;
		}
		if (m?.T !== 'go' || m.D === device || typeof m.H !== 'string' || !m.H.startsWith('#') || SKIP.test(m.H)) return;
		if (location.hash === m.H) return;
		remote = m.H;
		navigate?.(m.H.slice(1));
	};
	sock.onclose = () => {
		if (ws !== sock) return;
		ws = null;
		code = '';
		retry = Math.min(retry + 1, 6);
		timer = setTimeout(connect, 1000 * 2 ** retry);
	};
}

function send() {
	const h = location.hash;
	if (h === remote) {
		remote = '';
		return;
	}
	remote = '';
	if (!ws || ws.readyState !== WebSocket.OPEN || !h || SKIP.test(h)) return;
	ws.send(JSON.stringify({ T: 'go', H: h, D: device, At: Date.now() }));
}

export function startMirror(go) {
	navigate = go;
	connect();
	addEventListener('hashchange', send);
	store.On('settings', connect);
	store.On('sync', connect);
	addEventListener('online', connect);
	addEventListener('visibilitychange', () => document.visibilityState === 'visible' && connect());
}
