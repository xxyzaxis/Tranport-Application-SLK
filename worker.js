import { cors, json, same, limited, random, mac } from './shared.js';
import { cleanNotice, translate } from './notices.js';
import { Room } from './rooms.js';
import { Live } from './live.js';
import { TRAFFIC, fetchKey, pick } from './feeds.js';
import { cleanMark } from './marks.js';
import { cleanAsk, understand } from './ask.js';
import { takeSound, transcribe } from './hear.js';
import { Account, accountRoute, accountByEmail, identify, normEmail } from './accounts.js';

export { Account, Live, Room };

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

const liveObject = (env) => env.LIVE.get(env.LIVE.idFromName('main'), { locationHint: 'eeur' });

async function up(req, u, env, ctx) {
	if (u.pathname === '/up/ws') {
		if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('websocket only', { status: 426 });
		if (await limited(env, 'HUB_LIMIT', req, 'feed')) return new Response('slow down', { status: 429 });
		return liveObject(env).fetch(req);
	}
	if (req.method === 'GET' && /^\/up\/icon\/[a-f0-9]{18}$/.test(u.pathname)) {
		const r = await hub(env).fetch(`https://hub/icon/${u.pathname.slice(9)}`);
		return new Response(r.body, { status: r.status, headers: r.headers });
	}
	const what = req.method === 'GET' ? pick(u) : null;
	if (!what) return new Response('not allowed', { status: 404 });
	const now = Date.now();
	const answer = (x, state) => new Response(x.Body, { status: 200, headers: { 'content-type': x.Type, 'cache-control': 'public, max-age=0, must-revalidate', 'access-control-allow-origin': '*', 'x-cache': state, age: String(Math.max(0, Math.floor((now - x.At) / 1000))) } });
	const hit = memory.get(what.Key);
	if (hit && now - hit.At < what.Ttl * 1000) return answer(hit, 'hit');
	const cache = caches.default;
	const cacheKey = new Request(`https://cache.spoje${what.Key}`);
	const cached = await cache.match(cacheKey);
	if (cached) {
		const x = { At: Number(cached.headers.get('x-at')) || now, Body: await cached.arrayBuffer(), Type: cached.headers.get('content-type') ?? 'application/octet-stream' };
		memory.set(what.Key, x);
		return answer(x, 'hit');
	}
	let got = null;
	try {
		got = what.Key === TRAFFIC ? await liveObject(env).fetch('https://live/traffic').then(async (r) => (r.ok ? { Ok: true, Status: 200, Type: 'application/json', Body: await r.arrayBuffer() } : null)) : await fetchKey(what.Key, req.headers.get('accept') ?? '*/*');
	} catch {}
	if (!got) return new Response('upstream unreachable', { status: 502, headers: { 'cache-control': 'no-store' } });
	if (!got.Ok) return new Response(got.Body, { status: got.Status, headers: { 'content-type': got.Type, 'cache-control': 'no-store', 'x-cache': 'miss', age: '0' } });
	const x = { At: now, Body: got.Body, Type: got.Type };
	memory.set(what.Key, x);
	if (memory.size > 500) memory.delete(memory.keys().next().value);
	ctx.waitUntil(cache.put(cacheKey, new Response(got.Body, { headers: { 'content-type': got.Type, 'cache-control': `public, max-age=${what.Ttl}`, 'x-at': String(now) } })));
	return answer(x, 'miss');
}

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

async function sync(req, u, env) {
	if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
	if (await limited(env, 'SYNC_LIMIT', req, 'sync')) return json({ Error: 'slow-down' }, 429);
	const code = normCode(u.pathname.slice(6));
	if (!code) return json({ Error: 'bad-code' }, 400);
	if (!['GET', 'PUT', 'DELETE'].includes(req.method)) return json({ Error: 'method' }, 405);
	let body;
	if (req.method === 'PUT') {
		body = await req.text();
		if (body.length > MAX) return json({ Error: 'too-large' }, 413);
		let b = null;
		try {
			b = JSON.parse(body);
		} catch {}
		if (!Number.isFinite(b?.At) || !b.Data || typeof b.Data !== 'object') return json({ Error: 'bad-body' }, 400);
		if (b.Create && !await allowed(env, 'SyncOpen')) return json({ Error: 'closed' }, 403);
	}
	const headers = { 'x-code': code, 'x-key': req.headers.get('x-key') ?? '', 'x-claim': req.headers.get('x-claim') ?? '' };
	return room(env, code).fetch('https://room/', { method: req.method, headers, body });
}

const room = (env, code) => env.ROOMS.get(env.ROOMS.idFromName(code));

// Switches in the admin panel that the server itself has to respect. Without an answer nothing is blocked.
async function allowed(env, name) {
	return (await ask(env, 'hub/config').catch(() => null))?.Values?.[name] !== false;
}

async function live(req, u, env) {
	const code = normCode(u.pathname.slice(6));
	if (!code) return new Response('bad code', { status: 400 });
	if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('websocket only', { status: 426 });
	if (await limited(env, 'LIVE_LIMIT', req, 'live')) return new Response('slow down', { status: 429 });
	// The room refuses codes that do not exist, so nobody can meet under made-up codes.
	const headers = new Headers(req.headers);
	headers.set('x-code', code);
	headers.set('x-key', u.searchParams.get('key') ?? '');
	return room(env, code).fetch(new Request(req, { headers }));
}

const hub = (env) => env.HUB.get(env.HUB.idFromName('main'));
const DAY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Bratislava', year: 'numeric', month: '2-digit', day: '2-digit' });
const STALE = 150000;

export class Hub {
	constructor(state, env) {
		this.state = state;
		this.env = env;
		this.sql = state.storage.sql;
		this.sql.exec('CREATE TABLE IF NOT EXISTS counts (day TEXT, name TEXT, n INTEGER, PRIMARY KEY (day, name))');
		this.sql.exec('CREATE TABLE IF NOT EXISTS hours (hour INTEGER PRIMARY KEY, peak INTEGER)');
		this.sql.exec('CREATE TABLE IF NOT EXISTS config (rev INTEGER PRIMARY KEY, at INTEGER, body TEXT)');
		this.sql.exec('CREATE TABLE IF NOT EXISTS today (day TEXT, salt TEXT)');
		this.sql.exec('CREATE TABLE IF NOT EXISTS seen (hash TEXT PRIMARY KEY)');
		this.sql.exec('CREATE TABLE IF NOT EXISTS admins (uid TEXT PRIMARY KEY, id TEXT, email TEXT, role TEXT, at INTEGER)');
		this.sql.exec('CREATE TABLE IF NOT EXISTS authors (rev INTEGER PRIMARY KEY, uid TEXT, email TEXT)');
		this.sql.exec('CREATE TABLE IF NOT EXISTS log (at INTEGER, type TEXT, uid TEXT, email TEXT, target TEXT, text TEXT)');
		this.sql.exec('CREATE TABLE IF NOT EXISTS icons (id TEXT PRIMARY KEY, at INTEGER, uid TEXT, email TEXT, png BLOB)');
		this.sql.exec('CREATE TABLE IF NOT EXISTS marks (id TEXT PRIMARY KEY, kind TEXT, target TEXT, at INTEGER, edited INTEGER, uid TEXT, email TEXT, body TEXT)');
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

	// What administrators placed on the map. Ended events are kept 30 days, then dropped.
	marks(withAuthor = false) {
		this.sql.exec("DELETE FROM marks WHERE kind = 'road' AND json_extract(body, '$.To') > 0 AND json_extract(body, '$.To') < ?", Date.now() - 30 * 86400000);
		return this.sql.exec('SELECT id, at, edited, email, body FROM marks ORDER BY edited DESC').toArray().map((r) => ({ ...JSON.parse(r.body), Id: r.id, At: r.at, Edited: r.edited, ...(withAuthor ? { By: r.email } : {}) }));
	}

	async tellLive() {
		await this.env?.LIVE?.get(this.env.LIVE.idFromName('main'), { locationHint: 'eeur' }).fetch('https://live/marks').catch(() => {});
	}

	async changeMark({ Op, Id, Mark, By }) {
		const now = Date.now();
		if (Op === 'delete') {
			const old = this.sql.exec('SELECT kind, target FROM marks WHERE id = ?', Id).toArray()[0];
			if (!old) return Response.json({ Error: 'gone' }, { status: 404 });
			this.sql.exec('DELETE FROM marks WHERE id = ?', Id);
			this.note('mark-delete', By, '', `${old.kind} ${old.target}`);
		} else if (Op === 'save') {
			const target = Mark.Kind === 'stop' ? Mark.Stop : Mark.Kind === 'police' ? Mark.Target : Mark.Kind === 'appicon' ? Mark.Name : '';
			const old = Id ? this.sql.exec('SELECT id, at FROM marks WHERE id = ?', Id).toArray()[0] : target ? this.sql.exec('SELECT id, at FROM marks WHERE kind = ? AND target = ?', Mark.Kind, target).toArray()[0] : null;
			if (Id && !old) return Response.json({ Error: 'gone' }, { status: 404 });
			if (!old && this.sql.exec('SELECT COUNT(*) AS n FROM marks').one().n >= 1000) return Response.json({ Error: 'full' }, { status: 409 });
			this.sql.exec('INSERT OR REPLACE INTO marks VALUES (?, ?, ?, ?, ?, ?, ?, ?)', old?.id ?? random(9), Mark.Kind, target, old?.at ?? now, now, By?.Uid ?? '', By?.Email ?? '', JSON.stringify(Mark));
			this.note(old ? 'mark-edit' : 'mark', By, '', `${Mark.Kind} ${target || Mark.Title}`.slice(0, 80));
		} else return Response.json({ Error: 'bad-body' }, { status: 400 });
		await this.tellLive();
		return Response.json({ List: this.marks(true) });
	}

	async fetch(req) {
		const u = new URL(req.url);
		if (u.pathname === '/marks') return Response.json(this.marks());
		if (u.pathname.startsWith('/icon/')) {
			const row = this.sql.exec('SELECT png FROM icons WHERE id = ?', u.pathname.slice(6)).toArray()[0];
			return row ? new Response(row.png, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=31536000, immutable' } }) : new Response('not found', { status: 404 });
		}
		if (u.pathname === '/admin/icons') {
			if (req.method !== 'PUT') return Response.json({ List: this.sql.exec('SELECT id, at, email FROM icons ORDER BY at DESC').toArray().map((r) => ({ Id: r.id, At: r.at, By: r.email })) });
			const b = await req.json();
			if (b.Op === 'delete') {
				this.sql.exec('DELETE FROM icons WHERE id = ?', b.Id);
				// Events go back to their road sign and the app to its own picture.
				this.sql.exec("DELETE FROM marks WHERE kind = 'appicon' AND json_extract(body, '$.Icon') = ?", b.Id);
				this.sql.exec("UPDATE marks SET body = json_set(body, '$.Icon', ''), edited = ? WHERE json_extract(body, '$.Icon') = ?", Date.now(), b.Id);
				this.note('icon-delete', b.By, '', b.Id);
				await this.tellLive();
			} else {
				if (this.sql.exec('SELECT COUNT(*) AS n FROM icons').one().n >= 100) return Response.json({ Error: 'full' }, { status: 409 });
				const id = random(9);
				this.sql.exec('INSERT INTO icons VALUES (?, ?, ?, ?, ?)', id, Date.now(), b.By?.Uid ?? '', b.By?.Email ?? '', Uint8Array.from(atob(b.Png), (c) => c.charCodeAt(0)));
				this.note('icon', b.By, '', id);
			}
			return Response.json({ List: this.sql.exec('SELECT id, at, email FROM icons ORDER BY at DESC').toArray().map((r) => ({ Id: r.id, At: r.at, By: r.email })) });
		}
		if (u.pathname === '/admin/marks') return req.method === 'PUT' ? this.changeMark(await req.json()) : Response.json({ List: this.marks(true) });
		if (u.pathname === '/count') {
			this.bump(u.searchParams.get('name'));
			return new Response('ok');
		}
		if (u.pathname === '/hub/ws') return this.join(u, req);
		if (u.pathname === '/admins/forget') {
			this.sql.exec('DELETE FROM admins WHERE uid = ?', u.searchParams.get('uid'));
			this.sql.exec('DELETE FROM authors WHERE uid = ?', u.searchParams.get('uid'));
			for (const table of ['notices', 'icons', 'marks']) this.sql.exec(`UPDATE ${table} SET uid = '', email = '' WHERE uid = ?`, u.searchParams.get('uid'));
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
	if (op === 'marks' && req.method === 'GET') return secure(await ask(env, 'admin/marks'));
	if (op === 'icons' && req.method === 'GET') return secure(await ask(env, 'admin/icons'));
	if (req.method !== 'PUT') return secure({ Error: 'not-found' }, 404);
	const raw = await req.text();
	let b = null;
	try {
		b = raw.length <= (op === 'icons' ? 200000 : 16384) ? JSON.parse(raw) : null;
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
	// What the panel shows right after a change must not be the answer from before it.
	const forgetTraffic = () => {
		memory.delete(TRAFFIC);
		return caches.default.delete(new Request(`https://cache.spoje${TRAFFIC}`)).catch(() => {});
	};
	if (op === 'icons') {
		const By = me.Uid ? { Uid: me.Uid, Email: me.Email } : null;
		if (b.Op === 'delete') {
			if (typeof b.Id !== 'string' || !/^[a-f0-9]{18}$/.test(b.Id)) return secure({ Error: 'bad-body' }, 400);
			const r = await hub(env).fetch('https://hub/admin/icons', { method: 'PUT', body: JSON.stringify({ Op: 'delete', Id: b.Id, By }) });
			await forgetTraffic();
			return secure(await r.json());
		}
		let png = null;
		try {
			png = typeof b.Png === 'string' && b.Png.length < 180000 ? Uint8Array.from(atob(b.Png), (c) => c.charCodeAt(0)) : null;
		} catch {}
		if (!png || png.length < 60 || png[0] !== 0x89 || png[1] !== 0x50 || png[2] !== 0x4e || png[3] !== 0x47) return secure({ Error: 'bad-image' }, 400);
		const r = await hub(env).fetch('https://hub/admin/icons', { method: 'PUT', body: JSON.stringify({ Op: 'add', Png: b.Png, By }) });
		return secure(await r.json(), r.status);
	}
	if (op === 'marks') {
		const Mark = b.Op === 'save' ? cleanMark(b.Mark) : null;
		if (!['save', 'delete'].includes(b.Op) || (b.Op === 'save' && !Mark) || (b.Op === 'delete' && (typeof b.Id !== 'string' || !b.Id)) || (b.Id !== undefined && typeof b.Id !== 'string')) return secure({ Error: 'bad-body' }, 400);
		const r = await hub(env).fetch('https://hub/admin/marks', { method: 'PUT', body: JSON.stringify({ Op: b.Op, Id: b.Id, Mark, By: me.Uid ? { Uid: me.Uid, Email: me.Email } : null }) });
		await forgetTraffic();
		return secure(await r.json(), r.status);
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
		// An account somebody made with this address before its owner did.
		if (made.Error === 'exists' && !a.Verified && !b.Sure) return secure({ Error: 'unverified', At: a.At }, 409);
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

async function askRoute(req, env, ctx) {
	if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
	if (req.method !== 'POST') return json({ Error: 'method' }, 405);
	if (await limited(env, 'ASK_LIMIT', req, 'ask')) return json({ Error: 'slow-down' }, 429);
	const text = await req.text();
	let b = null;
	try {
		b = text.length <= 4096 ? cleanAsk(JSON.parse(text)) : null;
	} catch {}
	if (!b) return json({ Error: 'bad-body' }, 400);
	if (!await allowed(env, 'SmartSearch')) return json({ Error: 'closed' }, 403);
	const out = await understand(env, ctx, b).catch(() => null);
	return out ? json(out) : json({ Error: 'unavailable' }, 503);
}

// Speech to text for people who say where they are and where they want to go.
async function hearRoute(req, u, env) {
	if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
	if (req.method !== 'POST') return json({ Error: 'method' }, 405);
	if (await limited(env, 'HEAR_LIMIT', req, 'hear')) return json({ Error: 'slow-down' }, 429);
	if (!await allowed(env, 'SmartSearch')) return json({ Error: 'closed' }, 403);
	const sound = await takeSound(req).catch(() => ({ Error: 'bad-body' }));
	if (sound.Error) return json({ Error: sound.Error }, sound.Error === 'too-large' ? 413 : 400);
	const out = await transcribe(env, sound.Bytes, u.searchParams.get('city') ?? '', u.searchParams.get('names') ?? '').catch(() => null);
	return out ? json(out) : json({ Error: 'unavailable' }, 503);
}

export default {
	async fetch(req, env, ctx) {
		const u = new URL(req.url);
		if (u.pathname.startsWith('/live/')) return live(req, u, env);
		if (u.pathname.startsWith('/account/')) return accountRoute(req, u, env, async (uid) => (await ask(env, `admins/role?uid=${uid}`))?.role ?? '', () => allowed(env, 'SignupOpen'));
		if (u.pathname.startsWith('/sync/')) return sync(req, u, env);
		if (u.pathname === '/ask') return askRoute(req, env, ctx);
		if (u.pathname === '/hear') return hearRoute(req, u, env);
		if (u.pathname.startsWith('/download/')) return download(req, u.pathname.slice(10), env, ctx);
		if (u.pathname.startsWith('/hub/')) return hubRoute(req, u, env);
		if (u.pathname === '/up/time') return new Response(JSON.stringify({ Now: Date.now() }), { headers: { ...cors, 'content-type': 'application/json' } });
		if (u.pathname.startsWith('/up/')) return up(req, u, env, ctx);
		return env.ASSETS.fetch(req);
	},
};
