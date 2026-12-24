import init, { Engine } from './spoje_engine.js';
import { RELEASE_REPO } from '/js/core/version.js';
import { createFeed } from '/js/core/feed.js';

const SITE = 'https://slovaktransit.xyz';
const origin = self.location.origin;
let debug = false;
let running = null;
const realFetch = self.fetch.bind(self);

// Inside the Windows and Android app the page has its own address, so the connection goes to the site.
const inApp = !/^https?:$/.test(self.location.protocol) || /\.localhost$/.test(self.location.hostname);
const feed = createFeed({
	url: `${(inApp ? SITE : origin).replace(/^http/, 'ws')}/up/ws`,
	onBuses: (text, age) => {
		if (!running?.push_vehicles) return false;
		const seen = running.push_vehicles(text, age);
		if (seen) self.postMessage({ pushed: true });
		return seen;
	},
	onRoads: (text) => self.postMessage({ roads: text }),
});

// The last timetable of every operator stays on the device, so the app also works without a connection.
const KEPT = 'timetables';

async function timetable(url, opts) {
	const store = await self.caches?.open(KEPT).catch(() => null);
	try {
		const res = await realFetch(url, { ...opts, signal: AbortSignal.timeout?.(60000) });
		if (res.ok && store) await store.put(url, res.clone()).catch(() => {});
		if (res.status < 500) return res;
		return (await store?.match(url)) ?? res;
	} catch (e) {
		const kept = await store?.match(url);
		if (kept) return kept;
		throw e;
	}
}

self.fetch = async (input, opts) => {
	const url = typeof input === 'string' ? input : input.url ?? String(input);
	const live = url.startsWith(`${origin}/up/`);
	const started = performance.now();
	let pushed = false;
	try {
		const normal = () => (/\.zip$/.test(url) ? timetable(url, opts) : realFetch(input, opts));
		const res = live ? await feed(url.slice(origin.length), normal, () => pushed = true) : await normal();
		if (debug) {
			const size = Number(res.headers.get('content-length')) || null;
			self.postMessage({ log: { Url: url, Status: res.status, Ms: Math.round(performance.now() - started), Note: [size ? `${Math.round(size / 1024)} KB` : '', pushed ? 'live connection' : '', res.headers.get('cache-status')?.includes('hit') ? 'shared cache hit' : ''].filter(Boolean).join(' · ') } });
		}
		return res;
	} catch (e) {
		if (debug) self.postMessage({ log: { Url: url, Status: 0, Ms: Math.round(performance.now() - started), Errors: [String(e?.message ?? e)] } });
		throw e;
	}
};

let ready = null;
let clock = 0;
let fixes = '';
let hazards = '';
let booted = false;

function boot() {
	ready = init({ module_or_path: new URL('./spoje_engine_bg.wasm', import.meta.url) }).then(() => {
		const engine = new Engine(`${origin}/up`, [`https://raw.githubusercontent.com/${RELEASE_REPO}/data/{file}`], [`${origin}/data/{file}`]);
		engine.set_clock?.(clock);
		if (fixes) engine.set_stop_fixes?.(fixes);
		if (hazards) engine.set_traffic?.(hazards);
		setInterval(() => engine.sweep(), 60000);
		booted = true;
		running = engine;
		return engine;
	});
	ready.catch(() => {
		ready = null;
	});
	return ready;
}

boot();

self.onmessage = async (e) => {
	if ('debug' in e.data) {
		debug = !!e.data.debug;
		return;
	}
	if ('fixes' in e.data) {
		fixes = String(e.data.fixes);
		ready?.then((engine) => engine.set_stop_fixes?.(fixes)).catch(() => {});
		return;
	}
	if ('traffic' in e.data) {
		hazards = String(e.data.traffic);
		ready?.then((engine) => engine.set_traffic?.(hazards)).catch(() => {});
		return;
	}
	if ('roads' in e.data) {
		feed.roads?.(!!e.data.roads);
		return;
	}
	if ('clock' in e.data) {
		clock = Number(e.data.clock) || 0;
		ready?.then((engine) => engine.set_clock?.(clock)).catch(() => {});
		return;
	}
	const { id, url } = e.data;
	if (url.startsWith('/up/')) {
		try {
			const res = await feed(url, () => realFetch(`${inApp ? SITE : origin}${url}`));
			self.postMessage({ id, status: res.status, body: await res.text() });
		} catch (err) {
			self.postMessage({ id, status: 502, body: JSON.stringify({ Error: 'upstream', Message: String(err?.message ?? err) }) });
		}
		return;
	}
	try {
		const [status, body] = await (await (ready ?? boot())).get(url);
		self.postMessage({ id, status, body });
	} catch (err) {
		const message = String(err?.message ?? err);
		self.postMessage({ id, status: 500, body: JSON.stringify({ Error: 'engine', Message: message }), fatal: !booted || /unreachable|RuntimeError/i.test(message) || err instanceof WebAssembly.RuntimeError });
	}
};
