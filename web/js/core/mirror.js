import { store } from './store.js';
import { inBrowser } from './api.js';
import { SITE, receive, pull } from './sync.js';
import { onCamera, setCamera } from '../ui/map.js';

const SKIP = /^#(settings|sync|widget|debug|admin)?(\/|$)/;
const device = crypto.getRandomValues(new Uint32Array(2)).join('-');
localStorage.removeItem('sp.device');

let ws = null;
let code = '';
let retry = 0;
let timer = 0;
let remote = '';
let navigate = null;
let camTimer = 0;

function url(c) {
	const base = inBrowser && location.protocol.startsWith('http') && !window.__TAURI_INTERNALS__ ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}` : SITE.replace(/^http/, 'ws');
	const key = store.Get('sync')?.Key;
	if (store.Get('sync')?.Token) return `${base}/account/live`;
	return `${base}/live/${encodeURIComponent(c)}${key ? `?key=${encodeURIComponent(key)}` : ''}`;
}

const mirroring = () => !!store.Get('settings').Mirror;

function close() {
	clearTimeout(timer);
	if (ws) {
		ws.onclose = null;
		ws.close();
	}
	ws = null;
	code = '';
}

function send(m) {
	if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ ...m, D: device, At: m.At ?? Date.now() }));
}

function handle(m) {
	if (!m || m.D === device) return;
	if (m.T === 'state') return receive({ At: m.At, Data: m.Data });
	if (!mirroring()) return;
	if (m.T === 'go' && typeof m.H === 'string' && m.H.startsWith('#') && !SKIP.test(m.H) && location.hash !== m.H) {
		remote = m.H;
		navigate?.(m.H.slice(1));
	} else if (m.T === 'cam' && m.C) {
		setCamera(m.C);
	} else if (m.T === 'plan' && m.P) {
		dispatchEvent(new CustomEvent('mirror-plan', { detail: m.P }));
		if (!location.hash.startsWith('#planner')) {
			remote = '#planner';
			navigate?.('planner');
		}
	}
}

function connect() {
	const token = store.Get('sync')?.Token ?? '';
	const c = token || (store.Get('sync')?.Code ?? '');
	if (c === code && ws) return;
	close();
	if (!c) return;
	code = c;
	const sock = token ? new WebSocket(url(c), ['spoje', token]) : new WebSocket(url(c));
	ws = sock;
	sock.onopen = () => {
		retry = 0;
	};
	sock.onmessage = (e) => {
		try {
			handle(JSON.parse(e.data));
		} catch {}
	};
	sock.onclose = (e) => {
		if (ws !== sock) return;
		ws = null;
		code = '';
		if (token && e.code === 4001) pull();
		retry = Math.min(retry + 1, 3);
		timer = setTimeout(connect, 1000 * 2 ** retry);
	};
}

let lastSent = '';

function onHash() {
	const h = location.hash;
	if (h === remote) {
		remote = '';
		lastSent = h;
		return;
	}
	remote = '';
	if (h === lastSent) return;
	lastSent = h;
	if (mirroring() && h && !SKIP.test(h)) send({ T: 'go', H: h });
}

export function startMirror(go) {
	navigate = go;
	connect();
	addEventListener('navigated', onHash);
	addEventListener('sync-pushed', (e) => send({ T: 'state', At: e.detail.At, Data: e.detail.Data }));
	addEventListener('plan-changed', (e) => mirroring() && send({ T: 'plan', P: e.detail }));
	onCamera((c) => {
		if (!mirroring()) return;
		clearTimeout(camTimer);
		camTimer = setTimeout(() => send({ T: 'cam', C: c }), 150);
	});
	store.On('sync', connect);
	addEventListener('online', connect);
	addEventListener('visibilitychange', () => document.visibilityState === 'visible' && connect());
}
