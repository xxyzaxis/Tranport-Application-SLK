const SITE = 'https://slovaktransit.xyz';
const RESYNC_MS = 15 * 60 * 1000;
const JUMP_MS = 2000;
const GAP_MS = 15000;

let offsetMs = 0;
let syncedAt = 0;
let syncing = null;
let started = false;
let lastWall = Date.now();
let lastMono = performance.now();
let engineHook = null;
const listeners = new Set();

export function nowMs() {
	return Date.now() + offsetMs;
}

export function nowSec() {
	return Math.floor(nowMs() / 1000);
}

export function clockOffsetSec() {
	return Math.round(offsetMs / 1000);
}

export function onClock(fn) {
	listeners.add(fn);
	return () => listeners.delete(fn);
}

function emit(reason) {
	for (const fn of [...listeners]) {
		try {
			fn(reason);
		} catch {}
	}
	dispatchEvent(new CustomEvent('clock', { detail: reason }));
}

function apply(next) {
	const off = Math.abs(next) < 1500 ? 0 : Math.round(next);
	const changed = Math.abs(off - offsetMs) >= JUMP_MS;
	offsetMs = off;
	engineHook?.(off / 1000);
	if (changed) emit('clock');
}

export function setEngineClockHook(fn) {
	engineHook = fn;
	fn(offsetMs / 1000);
}

export function setServerTime(sec) {
	if (Number.isFinite(sec) && sec > 0) apply(sec * 1000 - Date.now());
}

function timeUrl() {
	const inPage = location.protocol.startsWith('http') || !!window.__TAURI_INTERNALS__;
	return `${inPage ? '' : SITE}/up/time`;
}

export function syncClock(force = false) {
	if (!force && Date.now() - syncedAt < RESYNC_MS) return Promise.resolve();
	if (syncing) return syncing;
	syncing = (async () => {
		try {
			if (!navigator.onLine) return;
			const ask = async (url, read) => {
				const t0 = performance.now();
				const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout?.(5000) });
				const t1 = performance.now();
				if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null;
				return { Now: read(await res.json()), t0, t1 };
			};
			const got = (await ask(timeUrl(), (j) => j.Now).catch(() => null)) ?? (await ask('/api/health', (j) => j.Time * 1000 + 500).catch(() => null));
			if (!got) return;
			const { Now, t0, t1 } = got;
			const rtt = t1 - t0;
			if (!Number.isFinite(Now) || rtt > 4000) return;
			syncedAt = Date.now();
			apply(Now - (Date.now() - (performance.now() - t1) - rtt / 2));
		} catch {
		} finally {
			syncing = null;
		}
	})();
	return syncing;
}

function check() {
	const wall = Date.now();
	const mono = performance.now();
	const dWall = wall - lastWall;
	const dMono = mono - lastMono;
	lastWall = wall;
	lastMono = mono;
	if (Math.abs(dWall - dMono) > JUMP_MS) {
		syncClock(true);
		emit('clock');
	} else if (dMono > GAP_MS) {
		emit('resume');
	}
}

function resume() {
	check();
	syncClock();
	emit('resume');
}

export function startClock() {
	if (started) return;
	started = true;
	// Every 5 s is enough to notice a changed clock or a device that slept; visibility, focus and
	// network events catch the rest at once.
	const loop = () => {
		check();
		setTimeout(loop, 5000);
	};
	setTimeout(loop, 5000);
	document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && resume());
	addEventListener('pageshow', (e) => e.persisted && resume());
	addEventListener('focus', () => check());
	addEventListener('online', () => {
		syncClock(true);
		emit('resume');
	});
	syncClock(true);
}
