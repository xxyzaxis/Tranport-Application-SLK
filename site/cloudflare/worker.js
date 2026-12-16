import { cors, json, same, limited, random, mac } from './shared.js';
import { cleanNotice, translate } from './notices.js';
import { Account, accountRoute, accountByEmail, identify, normEmail } from './accounts.js';

export { Account };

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

const REPO = 'xxyzaxis/Tranport-Application-SLK';
const ASSET = /^(Spoje-Windows\.exe|Spoje-Android\.apk)$/;
const MAX = 64 * 1024;
const memory = new Map();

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

const KEEP = 63072000;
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
	if (req.method === 'GET') {
		if (current && Date.now() - (current.Kept ?? 0) > 30 * 86400000) await store.put(code, JSON.stringify({ ...current, Kept: Date.now() }), { expirationTtl: KEEP });
		return current ? json(pub(current)) : json({ Error: 'not-found' }, 404);
	}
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
		const saved = { At: body.At, Data: body.Data, Kept: Date.now(), ...(newKey ? { Key: newKey } : {}) };
		await store.put(code, JSON.stringify(saved), { expirationTtl: KEEP });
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
		this.sql.exec('CREATE TABLE IF NOT EXISTS today (day TEXT, salt TEXT)');
		this.sql.exec('CREATE TABLE IF NOT EXISTS seen (hash TEXT PRIMARY KEY)');
		this.sql.exec('CREATE TABLE IF NOT EXISTS admins (uid TEXT PRIMARY KEY, id TEXT, email TEXT, role TEXT, at INTEGER)');
		this.sql.exec('CREATE TABLE IF NOT EXISTS authors (rev INTEGER PRIMARY KEY, uid TEXT, email TEXT)');
		this.sql.exec('CREATE TABLE IF NOT EXISTS log (at INTEGER, type TEXT, uid TEXT, email TEXT, target TEXT, text TEXT)');
		this.sql.exec('CREATE TABLE IF NOT EXISTS notices (id TEXT PRIMARY KEY, at INTEGER, edited INTEGER, start INTEGER, until INTEGER, show INTEGER, uid TEXT, email TEXT, body TEXT)');
		state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
	}

	note(type, by, target = '', text = '') {
		this.sql.exec('INSERT INTO log VALUES (?, ?, ?, ?, ?, ?)', Date.now(), type, by?.Uid ?? '', by?.Email ?? '', target, text);
		this.sql.exec('DELETE FROM log WHERE at < ?', Date.now() - 180 * 86400000);
	}

	async firstToday(who) {
		const day = DAY.format(new Date());
		let row = this.sql.exec('SELECT day, salt FROM today').toArray()[0];
		if (row?.day !== day) {
			row = { day, salt: random(32) };
			this.sql.exec('DELETE FROM seen');
			this.sql.exec('DELETE FROM today');
			this.sql.exec('INSERT INTO today VALUES (?, ?)', row.day, row.salt);
		}
		const hash = await mac(row.salt, who);
		return this.sql.exec('INSERT OR IGNORE INTO seen VALUES (?)', hash).rowsWritten > 0;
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
			if (now - seen < STALE) !a.q && out.push(a);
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

	send(message) {
		const text = JSON.stringify(message);
		for (const ws of this.state.getWebSockets()) {
			try {
				ws.send(text);
			} catch {}
		}
	}

	// Planned messages stay here until they start, so nobody can read them early.
	notices() {
		const now = Date.now();
		return this.sql.exec('SELECT id, start, until, show, body FROM notices WHERE start <= ? AND (until = 0 OR until > ?) ORDER BY start DESC', now, now).toArray().map((r) => {
			const b = JSON.parse(r.body);
			return { Key: `${r.id}.${r.show}`, From: r.start, Until: r.until, Warn: b.Warn, Url: b.Url, Texts: b.Texts };
		});
	}

	allNotices() {
		const now = Date.now();
		this.sql.exec('DELETE FROM notices WHERE until > 0 AND until < ?', now - 90 * 86400000);
		this.sql.exec("UPDATE notices SET uid = '', email = '' WHERE edited < ?", now - 180 * 86400000);
		return this.sql.exec('SELECT id, at, edited, start, until, email, body FROM notices ORDER BY start DESC LIMIT 100').toArray().map((r) => ({ ...JSON.parse(r.body), Id: r.id, At: r.at, Edited: r.edited, From: r.start, Until: r.until, By: r.email }));
	}

	noticeSummary() {
		const live = this.notices();
		const row = this.sql.exec('SELECT COUNT(*) AS n, MAX(edited) AS e, SUM(start > ?) AS planned FROM notices', Date.now()).one();
		return { Rev: `${row.n}.${row.e ?? 0}.${live.map((x) => x.Key)}`, Live: live.length, Planned: row.planned ?? 0, Text: live[0] ? live[0].Texts.en ?? Object.values(live[0].Texts)[0] : '' };
	}

	async changeNotice({ Op, Id, Notice, Again, By }) {
		const now = Date.now();
		const old = Id ? this.sql.exec('SELECT * FROM notices WHERE id = ?', Id).toArray()[0] : null;
		if (Id && !old) return Response.json({ Error: 'gone' }, { status: 404 });
		const label = (body) => Object.values(body.Texts)[0].slice(0, 60);
		if (Op === 'save') {
			const { From, Until, ...body } = Notice;
			const start = From > now ? From : old && old.start <= now ? old.start : now;
			if (Until && Until <= Math.max(now, start)) return Response.json({ Error: 'past' }, { status: 400 });
			if (!old && this.sql.exec('SELECT COUNT(*) AS n FROM notices').one().n >= 100) return Response.json({ Error: 'full' }, { status: 409 });
			this.sql.exec('INSERT OR REPLACE INTO notices VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', old?.id ?? random(9), old?.at ?? now, now, start, Until, (old?.show ?? 1) + (old && Again ? 1 : 0), By?.Uid ?? '', By?.Email ?? '', JSON.stringify(body));
			this.note(old ? 'notice-edit' : 'notice', By, '', label(body));
		} else if (Op === 'end') {
			this.sql.exec('UPDATE notices SET until = ?, edited = ? WHERE id = ? AND start <= ? AND (until = 0 OR until > ?)', now, now, Id, now, now);
			this.note('notice-end', By, '', label(JSON.parse(old.body)));
		} else if (Op === 'delete') {
			this.sql.exec('DELETE FROM notices WHERE id = ?', Id);
			this.note('notice-delete', By, '', label(JSON.parse(old.body)));
		} else return Response.json({ Error: 'bad-body' }, { status: 400 });
		this.send({ T: 'notices', Notices: this.notices() });
		await this.wake();
		return Response.json({ List: this.allNotices() });
	}

	async fetch(req) {
		const u = new URL(req.url);
		if (u.pathname === '/count') {
			this.bump(u.searchParams.get('name'));
			return new Response('ok');
		}
		if (u.pathname === '/hub/ws') return this.join(u, req);
		if (u.pathname === '/admins/forget') {
			this.sql.exec('DELETE FROM admins WHERE uid = ?', u.searchParams.get('uid'));
			this.sql.exec('DELETE FROM authors WHERE uid = ?', u.searchParams.get('uid'));
			this.sql.exec("UPDATE notices SET uid = '', email = '' WHERE uid = ?", u.searchParams.get('uid'));
			this.sql.exec('DELETE FROM log WHERE uid = ? OR target = ?', u.searchParams.get('uid'), u.searchParams.get('uid'));
			return new Response('ok');
		}
		if (u.pathname === '/admins/revoke') {
			const b = await req.json();
			const row = this.sql.exec('SELECT email FROM admins WHERE uid = ?', b.Uid).toArray()[0];
			this.sql.exec('DELETE FROM admins WHERE uid = ?', b.Uid);
			if (row) this.note('revoke', b.By, b.Uid, row.email);
			return new Response('ok');
		}
		if (u.pathname === '/admins/role') return Response.json(this.sql.exec('SELECT role FROM admins WHERE uid = ?', u.searchParams.get('uid')).toArray()[0] ?? {});
		if (u.pathname === '/admins/list') return Response.json(this.sql.exec('SELECT uid, id, email, role, at FROM admins ORDER BY at').toArray());
		if (u.pathname === '/admins/grant') {
			const b = await req.json();
			this.sql.exec('INSERT INTO admins VALUES (?, ?, ?, ?, ?) ON CONFLICT (uid) DO UPDATE SET role = excluded.role', b.Uid, b.Id, b.Email, b.Role, Date.now());
			this.note('grant', b.By, b.Uid, b.Email);
			return new Response('ok');
		}
		if (u.pathname === '/hub/config') return Response.json({ ...this.current(), Notices: this.notices() });
		if (u.pathname === '/notices') return req.method === 'PUT' ? this.changeNotice(await req.json()) : Response.json({ List: this.allNotices() });
		if (u.pathname === '/hub/admin/config' && req.method === 'PUT') return this.save(await req.json());
		return Response.json(this.stats());
	}

	async join(u, req) {
		const country = req.headers.get('x-country') ?? '';
		const [client, server] = Object.values(new WebSocketPair());
		const p = ['web', 'windows', 'android'].includes(u.searchParams.get('p')) ? u.searchParams.get('p') : 'web';
		const v = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(u.searchParams.get('v') ?? '') ? u.searchParams.get('v') : '?';
		const c = /^[A-Z]{2}$/.test(country) ? country : '??';
		this.state.acceptWebSocket(server);
		const quiet = u.searchParams.get('o') === '1' || u.searchParams.has('n');
		server.serializeAttachment(quiet ? { q: 1, At: Date.now() } : { p, v, c, At: Date.now() });
		server.send(JSON.stringify({ T: 'config', ...this.current(), Notices: this.notices() }));
		if (quiet) return new Response(null, { status: 101, webSocket: client });
		if (u.searchParams.get('s') === '1') this.bump('visits');
		if (await this.firstToday(`${p}|${req.headers.get('cf-connecting-ip') ?? ''}|${req.headers.get('user-agent') ?? ''}`)) {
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
		const now = Date.now();
		const times = this.sql.exec('SELECT start, until FROM notices WHERE start > ? OR until > ?', now, now).toArray().flatMap((r) => [r.start, r.until]).filter((x) => x > now);
		if (this.online().length) times.push((Math.floor(now / 3600000) + 1) * 3600000 + 1000);
		if (!times.length) return;
		const next = Math.min(...times);
		const set = await this.state.storage.getAlarm();
		if (set === null || set > next) await this.state.storage.setAlarm(next);
	}

	async alarm() {
		const n = this.online().length;
		if (n) this.peak(n);
		if (this.sql.exec('SELECT COUNT(*) AS n FROM notices').one().n) this.send({ T: 'notices', Notices: this.notices() });
		await this.wake();
	}

	save(body) {
		const now = this.current();
		if (body.Rev !== now.Rev) return Response.json({ Error: 'changed', ...now }, { status: 409 });
		const next = { Rev: now.Rev + 1, At: Date.now(), Values: body.Values };
		this.sql.exec('INSERT INTO config VALUES (?, ?, ?)', next.Rev, next.At, JSON.stringify(next.Values));
		if (body.By) this.sql.exec('INSERT OR REPLACE INTO authors VALUES (?, ?, ?)', next.Rev, body.By.Uid, body.By.Email);
		const keys = new Set([...Object.keys(now.Values), ...Object.keys(next.Values)]);
		this.note('config', body.By, '', [...keys].filter((k) => now.Values[k] !== next.Values[k]).join(','));
		this.sql.exec('DELETE FROM authors WHERE rev <= ?', next.Rev - 30);
		this.sql.exec('DELETE FROM config WHERE rev <= ?', next.Rev - 30);
		this.send({ T: 'config', ...next });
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
			Notices: this.noticeSummary(),
			Log: this.sql.exec('SELECT at, type, email, text FROM log ORDER BY at DESC LIMIT 40').toArray(),
			History: this.sql.exec('SELECT c.rev, c.at, c.body, a.email FROM config c LEFT JOIN authors a ON a.rev = c.rev ORDER BY c.rev DESC LIMIT 30').toArray().map((r) => ({ Rev: r.rev, At: r.at, By: r.email ?? '', Values: JSON.parse(r.body) })),
		};
	}

	webSocketMessage() {}

	webSocketClose(ws, code) {
		try {
			ws.close(code === 1005 || code === 1006 ? 1000 : code, 'bye');
		} catch {}
	}
}

const secure = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

function validConfig(values) {
	if (!values || typeof values !== 'object' || Array.isArray(values)) return false;
	const list = Object.entries(values);
	return list.length <= 120 && list.every(([k, v]) => /^[A-Za-z]{2,30}$/.test(k) && (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 300)));
}

const ask = async (env, path, body) => (await hub(env).fetch(`https://hub/${path}`, body ? { method: 'PUT', body: JSON.stringify(body) } : undefined)).json().catch(() => null);

async function adminRole(req, env) {
	const key = req.headers.get('x-admin');
	if (key) return env.ADMIN_KEY && same(key, env.ADMIN_KEY) ? { Role: 'owner', Key: true } : { Error: 'key' };
	const a = await identify(req, env);
	if (!a) return { Error: 'signed-out' };
	const role = (await ask(env, `admins/role?uid=${a.Uid}`))?.role;
	if (!role) return { Error: 'not-admin' };
	return a.Totp ? { Role: role, Uid: a.Uid, Email: a.Email } : { Error: '2fa' };
}

async function admin(req, op, env) {
	if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
	const me = await adminRole(req, env);
	if (me.Error) return secure({ Error: await limited(env, 'ADMIN_LIMIT', req, 'admin') ? 'slow-down' : me.Error }, 403);
	if (op === 'stats' && req.method === 'GET') {
		const out = await ask(env, 'hub/admin/stats');
		if (me.Role !== 'owner') out.Log = out.Log.filter((x) => x.type === 'config' || x.type.startsWith('notice'));
		return secure({ ...out, Me: { Role: me.Role, Email: me.Email ?? '' } });
	}
	if (op === 'admins' && req.method === 'GET') {
		if (me.Role !== 'owner') return secure({ Error: 'owner-only' }, 403);
		const list = await ask(env, 'admins/list');
		return secure(await Promise.all(list.map(async (x) => {
			const a = await env.ACCOUNTS.getByName(x.id).peek();
			return { Uid: x.uid, Email: x.email, Role: x.role, At: x.at, Verified: !!a?.Verified, Totp: !!a?.Totp, Ready: !!a?.Ready };
		})));
	}
	if (op === 'notices' && req.method === 'GET') return secure(await ask(env, 'notices'));
	if (req.method !== 'PUT') return secure({ Error: 'not-found' }, 404);
	const raw = await req.text();
	let b = null;
	try {
		b = raw.length <= 16384 ? JSON.parse(raw) : null;
	} catch {}
	if (!b || typeof b !== 'object') return secure({ Error: 'bad-body' }, 400);
	if (op === 'config') {
		if (!Number.isInteger(b.Rev) || !validConfig(b.Values)) return secure({ Error: 'bad-body' }, 400);
		const r = await hub(env).fetch('https://hub/hub/admin/config', { method: 'PUT', body: JSON.stringify({ Rev: b.Rev, Values: b.Values, By: me.Uid ? { Uid: me.Uid, Email: me.Email } : null }) });
		return secure(await r.json(), r.status);
	}
	if (op === 'translate') {
		if (await limited(env, 'ADMIN_LIMIT', req, 'translate')) return secure({ Error: 'slow-down' }, 429);
		const out = await translate(env, b);
		return secure(out, out.Error ? (out.Error === 'bad-body' ? 400 : 503) : 200);
	}
	if (op === 'notices') {
		const Notice = b.Op === 'save' ? cleanNotice(b.Notice) : null;
		if (!['save', 'end', 'delete'].includes(b.Op) || (b.Op === 'save' && !Notice) || (b.Op === 'save' ? b.Id !== undefined && typeof b.Id !== 'string' : typeof b.Id !== 'string' || !b.Id)) return secure({ Error: 'bad-body' }, 400);
		const r = await hub(env).fetch('https://hub/notices', { method: 'PUT', body: JSON.stringify({ Op: b.Op, Id: b.Id, Notice, Again: b.Again === true, By: me.Uid ? { Uid: me.Uid, Email: me.Email } : null }) });
		return secure(await r.json(), r.status);
	}
	if (me.Role !== 'owner') return secure({ Error: 'owner-only' }, 403);
	if (op === 'revoke') {
		if (b.Uid === me.Uid) return secure({ Error: 'self' }, 400);
		await hub(env).fetch('https://hub/admins/revoke', { method: 'PUT', body: JSON.stringify({ Uid: String(b.Uid), By: me.Uid ? { Uid: me.Uid, Email: me.Email } : null }) });
		return secure({ Ok: true });
	}
	const email = normEmail(b.Email);
	if (!email || !env.AUTH_SECRET) return secure({ Error: 'bad-email' }, 400);
	const stub = await accountByEmail(env, email);
	if (op === 'owner') {
		if (!me.Key) return secure({ Error: 'key-only' }, 403);
		const made = await stub.invite(email, 'sk');
		const a = await stub.peek();
		await hub(env).fetch('https://hub/admins/grant', { method: 'PUT', body: JSON.stringify({ ...a, Role: 'owner' }) });
		return secure({ Link: made.Link ?? '', Sent: !!made.Sent });
	}
	if (op === 'grant') {
		const a = await stub.peek();
		if (!a?.Ready) return secure({ Error: 'no-account' }, 404);
		if (!a.Verified && !b.Sure) return secure({ Error: 'unverified', At: a.At }, 409);
		if ((await ask(env, `admins/role?uid=${a.Uid}`))?.role) return secure({ Error: 'already' }, 409);
		await hub(env).fetch('https://hub/admins/grant', { method: 'PUT', body: JSON.stringify({ ...a, Role: 'admin', By: me.Uid ? { Uid: me.Uid, Email: me.Email } : null }) });
		return secure({ Ok: true, Sent: await stub.notifyAdmin() });
	}
	return secure({ Error: 'not-found' }, 404);
}

async function hubRoute(req, u, env) {
	if (u.pathname.startsWith('/hub/admin/')) return admin(req, u.pathname.slice(11), env);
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
		if (u.pathname.startsWith('/account/')) return accountRoute(req, u, env, async (uid) => (await ask(env, `admins/role?uid=${uid}`))?.role ?? '');
		if (u.pathname.startsWith('/sync/')) return sync(req, u, env);
		if (u.pathname.startsWith('/download/')) return download(req, u.pathname.slice(10), env, ctx);
		if (u.pathname.startsWith('/hub/')) return hubRoute(req, u, env);
		if (u.pathname === '/up/time') return new Response(JSON.stringify({ Now: Date.now() }), { headers: { ...cors, 'content-type': 'application/json' } });
		if (u.pathname.startsWith('/up/')) return up(req, u, ctx);
		return env.ASSETS.fetch(req);
	},
};
