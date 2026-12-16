const HOSTS = {
	jbb: 'https://jbb.ghsq.de',
	mybus: 'https://www.mybus.dpmz.sk',
	zilina: 'https://opendata.zilina.sk',
};

// Allowed upstream paths, how long answers are shared, and the only query parameters each accepts
// (anything else is dropped, so the proxy cannot be used to send arbitrary requests upstream).
const RULES = [
	[/^\/up\/jbb\/gtfs\/zsr\/(VehiclePositions|TripUpdates|Alerts)$/, 10, {}],
	[/^\/up\/mybus\/Home\/CNR_GetVehicles$/, 8, { r: /^[\w-]{0,8}$/, d: /^[\w-]{0,8}$/, nb: /^[\w-]{0,8}$/, krs: /^[\w-]{0,8}$/ }],
	[/^\/up\/mybus\/Home\/GetNextDepartues$/, 5, { busStopId: /^\d{1,6}$/ }],
	[/^\/up\/mybus\/Home\/CNR_GetVehicleTimeTable$/, 5, { n: /^\d{1,6}$/ }],
	[/^\/up\/mybus\/Home\/GetRouteList$/, 3600, { ttId: /^\d{1,6}$/ }],
	[/^\/up\/mybus\/Home\/GetDispatcherMessages$/, 120, {}],
	[/^\/up\/zilina\/api\/datasets\/v1\/public-transport\/stops\/list$/, 5, { stopId: /^\d{1,6}$/, extras: /^\{"departures":true\}$/ }],
];

// Requests a client may make per minute (Workers rate limiting; skipped where not configured).
async function limited(env, binding, req, what) {
	const lim = env[binding];
	if (!lim?.limit) return false;
	const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
	const { success } = await lim.limit({ key: `${what}:${ip}` });
	return !success;
}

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

async function download(req, file, env, ctx) {
	if (!ASSET.test(file)) return new Response('unknown file', { status: 404 });
	const r = await fetch(`https://github.com/${REPO}/releases/latest/download/${file}`);
	if (r.status === 404) return new Response('not published', { status: 404 });
	if (!r.ok || !r.body) return new Response('download unavailable', { status: 502 });
	const headers = new Headers({ 'content-type': file.endsWith('.apk') ? 'application/vnd.android.package-archive' : 'application/vnd.microsoft.portable-executable', 'content-disposition': `attachment; filename="${file}"`, 'cache-control': 'no-store' });
	const len = r.headers.get('content-length');
	if (len) headers.set('content-length', len);
	if (req.method === 'GET') ctx.waitUntil(hub(env).fetch(`https://hub/count?name=${encodeURIComponent(`file:${file}`)}`).catch(() => {}));
	return new Response(r.body, { headers });
}

async function up(req, u, ctx) {
	const rule = RULES.find(([re]) => re.test(u.pathname));
	if (!rule || req.method !== 'GET') return new Response('not allowed', { status: 404 });
	const ttl = rule[1];
	const params = new URLSearchParams();
	for (const [name, re] of Object.entries(rule[2])) {
		const v = u.searchParams.get(name);
		if (v === null) continue;
		if (!re.test(v)) return new Response('bad parameter', { status: 400 });
		params.set(name, v);
	}
	const search = params.size ? `?${params}` : '';
	const key = u.pathname + search;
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
		r = await fetch(`${HOSTS[host]}/${rest.join('/')}${search}`, { headers: { 'x-requested-with': 'XMLHttpRequest', accept: req.headers.get('accept') ?? '*/*', 'user-agent': 'spoje-web (+https://slovaktransit.xyz)' }, signal: AbortSignal.timeout(15000) });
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
	let s;
	try {
		s = decodeURIComponent(raw);
	} catch {
		return '';
	}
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
	if (await limited(env, 'SYNC_LIMIT', req, 'sync')) return json({ Error: 'slow-down' }, 429);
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
	if (await limited(env, 'LIVE_LIMIT', req, 'live')) return new Response('slow down', { status: 429 });
	// Rooms exist only for sync codes that exist, so nobody can open rooms for made-up codes.
	const current = await env.SYNC.get(code, 'json');
	if (!current) return new Response('not found', { status: 404 });
	if (current?.Key && !same(u.searchParams.get('key') ?? '', current.Key)) return new Response('protected', { status: 403 });
	return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(req);
}

const hub = (env) => env.HUB.get(env.HUB.idFromName('main'));
const DAY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Bratislava', year: 'numeric', month: '2-digit', day: '2-digit' });
const STALE = 150000;

export class Hub {
	constructor(state) {
		this.state = state;
		this.sql = state.storage.sql;
		this.sql.exec('CREATE TABLE IF NOT EXISTS counts (day TEXT, name TEXT, n INTEGER, PRIMARY KEY (day, name))');
		this.sql.exec('CREATE TABLE IF NOT EXISTS hours (hour INTEGER PRIMARY KEY, peak INTEGER)');
		this.sql.exec('CREATE TABLE IF NOT EXISTS config (rev INTEGER PRIMARY KEY, at INTEGER, body TEXT)');
		state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
	}

	bump(name) {
		this.sql.exec('INSERT INTO counts VALUES (?, ?, 1) ON CONFLICT (day, name) DO UPDATE SET n = n + 1', DAY.format(new Date()), name);
	}

	online() {
		const out = [];
		const now = Date.now();
		for (const ws of this.state.getWebSockets()) {
			const a = ws.deserializeAttachment() ?? {};
			const seen = Math.max(a.At ?? 0, this.state.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0);
			if (now - seen < STALE) out.push(a);
			else {
				try {
					ws.close(1001, 'idle');
				} catch {}
			}
		}
		return out;
	}

	peak(n) {
		const day = DAY.format(new Date());
		this.sql.exec('INSERT INTO counts VALUES (?, ?, ?) ON CONFLICT (day, name) DO UPDATE SET n = MAX(n, excluded.n)', day, 'peak', n);
		this.sql.exec('INSERT INTO hours VALUES (?, ?) ON CONFLICT (hour) DO UPDATE SET peak = MAX(peak, excluded.peak)', Math.floor(Date.now() / 3600000), n);
	}

	current() {
		const row = this.sql.exec('SELECT rev, at, body FROM config ORDER BY rev DESC LIMIT 1').toArray()[0];
		return row ? { Rev: row.rev, At: row.at, Values: JSON.parse(row.body) } : { Rev: 0, At: 0, Values: {} };
	}

	async fetch(req) {
		const u = new URL(req.url);
		if (u.pathname === '/count') {
			this.bump(u.searchParams.get('name'));
			return new Response('ok');
		}
		if (u.pathname === '/hub/ws') return this.join(u, req.headers.get('x-country') ?? '');
		if (u.pathname === '/hub/config') return Response.json(this.current());
		if (u.pathname === '/hub/admin/config' && req.method === 'PUT') return this.save(await req.json());
		return Response.json(this.stats());
	}

	join(u, country) {
		const [client, server] = Object.values(new WebSocketPair());
		const p = ['web', 'windows', 'android'].includes(u.searchParams.get('p')) ? u.searchParams.get('p') : 'web';
		const v = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(u.searchParams.get('v') ?? '') ? u.searchParams.get('v') : '?';
		const c = /^[A-Z]{2}$/.test(country) ? country : '??';
		this.state.acceptWebSocket(server);
		server.serializeAttachment({ p, v, c, At: Date.now() });
		server.send(JSON.stringify({ T: 'config', ...this.current() }));
		if (u.searchParams.get('s') === '1') this.bump('visits');
		if (u.searchParams.get('n') === '1') {
			this.bump('devices');
			this.bump(`platform:${p}`);
			this.bump(`country:${c}`);
			const known = this.sql.exec("SELECT COUNT(*) AS n FROM counts WHERE day = ? AND name LIKE 'version:%'", DAY.format(new Date())).one().n;
			this.bump(`version:${known < 60 ? v : '?'}`);
		}
		this.peak(this.online().length);
		this.state.blockConcurrencyWhile(() => this.wake());
		return new Response(null, { status: 101, webSocket: client });
	}

	async wake() {
		if (await this.state.storage.getAlarm() === null) await this.state.storage.setAlarm((Math.floor(Date.now() / 3600000) + 1) * 3600000 + 1000);
	}

	async alarm() {
		const n = this.online().length;
		if (!n) return;
		this.peak(n);
		await this.wake();
	}

	save(body) {
		const now = this.current();
		if (body.Rev !== now.Rev) return Response.json({ Error: 'changed', ...now }, { status: 409 });
		const next = { Rev: now.Rev + 1, At: Date.now(), Values: body.Values };
		this.sql.exec('INSERT INTO config VALUES (?, ?, ?)', next.Rev, next.At, JSON.stringify(next.Values));
		this.sql.exec('DELETE FROM config WHERE rev <= ?', next.Rev - 30);
		const msg = JSON.stringify({ T: 'config', ...next });
		for (const ws of this.state.getWebSockets()) {
			try {
				ws.send(msg);
			} catch {}
		}
		return Response.json(next);
	}

	stats() {
		const live = this.online();
		const tally = (k) => live.reduce((o, a) => ({ ...o, [a[k]]: (o[a[k]] ?? 0) + 1 }), {});
		const since = DAY.format(new Date(Date.now() - 89 * 86400000));
		this.sql.exec('DELETE FROM hours WHERE hour < ?', Math.floor(Date.now() / 3600000) - 24 * 14);
		const days = {};
		for (const r of this.sql.exec('SELECT day, name, n FROM counts WHERE day >= ?', since)) (days[r.day] ??= {})[r.name] = r.n;
		return {
			Now: Date.now(),
			Today: DAY.format(new Date()),
			Online: { Total: live.length, Platforms: tally('p'), Versions: tally('v'), Countries: tally('c') },
			Days: days,
			Hours: this.sql.exec('SELECT hour, peak FROM hours ORDER BY hour').toArray(),
			Totals: Object.fromEntries(this.sql.exec("SELECT name, SUM(n) AS n FROM counts WHERE name IN ('visits', 'devices') OR name LIKE 'file:%' GROUP BY name").toArray().map((r) => [r.name, r.n])),
			Config: this.current(),
			History: this.sql.exec('SELECT rev, at, body FROM config ORDER BY rev DESC LIMIT 15').toArray().map((r) => ({ Rev: r.rev, At: r.at, Values: JSON.parse(r.body) })),
		};
	}

	webSocketMessage() {}

	webSocketClose(ws, code) {
		try {
			ws.close(code === 1005 || code === 1006 ? 1000 : code, 'bye');
		} catch {}
	}
}

const secure = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

function validConfig(values) {
	if (!values || typeof values !== 'object' || Array.isArray(values)) return false;
	const list = Object.entries(values);
	return list.length <= 120 && list.every(([k, v]) => /^[A-Za-z]{2,30}$/.test(k) && (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 300)));
}

async function hubRoute(req, u, env) {
	if (u.pathname.startsWith('/hub/admin/')) {
		if (!env.ADMIN_KEY || !same(req.headers.get('x-admin') ?? '', env.ADMIN_KEY)) return secure({ Error: await limited(env, 'ADMIN_LIMIT', req, 'admin') ? 'slow-down' : 'key' }, 403);
		if (u.pathname === '/hub/admin/stats' && req.method === 'GET') return secure(await (await hub(env).fetch('https://hub/hub/admin/stats')).json());
		if (u.pathname !== '/hub/admin/config' || req.method !== 'PUT') return secure({ Error: 'not-found' }, 404);
		const raw = await req.text();
		let body = null;
		try {
			body = raw.length <= 16384 ? JSON.parse(raw) : null;
		} catch {}
		if (!Number.isInteger(body?.Rev) || !validConfig(body.Values)) return secure({ Error: 'bad-body' }, 400);
		const r = await hub(env).fetch('https://hub/hub/admin/config', { method: 'PUT', body: JSON.stringify({ Rev: body.Rev, Values: body.Values }) });
		return secure(await r.json(), r.status);
	}
	if (await limited(env, 'HUB_LIMIT', req, 'hub')) return new Response('slow down', { status: 429 });
	if (u.pathname === '/hub/config' && req.method === 'GET') {
		const r = await hub(env).fetch('https://hub/hub/config');
		return new Response(r.body, { headers: { ...cors, 'content-type': 'application/json' } });
	}
	if (u.pathname === '/hub/ws') {
		if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('websocket only', { status: 426 });
		const headers = new Headers(req.headers);
		headers.set('x-country', String(req.cf?.country ?? ''));
		return hub(env).fetch(new Request(req, { headers }));
	}
	return new Response('not found', { status: 404 });
}

export default {
	async fetch(req, env, ctx) {
		const u = new URL(req.url);
		if (u.pathname.startsWith('/live/')) return live(req, u, env);
		if (u.pathname.startsWith('/sync/')) return sync(req, u, env);
		if (u.pathname.startsWith('/download/')) return download(req, u.pathname.slice(10), env, ctx);
		if (u.pathname.startsWith('/hub/')) return hubRoute(req, u, env);
		if (u.pathname === '/up/time') return new Response(JSON.stringify({ Now: Date.now() }), { headers: { ...cors, 'content-type': 'application/json' } });
		if (u.pathname.startsWith('/up/')) return up(req, u, ctx);
		return env.ASSETS.fetch(req);
	},
};
