import { DurableObject } from 'cloudflare:workers';
import { cors, json, same, limited, random, mac, hex } from './shared.js';
import { compose } from './mails.js';
import { accept, greet, count, relay, spread } from './rooms.js';

const SITE = 'https://slovaktransit.xyz';
const DAY = 86400000;
const SESSION = 180 * DAY;
const PAIR = 180000;
const INACTIVE = 730 * DAY;
const MAX_DATA = 64 * 1024;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const WORDS = 'abcdefghjkmnpqrstuvwxyz23456789';

export function normEmail(v) {
	const s = String(v ?? '').trim().toLowerCase();
	return s.length <= 120 && /^[^\s@<>"',;:\\()[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,24}$/.test(s) ? s : '';
}

function recoveryCode() {
	return [...crypto.getRandomValues(new Uint8Array(20))].map((x) => WORDS[x % WORDS.length]).join('').match(/.{5}/g).join('-');
}

const cleanRecovery = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const isPass = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

async function totp(secret, step) {
	let bits = '';
	for (const c of secret) bits += B32.indexOf(c).toString(2).padStart(5, '0');
	const raw = new Uint8Array(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
	const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
	const msg = new DataView(new ArrayBuffer(8));
	msg.setUint32(0, Math.floor(step / 2 ** 32));
	msg.setUint32(4, step >>> 0);
	const h = new DataView(await crypto.subtle.sign('HMAC', key, msg.buffer));
	return String((h.getUint32(h.getUint8(19) & 15) & 0x7fffffff) % 1000000).padStart(6, '0');
}

export class Account extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env);
		this.store = ctx.storage;
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
	}

	proof(salt, value) {
		return mac(this.env.AUTH_SECRET, `${salt}:${value}`);
	}

	async box(text, open) {
		const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`totp:${this.env.AUTH_SECRET}`));
		const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
		const bytes = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
		if (open) return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(text.slice(0, 24)) }, key, bytes(text.slice(24))));
		const iv = crypto.getRandomValues(new Uint8Array(12));
		return hex(iv) + hex(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)));
	}

	async mail(a, kind, link, x = '') {
		try {
			await this.env.EMAIL.send(compose(kind, a.Email, a.Lang, link, x, a.Look));
			return true;
		} catch (e) {
			console.log('mail', kind, e?.code ?? e?.name ?? 'failed');
			return false;
		}
	}

	async ticket(kind, ms) {
		const secret = random(24);
		await this.store.put(`ticket:${kind}`, { Hash: await this.proof(kind, secret), Until: Date.now() + ms });
		return `${this.ctx.id.name}.${secret}`;
	}

	async redeem(kind, secret) {
		const x = await this.store.get(`ticket:${kind}`);
		return !!x && x.Until > Date.now() && same(await this.proof(kind, String(secret)), x.Hash);
	}

	// Wrong tries are counted for the place they come from, so nobody can lock the owner out from elsewhere.
	// Wrong codes after the right password count for everyone: only somebody who knows the password gets there.
	async fail(from) {
		const now = Date.now();
		const all = Object.entries((await this.store.get('locks')) ?? {}).filter(([k, x]) => k !== from && now - x.At < 3600000).slice(-199);
		const old = ((await this.store.get('locks')) ?? {})[from];
		const N = (old && now - old.At < 3600000 ? old.N : 0) + 1;
		await this.store.put('locks', Object.fromEntries([...all, [from, { N, At: now, Until: N >= 5 ? now + Math.min(900000, 30000 * 2 ** (N - 5)) : 0 }]]));
	}

	async locked(from) {
		return (((await this.store.get('locks')) ?? {})[from]?.Until ?? 0) > Date.now();
	}

	async unlock(from) {
		const all = (await this.store.get('locks')) ?? {};
		delete all[from];
		delete all.code;
		await this.store.put('locks', all);
	}

	async secondFactor(a, code) {
		if (!a.Totp) return true;
		const given = String(code ?? '').replace(/\D/g, '');
		if (given.length !== 6) return false;
		const secret = await this.box(a.Totp, true);
		const now = Math.floor(Date.now() / 30000);
		for (const step of [now, now - 1, now + 1]) {
			if (step > (a.Step ?? 0) && same(await totp(secret, step), given)) {
				a.Step = step;
				await this.store.put('account', a);
				return true;
			}
		}
		return false;
	}

	async check(a, pass, code, from) {
		if (await this.locked(from)) return 'slow-down';
		if (!a.Pass || !isPass(pass) || !same(await this.proof(a.Salt, pass), a.Pass)) {
			await this.fail(from);
			return 'bad-login';
		}
		if (a.Totp && !code) return 'code';
		if (await this.locked('code')) return 'slow-down';
		if (!await this.secondFactor(a, code)) {
			await this.fail('code');
			return 'bad-code';
		}
		await this.unlock(from);
		return '';
	}

	async session(device) {
		const secret = random(32);
		const list = ((await this.store.get('sessions')) ?? []).filter((s) => s.Seen > Date.now() - SESSION).slice(-19);
		const now = Date.now();
		list.push({ Id: random(6), Hash: await this.proof('session', secret), Device: String(device ?? '').replace(/[^\p{L}\p{N} ().,-]/gu, '').slice(0, 40) || '?', At: now, Seen: now });
		await this.store.put('sessions', list);
		return `${this.ctx.id.name}.${secret}`;
	}

	async who(secret) {
		const list = (await this.store.get('sessions')) ?? [];
		const hash = await this.proof('session', String(secret ?? ''));
		const s = list.find((x) => same(x.Hash, hash));
		if (!s || s.Seen < Date.now() - SESSION) return null;
		if (Date.now() - s.Seen > DAY) {
			s.Seen = Date.now();
			await this.store.put('sessions', list);
		}
		return s;
	}

	async setPass(a, pass) {
		a.Salt = random(16);
		a.Pass = await this.proof(a.Salt, pass);
	}

	async newRecovery(a) {
		const code = recoveryCode();
		a.Recovery = await this.proof('recovery', cleanRecovery(code));
		return code;
	}

	kick(keep) {
		for (const ws of this.ctx.getWebSockets()) {
			if (ws.deserializeAttachment()?.S === keep) continue;
			try {
				ws.close(4001, 'signed out');
			} catch {}
		}
	}

	async endOthers(keep) {
		await this.store.put('sessions', ((await this.store.get('sessions')) ?? []).filter((s) => s.Id === keep));
		this.kick(keep);
	}

	async wake() {
		if (await this.store.getAlarm() === null) await this.store.setAlarm(Date.now() + 30 * DAY);
	}

	async alarm() {
		if (await this.store.get('pair')) return this.store.deleteAll();
		const a = await this.store.get('account');
		if (!a) return;
		const seen = Math.max(a.At, ...((await this.store.get('sessions')) ?? []).map((s) => s.Seen), (await this.store.get('data'))?.At ?? 0);
		if (seen < Date.now() - INACTIVE) return this.erase(a);
		await this.wake();
	}

	async erase(a) {
		await this.env.HUB.get(this.env.HUB.idFromName('main')).fetch(`https://hub/admins/forget?uid=${a.Uid}`);
		this.kick('');
		await this.store.deleteAlarm();
		await this.store.deleteAll();
	}

	info(a, s, list) {
		return { Email: a.Email, Uid: a.Uid, At: a.At, Verified: !!a.Verified, Totp: !!a.Totp, Device: s?.Id, Sessions: list.map(({ Id, Device, At, Seen }) => ({ Id, Device, At, Seen })) };
	}

	async peek() {
		const a = await this.store.get('account');
		return a ? { Id: this.ctx.id.name, Email: a.Email, Uid: a.Uid, At: a.At, Verified: !!a.Verified, Totp: !!a.Totp, Ready: !!a.Pass } : null;
	}

	async identify(secret) {
		const a = await this.store.get('account');
		return a && await this.who(secret) ? this.peek() : null;
	}

	async notifyAdmin() {
		const a = await this.store.get('account');
		return a ? this.mail(a, 'admin', `${SITE}/admin/`) : false;
	}

	// Signing in another device. A signed-in device asks for a short code, which lives in an object of
	// its own for a few minutes; whoever enters it first is signed in and the code stops working.
	async pairOpen(owner, session) {
		if (((await this.store.get('pair'))?.Until ?? 0) > Date.now()) return 0;
		const Until = Date.now() + PAIR;
		await this.store.put('pair', { Owner: owner, Session: session, Until });
		await this.store.setAlarm(Until + 60000);
		return Until;
	}

	async pairUse(device) {
		const p = await this.store.get('pair');
		if (!p || p.Used || p.Until < Date.now()) return null;
		p.Used = device;
		await this.store.put('pair', p);
		return { Owner: p.Owner, Session: p.Session };
	}

	async pairState(owner) {
		const p = await this.store.get('pair');
		return p?.Owner === owner && (p.Used || p.Until > Date.now()) ? { Device: p.Used ?? '' } : null;
	}

	async sessionOf(secret) {
		return (await this.who(secret))?.Id ?? '';
	}

	async join(session, device) {
		const a = await this.store.get('account');
		if (!a?.Pass || !((await this.store.get('sessions')) ?? []).some((s) => s.Id === session)) return null;
		const Token = await this.session(device);
		this.ctx.waitUntil(this.mail(a, 'login', `${SITE}/#sync`, device));
		return { Token, Email: a.Email };
	}

	async invite(email, lang) {
		let a = await this.store.get('account');
		if (a?.Pass) return { Error: 'exists' };
		a ??= { Email: email, Uid: random(12), Lang: lang, At: Date.now() };
		await this.store.put('account', a);
		await this.wake();
		const link = `${SITE}/#sync/reset/${await this.ticket('reset', 7 * DAY)}/${encodeURIComponent(email)}`;
		return { Uid: a.Uid, Link: link, Sent: await this.mail(a, 'invite', link) };
	}

	async remember(a, b) {
		if (!b.Told || (a.Lang === b.Lang && (a.Look ?? '') === (b.Look || a.Look || ''))) return;
		a.Lang = b.Lang;
		if (b.Look) a.Look = b.Look;
		await this.store.put('account', a);
	}

	async run(op, b, secret) {
		let a = await this.store.get('account');
		if (op === 'signup') {
			if (a) return [409, { Error: 'exists' }];
			a = { Email: b.Email, Uid: random(12), Lang: b.Lang, Look: b.Look, At: Date.now() };
			await this.setPass(a, b.Pass);
			const Recovery = await this.newRecovery(a);
			await this.store.put('account', a);
			await this.wake();
			const Sent = await this.mail(a, 'verify', `${SITE}/#sync/verify/${await this.ticket('verify', 7 * DAY)}`);
			return [200, { Token: await this.session(b.Device), Email: a.Email, Recovery, Sent }];
		}
		if (op === 'login') {
			if (!a) return [401, { Error: 'bad-login' }];
			const bad = await this.check(a, b.Pass, b.Code, b.From);
			if (bad) return [bad === 'slow-down' ? 429 : 401, { Error: bad }];
			await this.remember(a, b);
			const Token = await this.session(b.Device);
			const list = await this.store.get('sessions');
			this.ctx.waitUntil(this.mail(a, 'login', `${SITE}/#sync`, list.at(-1).Device));
			return [200, { Token, Email: a.Email }];
		}
		if (op === 'forgot') {
			const last = (await this.store.get('ticket:reset'))?.Until ?? 0;
			if (a && last < Date.now() + 28 * 60000) this.ctx.waitUntil(this.ticket('reset', 30 * 60000).then((x) => this.mail(a, 'reset', `${SITE}/#sync/reset/${x}/${encodeURIComponent(a.Email)}`)));
			return [200, { Ok: true }];
		}
		if (op === 'reset') {
			if (!a || await this.locked(b.From)) return [a ? 429 : 401, { Error: a ? 'slow-down' : 'bad-recovery' }];
			const byCode = !!b.Recovery;
			const good = byCode ? !!a.Recovery && same(await this.proof('recovery', cleanRecovery(b.Recovery)), a.Recovery) : await this.redeem('reset', b.Secret);
			if (!good) {
				await this.fail(b.From);
				return [401, { Error: byCode ? 'bad-recovery' : 'bad-link' }];
			}
			if (!byCode && a.Totp) {
				if (!b.Code) return [401, { Error: 'code' }];
				if (await this.locked('code')) return [429, { Error: 'slow-down' }];
				if (!await this.secondFactor(a, b.Code)) {
					await this.fail('code');
					return [401, { Error: 'bad-code' }];
				}
			}
			const first = !a.Pass;
			if (byCode) delete a.Totp;
			else a.Verified = a.Verified || Date.now();
			await this.setPass(a, b.Pass);
			const Recovery = byCode || first ? await this.newRecovery(a) : '';
			await this.store.put('account', a);
			await this.store.delete(['ticket:reset', 'lock', 'locks']);
			await this.endOthers('');
			if (!first) this.ctx.waitUntil(this.mail(a, 'changed', `${SITE}/#sync`));
			return [200, { Token: await this.session(b.Device), Email: a.Email, Recovery }];
		}
		if (op === 'verify') {
			if (!a || !await this.redeem('verify', b.Secret)) return [401, { Error: 'bad-link' }];
			a.Verified = Date.now();
			await this.store.put('account', a);
			await this.store.delete('ticket:verify');
			return [200, { Ok: true }];
		}
		const s = a ? await this.who(secret) : null;
		if (!s) return [401, { Error: 'signed-out' }];
		const sessions = async () => (await this.store.get('sessions')) ?? [];
		await this.remember(a, b);
		if (op === 'me') return [200, this.info(a, s, await sessions())];
		if (op === 'logout') {
			await this.store.put('sessions', (await sessions()).filter((x) => x.Id !== s.Id));
			for (const ws of this.ctx.getWebSockets()) if (ws.deserializeAttachment()?.S === s.Id) ws.close(4001, 'signed out');
			return [200, { Ok: true }];
		}
		if (op === 'revoke') {
			await this.store.put('sessions', (await sessions()).filter((x) => x.Id !== b.Id));
			for (const ws of this.ctx.getWebSockets()) if (ws.deserializeAttachment()?.S === b.Id) ws.close(4001, 'signed out');
			return [200, this.info(a, s, await sessions())];
		}
		if (op === 'verify-send') return [200, { Sent: await this.mail(a, 'verify', `${SITE}/#sync/verify/${await this.ticket('verify', 7 * DAY)}`) }];
		if (op === 'export') return [200, { Account: { Email: a.Email, Created: new Date(a.At).toISOString(), EmailConfirmed: a.Verified ? new Date(a.Verified).toISOString() : null, TwoFactor: !!a.Totp, Language: a.Lang }, Devices: (await sessions()).map((x) => ({ Device: x.Device, SignedIn: new Date(x.At).toISOString(), LastUsed: new Date(x.Seen).toISOString() })), Synced: (await this.store.get('data')) ?? null }];
		if (op === 'totp-start') {
			if (a.Totp) return [409, { Error: 'on' }];
			const key = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => B32[x % 32]).join('');
			await this.store.put('pending', { Key: await this.box(key), Until: Date.now() + 15 * 60000 });
			return [200, { Key: key, Uri: `otpauth://totp/Spoje:${encodeURIComponent(a.Email)}?secret=${key}&issuer=Spoje` }];
		}
		if (op === 'totp-on') {
			const p = await this.store.get('pending');
			if (!p || p.Until < Date.now()) return [400, { Error: 'bad-code' }];
			if (!await this.secondFactor({ ...a, Totp: p.Key, Step: 0 }, b.Code)) return [401, { Error: 'bad-code' }];
			a.Totp = p.Key;
			a.Step = Math.floor(Date.now() / 30000);
			await this.store.put('account', a);
			await this.store.delete('pending');
			await this.endOthers(s.Id);
			this.ctx.waitUntil(this.mail(a, 'changed', `${SITE}/#sync`));
			return [200, this.info(a, s, await sessions())];
		}
		const bad = await this.check(a, b.Old, b.Code, `s:${s.Id}`);
		if (bad) return [bad === 'slow-down' ? 429 : 401, { Error: bad }];
		if (op === 'totp-off') delete a.Totp;
		else if (op === 'password') {
			if (!isPass(b.Pass)) return [400, { Error: 'bad-body' }];
			await this.setPass(a, b.Pass);
		} else if (op === 'recovery') {
			const Recovery = await this.newRecovery(a);
			await this.store.put('account', a);
			return [200, { Recovery }];
		} else if (op === 'delete') {
			await this.erase(a);
			return [200, { Ok: true }];
		} else return [404, { Error: 'not-found' }];
		await this.store.put('account', a);
		await this.endOthers(s.Id);
		this.ctx.waitUntil(this.mail(a, 'changed', `${SITE}/#sync`));
		return [200, this.info(a, s, await sessions())];
	}

	async data(method, body, secret) {
		if (!await this.store.get('account') || !await this.who(secret)) return [401, { Error: 'signed-out' }];
		const now = await this.store.get('data');
		if (method === 'GET') return now ? [200, now] : [404, { Error: 'not-found' }];
		const At = accept(now, body);
		if (!At) return [409, now ?? { At: 0, Data: null }];
		const next = { At, Data: body.Data };
		await this.store.put('data', next);
		spread(this.ctx.getWebSockets(), { T: 'state', ...next });
		return [200, { At: next.At }];
	}

	async fetch(req) {
		const s = await this.who(req.headers.get('x-secret'));
		if (!s || !await this.store.get('account')) return new Response('signed out', { status: 401 });
		const [client, server] = Object.values(new WebSocketPair());
		this.ctx.acceptWebSocket(server);
		greet(this.ctx.getWebSockets(), server, { S: s.Id });
		return new Response(null, { status: 101, webSocket: client, headers: { 'sec-websocket-protocol': 'spoje' } });
	}

	webSocketMessage(ws, msg) {
		relay(this.ctx.getWebSockets(), ws, msg);
	}

	webSocketClose(ws, code) {
		try {
			ws.close(code === 1005 || code === 1006 ? 1000 : code, 'bye');
		} catch {}
		count(this.ctx.getWebSockets(), ws);
	}
}

const PUBLIC = new Set(['signup', 'login', 'forgot', 'reset', 'verify']);
const PRIVATE = new Set(['me', 'logout', 'revoke', 'verify-send', 'export', 'totp-start', 'totp-on', 'totp-off', 'password', 'recovery', 'delete']);

export function splitToken(v) {
	const m = /^([0-9a-f]{64})\.([0-9a-f]{48,64})$/.exec(String(v ?? ''));
	return m ? { Id: m[1], Secret: m[2] } : null;
}

export async function accountByEmail(env, email) {
	return env.ACCOUNTS.getByName(await mac(env.AUTH_SECRET, `account:${email}`));
}

export async function identify(req, env) {
	if (!env.AUTH_SECRET) return null;
	const token = splitToken(req.headers.get('authorization')?.replace(/^Bearer /, ''));
	return token ? env.ACCOUNTS.getByName(token.Id).identify(token.Secret) : null;
}

async function pairRoute(req, op, env) {
	if (req.method !== 'POST') return json({ Error: 'method' }, 405);
	if (await limited(env, op === 'pair-state' ? 'SYNC_LIMIT' : 'AUTH_LIMIT', req, 'pair')) return json({ Error: 'slow-down' }, 429);
	const b = await req.json().catch(() => null);
	if (!b || typeof b !== 'object') return json({ Error: 'bad-body' }, 400);
	const at = (code) => env.ACCOUNTS.getByName(`pair:${code}`);
	const code = String(b.Code ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
	if (op === 'pair-use') {
		const device = String(b.Device ?? '').slice(0, 60) || 'Web';
		const p = code.length === 6 ? await at(code).pairUse(device) : null;
		const got = p ? await env.ACCOUNTS.getByName(p.Owner).join(p.Session, device) : null;
		return got ? json(got) : json({ Error: 'pair-gone' }, 401);
	}
	const token = splitToken(req.headers.get('authorization')?.replace(/^Bearer /, ''));
	const session = token ? await env.ACCOUNTS.getByName(token.Id).sessionOf(token.Secret) : '';
	if (!session) return json({ Error: 'signed-out' }, 401);
	if (op === 'pair-new') {
		for (let i = 0; i < 5; i++) {
			const next = [...crypto.getRandomValues(new Uint32Array(6))].map((x) => WORDS[x % WORDS.length]).join('');
			const until = await at(next).pairOpen(token.Id, session);
			if (until) return json({ Code: next, Seconds: Math.round((until - Date.now()) / 1000) });
		}
		return json({ Error: 'other' }, 500);
	}
	if (op !== 'pair-state') return json({ Error: 'not-found' }, 404);
	const state = code.length === 6 ? await at(code).pairState(token.Id) : null;
	return state ? json(state) : json({ Error: 'pair-gone' }, 404);
}

export async function accountRoute(req, u, env, roleOf, mayJoin) {
	if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
	if (!env.AUTH_SECRET) return json({ Error: 'unavailable' }, 503);
	const op = u.pathname.slice(9);
	if (op === 'live') {
		if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('websocket only', { status: 426 });
		const token = splitToken((req.headers.get('sec-websocket-protocol') ?? '').split(',').map((x) => x.trim()).find((x) => x !== 'spoje'));
		if (!token) return new Response('signed out', { status: 401 });
		const headers = new Headers(req.headers);
		headers.set('x-secret', token.Secret);
		return env.ACCOUNTS.getByName(token.Id).fetch(new Request(req, { headers }));
	}
	if (op === 'data') {
		if (await limited(env, 'SYNC_LIMIT', req, 'data')) return json({ Error: 'slow-down' }, 429);
		const token = splitToken(req.headers.get('authorization')?.replace(/^Bearer /, ''));
		if (!token) return json({ Error: 'signed-out' }, 401);
		let body = null;
		if (req.method === 'PUT') {
			const text = await req.text();
			if (text.length > MAX_DATA) return json({ Error: 'too-large' }, 413);
			try {
				body = JSON.parse(text);
			} catch {}
			if (typeof body?.At !== 'number' || !body.Data || typeof body.Data !== 'object') return json({ Error: 'bad-body' }, 400);
		} else if (req.method !== 'GET') return json({ Error: 'method' }, 405);
		const [status, out] = await env.ACCOUNTS.getByName(token.Id).data(req.method, body, token.Secret);
		return json(out, status);
	}
	if (op.startsWith('pair-')) return pairRoute(req, op, env);
	if (req.method !== 'POST' || !(PUBLIC.has(op) || PRIVATE.has(op))) return json({ Error: 'not-found' }, 404);
	if (await limited(env, PUBLIC.has(op) ? 'AUTH_LIMIT' : 'SYNC_LIMIT', req, 'auth')) return json({ Error: 'slow-down' }, 429);
	const text = await req.text();
	let b = null;
	try {
		b = text.length <= 4096 ? JSON.parse(text || '{}') : null;
	} catch {}
	if (!b || typeof b !== 'object') return json({ Error: 'bad-body' }, 400);
	b.From = (await mac(env.AUTH_SECRET, `from:${req.headers.get('cf-connecting-ip') ?? ''}`)).slice(0, 16);
	b.Told = /^[a-z]{2}$/.test(b.Lang ?? '');
	b.Lang = b.Told ? b.Lang : 'en';
	b.Look = /^[a-z]{2,12} [a-z]{2,12}$/.test(b.Look ?? '') ? b.Look : '';
	let stub;
	let secret = '';
	if (PRIVATE.has(op)) {
		const token = splitToken(req.headers.get('authorization')?.replace(/^Bearer /, ''));
		if (!token) return json({ Error: 'signed-out' }, 401);
		stub = env.ACCOUNTS.getByName(token.Id);
		secret = token.Secret;
	} else if (b.Ticket) {
		const ticket = splitToken(b.Ticket);
		if (!ticket) return json({ Error: 'bad-link' }, 401);
		stub = env.ACCOUNTS.getByName(ticket.Id);
		b.Secret = ticket.Secret;
	} else {
		b.Email = normEmail(b.Email);
		if (!b.Email) return json({ Error: 'bad-email' }, 400);
		stub = await accountByEmail(env, b.Email);
	}
	if (['signup', 'login', 'reset'].includes(op) && !isPass(b.Pass)) return json({ Error: 'bad-body' }, 400);
	if (op === 'signup' && !await mayJoin()) return json({ Error: 'closed' }, 403);
	const [status, out] = await stub.run(op, b, secret);
	if (op === 'me' && status === 200) out.Role = await roleOf(out.Uid);
	return json(out, status);
}
