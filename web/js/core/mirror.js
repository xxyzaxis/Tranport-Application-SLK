import { store } from './store.js';
import { inBrowser } from './api.js';
import { SITE, receive, pull, setLinked, setStatus } from './sync.js';
import { pref } from './prefs.js';
import { cfg } from './remote.js';
import { onCamera, setCamera } from '../ui/map.js';

// Screens that stay on their own device. While one is open the others see "nothing is open".
const PRIVATE = /^#(settings|sync|widget|debug|admin)(\/|$)/;
// Screens about something a person picked. Closing one closes it everywhere.
const PICKED = /^#(stop|trip|line|lines|timetable|disruptions)\//;
// These are never replaced from another device: a half-filled form or an unsaved change would be lost.
const BUSY = /^#(sync|widget|admin)(\/|$)/;
export const busy = () => BUSY.test(location.hash);
const NOTHING = '#';
const PING = 45000;
const ANSWER = 6000;
const device = crypto.getRandomValues(new Uint32Array(2)).join('-');
localStorage.removeItem('sp.device');

let ws = null;
let code = '';
let retry = 0;
let timer = 0;
let navigate = null;
let camTimer = 0;
let heard = 0;
let waiting = 0;
// What the devices last agreed is open, and when.
let shown = { H: '', At: 0 };
// The screen that is really open here, and whether the change under way came from another device.
let mine = '';
let silent = false;

function url(c) {
	const base = inBrowser && location.protocol.startsWith('http') && !window.__TAURI_INTERNALS__ ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}` : SITE.replace(/^http/, 'ws');
	const key = store.Get('sync')?.Key;
	if (store.Get('sync')?.Token) return `${base}/account/live`;
	return `${base}/live/${encodeURIComponent(c)}${key ? `?key=${encodeURIComponent(key)}` : ''}`;
}

export const mirroring = (what) => !!store.Get('settings').Mirror && cfg('MirrorOn') && pref(`MirrorUse.${what}`);

function close() {
	clearTimeout(timer);
	clearTimeout(waiting);
	if (ws) {
		ws.onclose = null;
		ws.close();
	}
	ws = null;
	code = '';
	setLinked(false);
	setStatus({ Devices: 0 });
}

function send(m) {
	if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ ...m, D: device, At: m.At ?? Date.now() }));
}

const parts = (h) => h.slice(1).split('/').map((x) => {
	try {
		return decodeURIComponent(x);
	} catch {
		return x;
	}
});

function open(hash) {
	silent = true;
	try {
		navigate?.(hash);
	} finally {
		silent = false;
	}
}

// Shows here what another device opened, chose or closed.
function follow(h, at) {
	const now = location.hash;
	if (BUSY.test(now)) return;
	// Someone changing their settings is interrupted only by a stop or trip, not by another device changing tabs.
	if (PRIVATE.test(now) && !PICKED.test(h)) return;
	shown = { H: h, At: at };
	if (h === NOTHING) {
		if (PICKED.test(now)) open('');
		return;
	}
	if (now === h) return;
	const a = parts(h), b = parts(now);
	if (a[0] === 'stop' && b[0] === 'stop' && a[1] === b[1]) {
		// The same stop: only the chosen direction or line differs, so the screen stays.
		history.replaceState(history.state, '', h);
		mine = h;
		dispatchEvent(new CustomEvent('stop-view', { detail: { Only: a[2] ?? '', Line: a[3] ?? '' } }));
	} else open(h.slice(1));
}

const valid = (h) => typeof h === 'string' && h.length < 2000 && (h === NOTHING || (/^#[a-z]/.test(h) && !PRIVATE.test(h)));

function handle(m) {
	if (!m || m.D === device) return;
	if (m.T === 'here') return setStatus({ Devices: Math.max(0, Number(m.N) || 0) });
	if (m.T === 'state') return receive({ At: m.At, Data: m.Data });
	if (m.T === 'newer') return pull();
	if (m.T === 'go' && mirroring('Screens') && valid(m.H)) follow(m.H, Date.now());
	// What the others had open while this device was asleep. Only something still open here is changed by it.
	else if (m.T === 'now' && mirroring('Screens') && valid(m.H)) {
		const at = Date.now() - (Number(m.Age) || 0);
		if (at > shown.At && PICKED.test(location.hash)) follow(m.H, at);
	} else if (m.T === 'cam' && m.C && mirroring('Camera')) {
		setCamera(m.C);
	// Versions before 4.10 send plans this way. Now they are part of the shared copy, see plans.js.
	} else if (m.T === 'plan' && m.P && mirroring('Planner')) {
		dispatchEvent(new CustomEvent('mirror-plan', { detail: m.P }));
		if (!location.hash.startsWith('#planner') && !BUSY.test(location.hash)) {
			open('planner');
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
		heard = Date.now();
		setLinked(true);
		// Anything sent while the connection was down was missed.
		pull();
	};
	sock.onmessage = (e) => {
		heard = Date.now();
		clearTimeout(waiting);
		waiting = 0;
		if (e.data === 'pong') return;
		try {
			handle(JSON.parse(e.data));
		} catch {}
	};
	sock.onclose = (e) => {
		if (ws !== sock) return;
		ws = null;
		code = '';
		setLinked(false);
		setStatus({ Devices: 0 });
		if (token && e.code === 4001) pull();
		retry = Math.min(retry + 1, 6);
		timer = setTimeout(connect, 1000 * 2 ** retry);
	};
}

// A phone that slept can hold a connection that looks open but is dead. No answer to a ping means a new one.
function check(quiet = 0) {
	if (document.visibilityState !== 'visible' || !navigator.onLine) return;
	if (!ws) return connect();
	if (ws.readyState !== WebSocket.OPEN || waiting || Date.now() - heard < quiet) return;
	ws.send('ping');
	waiting = setTimeout(() => {
		waiting = 0;
		close();
		connect();
	}, ANSWER);
}

function onView(hash) {
	const h = PRIVATE.test(hash) ? NOTHING : hash;
	const before = mine;
	mine = hash;
	if (silent) {
		shown = { H: h, At: Date.now() };
		return;
	}
	if (h === shown.H) return;
	// Going between a tab and Settings closes nothing on the other devices.
	const tell = h === NOTHING ? PICKED.test(before) : PICKED.test(h) || !PRIVATE.test(before);
	shown = { H: h, At: Date.now() };
	if (tell && mirroring('Screens')) send({ T: 'go', H: h });
}

export function startMirror(go) {
	navigate = go;
	mine = location.hash;
	shown = { H: mine.length > 1 ? mine : '', At: Date.now() };
	connect();
	addEventListener('navigated', (e) => onView(e.detail ?? location.hash));
	onCamera((c) => {
		if (!mirroring('Camera')) return;
		clearTimeout(camTimer);
		camTimer = setTimeout(() => send({ T: 'cam', C: c }), 150);
	});
	store.On('sync', connect);
	addEventListener('online', () => check());
	addEventListener('visibilitychange', () => check());
	setInterval(() => check(PING), PING);
}
