export const cors = {
	'access-control-allow-origin': '*',
	'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS',
	'access-control-allow-headers': 'content-type, x-key, x-claim, authorization',
	'cache-control': 'no-store',
};

export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

export function same(a, b) {
	if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
	let d = 0;
	for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return d === 0;
}

export async function limited(env, binding, req, what) {
	const lim = env[binding];
	if (!lim?.limit) return false;
	const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
	const { success } = await lim.limit({ key: `${what}:${ip}` });
	return !success;
}

const enc = new TextEncoder();
export const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const random = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));

export async function mac(secret, text) {
	const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	return hex(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}
