import init, { Engine } from './spoje_engine.js';
import { RELEASE_REPO } from '/js/core/version.js';

const origin = self.location.origin;
const ready = init({ module_or_path: new URL('./spoje_engine_bg.wasm', import.meta.url) }).then(() => {
	const engine = new Engine(`${origin}/up`, [`https://raw.githubusercontent.com/${RELEASE_REPO}/data/{file}`], [`${origin}/data/{file}`]);
	setInterval(() => engine.sweep(), 60000);
	return engine;
});

self.onmessage = async (e) => {
	const { id, url } = e.data;
	try {
		const [status, body] = await (await ready).get(url);
		self.postMessage({ id, status, body });
	} catch (err) {
		const message = String(err?.message ?? err);
		self.postMessage({ id, status: 500, body: JSON.stringify({ Error: 'engine', Message: message }), fatal: /unreachable|RuntimeError/i.test(message) || err instanceof WebAssembly.RuntimeError });
	}
};
