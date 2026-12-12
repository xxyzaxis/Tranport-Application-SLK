const memo = new Map();

export class ApiError extends Error {}

export async function api(path, { signal, ttl = 0, params } = {}) {
	let url = path;
	if (params) {
		const q = new URLSearchParams();
		for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, Array.isArray(v) ? v.join(',') : v);
		const s = q.toString();
		if (s) url += (url.includes('?') ? '&' : '?') + s;
	}
	if (ttl) {
		const hit = memo.get(url);
		if (hit && hit.Exp > Date.now()) return hit.Value;
	}
	const res = await fetch(url, { signal, headers: { accept: 'application/json' } });
	if (!res.ok) {
		let body = null;
		try { body = await res.json(); } catch {}
		throw new ApiError(body?.Message ?? `HTTP ${res.status}`);
	}
	const data = await res.json();
	const cachedAt = res.headers.get('x-cached-at');
	if (cachedAt) Object.defineProperty(data, '$Stale', { value: +cachedAt, enumerable: false });
	if (ttl) {
		memo.set(url, { Value: data, Exp: Date.now() + ttl });
		if (memo.size > 200) memo.delete(memo.keys().next().value);
	}
	return data;
}

export async function post(path, body) {
	const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
	if (!res.ok) throw new ApiError(`HTTP ${res.status}`);
	return res.json();
}

export function isAbort(e) {
	return e?.name === 'AbortError';
}
