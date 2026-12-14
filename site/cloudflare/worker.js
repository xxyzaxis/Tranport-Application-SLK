const HOSTS = {
	jbb: 'https://jbb.ghsq.de',
	mybus: 'https://www.mybus.dpmz.sk',
};

const RULES = [
	[/^\/up\/jbb\/gtfs\/zsr\/(VehiclePositions|TripUpdates|Alerts)$/, 10],
	[/^\/up\/mybus\/Home\/CNR_GetVehicles$/, 5],
	[/^\/up\/mybus\/Home\/GetNextDepartues$/, 5],
	[/^\/up\/mybus\/Home\/CNR_GetVehicleTimeTable$/, 5],
	[/^\/up\/mybus\/Home\/GetRouteList$/, 3600],
	[/^\/up\/mybus\/Home\/GetDispatcherMessages$/, 120],
];

const REPO = 'xxyzaxis/Tranport-Application-SLK';
const ASSET = /^(Spoje-Windows\.exe|Spoje-Android\.apk)$/;
const MAX = 64 * 1024;
const memory = new Map();

const cors = {
	'access-control-allow-origin': '*',
	'access-control-allow-methods': 'GET, PUT, DELETE, OPTIONS',
	'access-control-allow-headers': 'content-type, x-key, x-claim',
	'cache-control': 'no-store',
};

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

async function download(file) {
	if (!ASSET.test(file)) return new Response('unknown file', { status: 404 });
	const r = await fetch(`https://github.com/${REPO}/releases/latest/download/${file}`);
	if (r.status === 404) return new Response('not published', { status: 404 });
	if (!r.ok || !r.body) return new Response('download unavailable', { status: 502 });
	const headers = new Headers({ 'content-type': file.endsWith('.apk') ? 'application/vnd.android.package-archive' : 'application/vnd.microsoft.portable-executable', 'content-disposition': `attachment; filename="${file}"`, 'cache-control': 'no-store' });
	const len = r.headers.get('content-length');
	if (len) headers.set('content-length', len);
	return new Response(r.body, { headers });
}

async function up(req, u, ctx) {
	const rule = RULES.find(([re]) => re.test(u.pathname));
	if (!rule || req.method !== 'GET') return new Response('not allowed', { status: 404 });
	const ttl = rule[1];
	const key = u.pathname + u.search;
	const now = Date.now();
	const hit = memory.get(key);
	const aged = (at) => String(Math.max(0, Math.floor((now - at) / 1000)));
	if (hit && now - hit.At < ttl * 1000) return new Response(hit.Body, { status: 200, headers: { 'content-type': hit.Type, 'cache-control': 'public, max-age=0, must-revalidate', 'x-cache': 'hit', age: aged(hit.At) } });
	const cache = caches.default;
	const cacheKey = new Request(`https://cache.spoje${key}`);
	const cached = await cache.match(cacheKey);
	if (cached) {
		const body = await cached.arrayBuffer();
		const type = cached.headers.get('content-type') ?? 'application/octet-stream';
		const at = Number(cached.headers.get('x-at')) || now;
		memory.set(key, { At: at, Body: body, Type: type });
		return new Response(body, { status: 200, headers: { 'content-type': type, 'cache-control': 'public, max-age=0, must-revalidate', 'x-cache': 'hit', age: aged(at) } });
	}
	const [, , host, ...rest] = u.pathname.split('/');
	let r;
	try {
		r = await fetch(`${HOSTS[host]}/${rest.join('/')}${u.search}`, { headers: { 'x-requested-with': 'XMLHttpRequest', accept: req.headers.get('accept') ?? '*/*', 'user-agent': 'spoje-web (+https://slovaktransit.xyz)' }, signal: AbortSignal.timeout(15000) });
	} catch {
		return new Response('upstream unreachable', { status: 502, headers: { 'cache-control': 'no-store' } });
	}
	const body = await r.arrayBuffer();
	const type = r.headers.get('content-type') ?? 'application/octet-stream';
	if (r.ok) {
		memory.set(key, { At: now, Body: body, Type: type });
		if (memory.size > 500) memory.delete(memory.keys().next().value);
		ctx.waitUntil(cache.put(cacheKey, new Response(body, { headers: { 'content-type': type, 'cache-control': `public, max-age=${ttl}`, 'x-at': String(now) } })));
	}
	return new Response(body, { status: r.status, headers: { 'content-type': type, 'cache-control': r.ok ? 'public, max-age=0, must-revalidate' : 'no-store', 'x-cache': 'miss', age: '0' } });
}

const RESERVED = new Set(['tung-tung-tung-sahur']);

function normCode(raw) {
	const s = decodeURIComponent(raw);
	const legacy = s.toUpperCase();
	if (/^[A-Z2-9]{16}$/.test(legacy)) return legacy;
	const words = s.toLowerCase();
	return /^[a-z0-9]{1,20}(-[a-z0-9]{1,20}){2,7}$/.test(words) && words.length <= 80 ? words : '';
}

function randomKey() {
	const a = 'abcdefghijkmnpqrstuvwxyz23456789';
	return [...crypto.getRandomValues(new Uint8Array(24))].map((x) => a[x % a.length]).join('');
}

function same(a, b) {
	if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
	let d = 0;
	for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return d === 0;
}

const pub = (v) => ({ At: v.At, Data: v.Data });

async function sync(req, u, env) {
	if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
	const code = normCode(u.pathname.slice(6));
	if (!code) return json({ Error: 'bad-code' }, 400);
	const store = env.SYNC;
	const key = req.headers.get('x-key') ?? '';
	const current = await store.get(code, 'json');
	if (current?.Key && !same(key, current.Key)) return json({ Error: 'protected' }, 403);
	if (req.method === 'GET') return current ? json(pub(current)) : json({ Error: 'not-found' }, 404);
	if (req.method === 'PUT') {
		const text = await req.text();
		if (text.length > MAX) return json({ Error: 'too-large' }, 413);
		let body;
		try {
			body = JSON.parse(text);
		} catch {
			return json({ Error: 'bad-body' }, 400);
		}
		if (typeof body?.At !== 'number' || typeof body?.Data !== 'object') return json({ Error: 'bad-body' }, 400);
		if (body.Create && current) return json({ Error: 'exists' }, 409);
		if (!body.Create && !current) return json({ Error: 'not-found' }, 404);
		let newKey = current?.Key ?? '';
		if (current?.Key && typeof body.NewKey === 'string' && /^[a-z0-9]{2,20}(-[a-z0-9]{1,20}){2,5}$/.test(body.NewKey)) newKey = body.NewKey;
		if (body.Create && RESERVED.has(code)) {
			if (!env.CLAIM_KEY || !same(req.headers.get('x-claim') ?? '', env.CLAIM_KEY)) return json({ Error: 'protected' }, 403);
			newKey = randomKey();
		}
		if (current && current.At > body.At) return json(pub(current), 409);
		const saved = { At: body.At, Data: body.Data, ...(newKey ? { Key: newKey } : {}) };
		await store.put(code, JSON.stringify(saved));
		return json((body.Create || body.NewKey) && newKey ? { ...pub(saved), Key: newKey } : pub(saved));
	}
	if (req.method === 'DELETE') {
		await store.delete(code);
		return json({ Ok: true });
	}
	return json({ Error: 'method' }, 405);
}

export class Room {
	constructor(state) {
		this.state = state;
	}

	async fetch() {
		const [client, server] = Object.values(new WebSocketPair());
		this.state.acceptWebSocket(server);
		return new Response(null, { status: 101, webSocket: client });
	}

	webSocketMessage(ws, msg) {
		if (typeof msg !== 'string' || msg.length > 65536) return;
		for (const other of this.state.getWebSockets()) {
			if (other === ws) continue;
			try {
				other.send(msg);
			} catch {}
		}
	}

	webSocketClose(ws, code) {
		try {
			ws.close(code === 1005 ? 1000 : code, 'bye');
		} catch {}
	}
}

async function live(req, u, env) {
	const code = normCode(u.pathname.slice(6));
	if (!code) return new Response('bad code', { status: 400 });
	if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('websocket only', { status: 426 });
	const current = await env.SYNC.get(code, 'json');
	if (!current && RESERVED.has(code)) return new Response('not ready', { status: 404 });
	if (current?.Key && !same(u.searchParams.get('key') ?? '', current.Key)) return new Response('protected', { status: 403 });
	return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(req);
}

export default {
	async fetch(req, env, ctx) {
		const u = new URL(req.url);
		if (u.pathname.startsWith('/live/')) return live(req, u, env);
		if (u.pathname.startsWith('/sync/')) return sync(req, u, env);
		if (u.pathname.startsWith('/download/')) return download(decodeURIComponent(u.pathname.slice(10)));
		if (u.pathname === '/up/time') return new Response(JSON.stringify({ Now: Date.now() }), { headers: { ...cors, 'content-type': 'application/json' } });
		if (u.pathname.startsWith('/up/')) return up(req, u, ctx);
		return env.ASSETS.fetch(req);
	},
};
