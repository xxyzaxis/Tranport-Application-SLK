import { BASE } from './sync.js';
import { api, logDebug } from './api.js';
import { cfg, preview } from './remote.js';
import { pref } from './prefs.js';
import { normalize } from './text.js';
import { city, usableIds } from './catalog.js';

const WAIT = 6000;
const seen = new Map();

// The normal search always runs first. AI is asked only when that found nothing or the text reads like a question.
export function worthAsking(q, found) {
	if (preview || !cfg('SmartSearch') || !pref('SmartSearch') || !navigator.onLine) return false;
	const text = q.trim();
	const words = text.split(/\s+/).filter((x) => x.length > 1).length;
	return text.length >= 4 && (!found || words >= 3 || text.endsWith('?'));
}

async function understand(q, settings, signal) {
	const key = `${city()?.Id}|${q.toLowerCase()}`;
	if (seen.has(key)) return seen.get(key);
	const began = performance.now();
	const limit = AbortSignal.timeout?.(WAIT);
	const res = await fetch(`${BASE}/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ Q: q.slice(0, 120), City: city()?.Name ?? '', Settings: settings }), signal: limit && AbortSignal.any ? AbortSignal.any([signal, limit]) : signal });
	logDebug({ Kind: 'ask', Url: '/ask', Status: res.status, Ms: Math.round(performance.now() - began), Note: '' });
	if (!res.ok) return null;
	const out = await res.json();
	seen.set(key, out);
	if (seen.size > 50) seen.delete(seen.keys().next().value);
	return out;
}

const tokens = (s) => normalize(s).split(/[^\p{L}\p{N}]+/u).filter((x) => x.length >= 3);

// A name the AI suggests counts only if the timetable has a stop called that.
async function realStop(name, signal, providers) {
	const want = tokens(name);
	if (!want.length) return [];
	const r = await api('/api/stops/search', { signal, params: { q: name, providers } }).catch(() => null);
	return (r?.Places ?? []).filter((p) => {
		const has = tokens(p.Name);
		return want.some((w) => has.some((x) => x.startsWith(w.slice(0, Math.max(4, w.length - 2)))));
	});
}

function timeOf(a) {
	if (!a.Time && !a.Day) return null;
	const d = new Date();
	d.setDate(d.getDate() + a.Day);
	if (a.Time) d.setHours(...a.Time.split(':').map(Number), 0, 0);
	return d.getTime() > Date.now() ? Math.floor(d.getTime() / 1000) : null;
}

const spot = (p) => ({ Label: p.Name, Spec: p.Stops[0], Lat: p.Lat, Lon: p.Lon });

// Returns only what can really be opened, or null. It never throws: without an answer the normal results stay.
export async function ask(q, { signal, settings = [] }) {
	try {
		const a = await understand(q.trim(), settings, signal);
		if (!a || signal.aborted) return null;
		const providers = usableIds(null);
		const num = /(?<![\d:.])\d{1,3}(?![\d:.])/.exec(q)?.[0];
		if (num && !a.To && !a.Places.length) Object.assign(a, { Kind: 'line', Line: num });
		const out = { Places: [], Route: null, Lines: [], Setting: a.Kind === 'setting' ? a.Setting : '' };
		if (a.To && (a.Kind === 'route' || a.Kind === 'train')) {
			const [from, to] = await Promise.all([a.From ? realStop(a.From, signal, providers) : [], realStop(a.To, signal, providers)]);
			if (to.length && (!a.From || from.length)) out.Route = { From: from.length ? spot(from[0]) : null, To: spot(to[0]), Time: timeOf(a) };
			out.Places = to.slice(0, 2);
		} else if (a.Places.length) {
			const found = (await Promise.all(a.Places.map((n) => realStop(n, signal, providers)))).flatMap((x) => x.slice(0, 2));
			out.Places = [...new Map(found.map((p) => [p.Stops.join(), p])).values()].slice(0, 4);
		}
		if (a.Kind === 'line' && a.Line) {
			const r = await api('/api/lines', { signal, ttl: 600000, params: { providers } });
			out.Lines = (r.Lines ?? []).filter((l) => normalize(String(l.Name)) === normalize(a.Line)).slice(0, 3);
		}
		return out.Route || out.Places.length || out.Lines.length || out.Setting ? out : null;
	} catch {
		return null;
	}
}
