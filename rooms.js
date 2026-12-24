import { json, same } from './shared.js';

const DAY = 86400000;
const KEEP = 730 * DAY;
const RESERVED = new Set(['tung-tung-tung-sahur']);
const pub = (v) => ({ At: v.At, Data: v.Data });

function randomKey() {
	const a = 'abcdefghijkmnpqrstuvwxyz23456789';
	return [...crypto.getRandomValues(new Uint8Array(24))].map((x) => a[x % a.length]).join('');
}

// Decides about a new copy. A device that says which copy it merged with (Prev) is accepted only if that
// is still the newest one, so it can never write over a change it has not seen. The server then sets the
// time, because device clocks differ. Versions of the app before 4.5 send no Prev and are compared by time.
export function accept(now, body) {
	if (typeof body.Prev === 'number') return (now?.At ?? 0) === body.Prev ? Math.max(Date.now(), (now?.At ?? 0) + 1) : 0;
	return now && now.At > body.At ? 0 : Math.max(1, Math.min(body.At, Date.now() + 60000));
}

// Live messages between the devices of one person. The last opened screen stays with the connection it
// came from, for devices that were asleep, and is gone when that device disconnects.
export function greet(sockets, ws, extra = {}) {
	let last = null;
	for (const other of sockets) {
		const a = other === ws ? null : other.deserializeAttachment();
		if (a?.G && a.At > (last?.At ?? 0)) last = a;
	}
	ws.serializeAttachment(extra);
	if (last) ws.send(JSON.stringify({ T: 'now', H: last.G, Age: Date.now() - last.At }));
	count(sockets);
}

export function count(sockets, gone = null) {
	const open = sockets.filter((x) => x !== gone && x.readyState === 1);
	const text = JSON.stringify({ T: 'here', N: open.length });
	for (const ws of open) {
		try {
			ws.send(text);
		} catch {}
	}
}

// Tells every connected device about a new copy. Devices that already have it ignore it.
export function spread(sockets, message) {
	const text = JSON.stringify(message);
	for (const ws of sockets) {
		try {
			ws.send(text);
		} catch {}
	}
}

export function relay(sockets, ws, msg) {
	if (typeof msg !== 'string' || msg.length > 65536) return;
	if (msg.startsWith('{"T":"go"')) {
		try {
			const { H } = JSON.parse(msg);
			if (typeof H === 'string' && H.length < 1500) ws.serializeAttachment({ ...ws.deserializeAttachment(), G: H, At: Date.now() });
		} catch {}
	}
	for (const other of sockets) {
		if (other === ws) continue;
		try {
			other.send(msg);
		} catch {}
	}
}

// One object per sync code: it holds the shared copy and connects the devices that use it.
export class Room {
	constructor(state, env) {
		this.state = state;
		this.env = env;
		this.store = state.storage;
		state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
	}

	async load(code) {
		if (this.doc) return this.doc.Gone ? null : this.doc;
		const kept = await this.store.get('doc');
		if (kept) {
			this.doc ??= kept;
			return this.doc.Gone ? null : this.doc;
		}
		// Codes made before 4.5 are in the key-value store. They move here the first time they are used.
		const old = await this.env.SYNC.get(code, 'json');
		if (old && !this.doc) await this.save(old);
		return this.doc && !this.doc.Gone ? this.doc : null;
	}

	async save(doc) {
		this.doc = { ...doc, Kept: Date.now() };
		await this.store.put('doc', this.doc);
		if (await this.store.getAlarm() === null) await this.store.setAlarm(Date.now() + 30 * DAY);
	}

	async alarm() {
		const doc = await this.store.get('doc');
		if (!doc || (doc.Kept ?? 0) < Date.now() - (doc.Gone ? DAY : KEEP)) {
			this.doc = undefined;
			return this.store.deleteAll();
		}
		await this.store.setAlarm(Date.now() + 30 * DAY);
	}

	async fetch(req) {
		const code = req.headers.get('x-code');
		const key = req.headers.get('x-key') ?? '';
		const now = await this.load(code);
		const socket = req.headers.get('upgrade')?.toLowerCase() === 'websocket';
		if (socket && !now) return new Response('not found', { status: 404 });
		if (now?.Key && !same(key, now.Key)) return socket ? new Response('protected', { status: 403 }) : json({ Error: 'protected' }, 403);
		if (socket) {
			const [client, server] = Object.values(new WebSocketPair());
			this.state.acceptWebSocket(server);
			greet(this.state.getWebSockets(), server);
			return new Response(null, { status: 101, webSocket: client });
		}
		if (req.method === 'GET') {
			if (now && Date.now() - (now.Kept ?? 0) > 30 * DAY) await this.save(now);
			return now ? json(pub(now)) : json({ Error: 'not-found' }, 404);
		}
		if (req.method === 'DELETE') {
			if (now) {
				await this.save({ Gone: true, At: now.At });
				await this.env.SYNC.delete(code);
				await this.store.setAlarm(Date.now() + 2 * DAY);
				spread(this.state.getWebSockets(), { T: 'newer' });
				// Whoever uses the code after it was made again is somebody else.
				for (const ws of this.state.getWebSockets()) ws.close(4001, 'deleted');
			}
			return json({ Ok: true });
		}
		const body = await req.json();
		// Reading the body lets other requests in, so look at the newest copy again.
		const current = this.doc && !this.doc.Gone ? this.doc : null;
		if (body.Create && current) return json({ Error: 'exists' }, 409);
		if (!body.Create && !current) return json({ Error: 'not-found' }, 404);
		let Key = current?.Key ?? '';
		if (Key && typeof body.NewKey === 'string' && /^[a-z0-9]{2,20}(-[a-z0-9]{1,20}){2,5}$/.test(body.NewKey)) Key = body.NewKey;
		if (body.Create && RESERVED.has(code)) {
			if (!this.env.CLAIM_KEY || !same(req.headers.get('x-claim') ?? '', this.env.CLAIM_KEY)) return json({ Error: 'protected' }, 403);
			Key = randomKey();
		}
		const At = body.Create ? Date.now() : accept(current, body);
		if (!At) return json(pub(current), 409);
		await this.save({ At, Data: body.Data, ...(Key ? { Key } : {}) });
		spread(this.state.getWebSockets(), { T: 'state', At, Data: body.Data });
		return json((body.Create || body.NewKey) && Key ? { ...pub(this.doc), Key } : pub(this.doc));
	}

	webSocketMessage(ws, msg) {
		relay(this.state.getWebSockets(), ws, msg);
	}

	webSocketClose(ws, code) {
		try {
			ws.close(code === 1005 || code === 1006 ? 1000 : code, 'bye');
		} catch {}
		count(this.state.getWebSockets(), ws);
	}
}
