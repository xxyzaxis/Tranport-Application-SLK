import init, { Engine } from './spoje_engine.js';
import { RELEASE_REPO } from '/js/core/version.js';

const origin = self.location.origin;
let debug = false;
const realFetch = self.fetch.bind(self);

self.fetch = async (input, opts) => {
	if (!debug) return realFetch(input, opts);
	const url = typeof input === 'string' ? input : input.url;
	const started = performance.now();
	try {
		const res = await realFetch(input, opts);
		const size = Number(res.headers.get('content-length')) || null;
		self.postMessage({ log: { Url: url, Status: res.status, Ms: Math.round(performance.now() - started), Note: [size ? `${Math.round(size / 1024)} KB` : '', res.headers.get('cache-status')?.includes('hit') ? 'shared cache hit' : ''].filter(Boolean).join(' · ') } });
		return res;
	} catch (e) {
		self.postMessage({ log: { Url: url, Status: 0, Ms: Math.round(performance.now() - started), Errors: [String(e?.message ?? e)] } });
		throw e;
	}
};

let ready = null;
let clock = 0;
let booted = false;

function boot() {
	ready = init({ module_or_path: new URL('./spoje_engine_bg.wasm', import.meta.url) }).then(() => {
		const engine = new Engine(`${origin}/up`, [`https://raw.githubusercontent.com/${RELEASE_REPO}/data/{file}`], [`${origin}/data/{file}`]);
		engine.set_clock?.(clock);
		setInterval(() => engine.sweep(), 60000);
		booted = true;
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
	if ('clock' in e.data) {
		clock = Number(e.data.clock) || 0;
		ready?.then((engine) => engine.set_clock?.(clock)).catch(() => {});
		return;
	}
	const { id, url } = e.data;
	try {
		const [status, body] = await (await (ready ?? boot())).get(url);
		self.postMessage({ id, status, body });
	} catch (err) {
		const message = String(err?.message ?? err);
		self.postMessage({ id, status: 500, body: JSON.stringify({ Error: 'engine', Message: message }), fatal: !booted || /unreachable|RuntimeError/i.test(message) || err instanceof WebAssembly.RuntimeError });
	}
};
