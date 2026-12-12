import { getStore } from '@netlify/blobs';

const CODE = /^[A-Z2-9]{16}$/;
const MAX = 64 * 1024;
const cors = {
	'access-control-allow-origin': '*',
	'access-control-allow-methods': 'GET, PUT, DELETE, OPTIONS',
	'access-control-allow-headers': 'content-type',
	'cache-control': 'no-store',
};

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

export default async (req, context) => {
	if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
	const code = String(context.params.code ?? '').toUpperCase();
	if (!CODE.test(code)) return json({ Error: 'bad-code' }, 400);
	const store = getStore({ name: 'sync', consistency: 'strong' });
	if (req.method === 'GET') {
		const v = await store.get(code, { type: 'json' });
		return v ? json(v) : json({ Error: 'not-found' }, 404);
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
		const current = await store.get(code, { type: 'json' });
		if (body.Create && current) return json({ Error: 'exists' }, 409);
		if (!body.Create && !current) return json({ Error: 'not-found' }, 404);
		if (current && current.At > body.At) return json(current, 409);
		const saved = { At: body.At, Data: body.Data };
		await store.setJSON(code, saved);
		return json(saved);
	}
	if (req.method === 'DELETE') {
		await store.delete(code);
		return json({ Ok: true });
	}
	return json({ Error: 'method' }, 405);
};

export const config = { path: '/sync/:code' };
