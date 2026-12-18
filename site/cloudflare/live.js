import { ALL, allBuses, fetchKey, pick } from './feeds.js';

const EVERY = 8000;
const QUIET = 30000;
const SILENT = 150000;
const PER_MINUTE = 240;
const enc = new TextEncoder();

async function gzip(bytes) {
	return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
}

// One frame: a line of JSON, then the answer itself, packed when that saves something.
async function pack(bytes) {
	return bytes.byteLength > 900 ? { Z: 1, Body: await gzip(bytes) } : { Body: new Uint8Array(bytes) };
}

function frame(head, packed) {
	const h = enc.encode(`${JSON.stringify(packed.Z ? { ...head, Z: 1 } : head)}\n`);
	const out = new Uint8Array(h.length + packed.Body.length);
	out.set(h);
	out.set(packed.Body, h.length);
	return out;
}

// One object for everybody: it reads the live data once and pushes it to every open app. The sockets
// hibernate, so between two readings nothing runs, and with nobody watching nothing is read at all.
export class Live {
	constructor(state) {
		this.state = state;
		this.buses = null;
		this.reading = false;
		this.shared = new Map();
		this.used = new WeakMap();
		state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
	}

	async fetch() {
		const [client, server] = Object.values(new WebSocketPair());
		this.state.acceptWebSocket(server);
		server.serializeAttachment({ At: Date.now() });
		return new Response(null, { status: 101, webSocket: client });
	}

	watchers() {
		const now = Date.now();
		return this.state.getWebSockets().filter((ws) => {
			const a = ws.deserializeAttachment() ?? {};
			if (now - Math.max(a.At ?? 0, this.state.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0) > SILENT) {
				this.webSocketClose(ws, 1001);
				return false;
			}
			return !!a.Watch;
		});
	}

	busFrame() {
		const b = this.buses;
		return frame({ T: 'buses', A: Math.max(0, Math.round((Date.now() - b.At) / 1000)), N: b.Next }, b.Packed);
	}

	async alarm() {
		if (!this.watchers().length) return;
		await this.state.storage.setAlarm(Date.now() + EVERY);
		this.reading = true;
		const got = await allBuses().catch(() => null);
		this.reading = false;
		if (!got) return;
		const Next = got.Text.includes('<p>') ? EVERY : QUIET;
		if (Next !== EVERY) await this.state.storage.setAlarm(got.At + Next);
		this.buses = { At: got.At, Next, Packed: await pack(enc.encode(got.Text)) };
		const out = this.busFrame();
		for (const ws of this.watchers()) this.give(ws, out);
	}

	give(ws, data) {
		try {
			ws.send(data);
		} catch {}
	}

	allowed(ws) {
		const now = Date.now();
		const u = this.used.get(ws);
		if (!u || now - u.From > 60000) this.used.set(ws, { From: now, N: 1 });
		else if (++u.N > PER_MINUTE) return false;
		return true;
	}

	async webSocketMessage(ws, text) {
		if (!this.allowed(ws)) return ws.close(1008, 'slow down');
		let m = null;
		try {
			m = typeof text === 'string' && text.length < 400 ? JSON.parse(text) : null;
		} catch {}
		if (!m) return;
		if (typeof m.Watch === 'boolean') {
			ws.serializeAttachment({ At: Date.now(), Watch: m.Watch });
			if (!m.Watch) return;
			if (this.buses && Date.now() - this.buses.At < this.buses.Next + 2000) this.give(ws, this.busFrame());
			else if (!this.reading) return this.state.storage.setAlarm(Date.now());
			if ((await this.state.storage.getAlarm()) === null) await this.state.storage.setAlarm(Date.now());
			return;
		}
		if (!Number.isInteger(m.I) || typeof m.P !== 'string') return;
		const got = await this.answer(m.P).catch(() => null);
		this.give(ws, got ? frame({ T: 'got', I: m.I, S: got.Status, A: Math.max(0, Math.floor((Date.now() - got.At) / 1000)), C: got.Type }, got.Packed) : frame({ T: 'got', I: m.I, S: 502, A: 0, C: 'text/plain' }, { Body: new Uint8Array() }));
	}

	// Everyone who asks for the same thing at the same time gets the same answer.
	answer(path) {
		const what = path.startsWith('/up/') ? pick(new URL(path, 'https://live')) : null;
		if (!what || what.Key === ALL) return Promise.resolve(null);
		const now = Date.now();
		const hit = this.shared.get(what.Key);
		if (hit && now - hit.At < what.Ttl * 1000) return hit.Wait;
		const Wait = fetchKey(what.Key, '*/*', 8000).then(async (r) => {
			if (!r?.Ok) this.shared.delete(what.Key);
			if (!r) throw new Error('unavailable');
			return { At: now, Status: r.Status, Type: r.Type, Packed: await pack(r.Body) };
		}).catch((e) => {
			this.shared.delete(what.Key);
			throw e;
		});
		this.shared.delete(what.Key);
		this.shared.set(what.Key, { At: now, Wait });
		if (this.shared.size > 400) this.shared.delete(this.shared.keys().next().value);
		return Wait;
	}

	webSocketClose(ws, code) {
		try {
			ws.close(code === 1005 || code === 1006 ? 1000 : code, 'bye');
		} catch {}
	}
}
