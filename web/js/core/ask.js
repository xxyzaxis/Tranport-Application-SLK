import { BASE } from './sync.js';
import { api, logDebug } from './api.js';
import { cfg, preview } from './remote.js';
import { pref } from './prefs.js';
import { normalize } from './text.js';
import { city, provider, usableIds } from './catalog.js';
import { lastPosition } from './location.js';
import { nowSec } from './clock.js';
import { lang } from './i18n.js';
import { fits, landmark, latin, queries, SURE } from './names.js';
import { moment, readings } from './say.js';

const WAIT = 6000;
const seen = new Map();

const online = () => !preview && cfg('SmartSearch') && pref('SmartSearch') && navigator.onLine;

// The normal search always runs first. This is for when that found nothing or the text reads like a question.
// "From A to B" is understood on the device, so it works offline and with the AI switched off.
export function worthAsking(q, found) {
	if (preview) return false;
	const text = q.trim();
	if (text.length < 4) return false;
	if (readings(text, lang()).some((r) => !r.Weak || !found)) return true;
	const words = text.split(/\s+/).filter((x) => x.length > 1).length;
	return online() && (!found || words >= 3 || text.endsWith('?'));
}

async function understand(q, settings, signal) {
	const key = `${city()?.Id}|${q.toLowerCase()}`;
	if (seen.has(key)) return seen.get(key);
	const began = performance.now();
	const limit = AbortSignal.timeout?.(WAIT);
	const res = await fetch(`${BASE}/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ Q: q.slice(0, 240), City: city()?.Name ?? '', Settings: settings }), signal: limit && signal && AbortSignal.any ? AbortSignal.any([signal, limit]) : signal ?? limit });
	logDebug({ Kind: 'ask', Url: '/ask', Status: res.status, Ms: Math.round(performance.now() - began), Note: '' });
	if (!res.ok) return null;
	const out = await res.json();
	seen.set(key, out);
	if (seen.size > 50) seen.delete(seen.keys().next().value);
	return out;
}

const km = (a, b) => Math.hypot((a.Lat - b.Lat) * 111, (a.Lon - b.Lon) * 73);
const idOf = (p) => p.Stops.join();

// The stops a name can mean, the likeliest first, each with how well the name fits (Fit, 0 to 1). Only stops from
// the timetable are returned. The exact name in the person's own city wins over a similar one far away.
export async function realStops(name, { signal, providers = usableIds(null) } = {}) {
	const want = latin(name).trim();
	if (want.length < 2) return [];
	const home = city();
	const near = lastPosition() ?? home;
	const got = new Map();
	const look = async (q, score) => {
		const r = await api('/api/stops/search', { signal, ttl: 300000, quiet: true, params: { q, providers, lat: near?.Lat.toFixed(2), lon: near?.Lon.toFixed(2) } }).catch(() => null);
		for (const p of r?.Places ?? []) {
			const far = home ? km(p, home) : 0;
			const kind = provider(p.Providers?.[0])?.Category;
			// A stop in another region is hardly what someone here means, unless it is a station of just that name.
			const raw = score(p.Name);
			const Fit = (far > 25 && raw < .9) || (far > 40 && kind !== 'rail') ? raw * .8 : raw;
			if (Fit < .55 || (got.get(idOf(p))?.Fit ?? 0) >= Fit) continue;
			const Rank = Fit + (Fit < .75 ? .25 : 1) * Math.max(0, .12 - far / 210) + (kind === 'city' ? .02 : 0) + (/\bhl\b|hlavn/.test(latin(p.Name)) ? .02 : 0) - Math.min(near ? km(p, near) : 0, 100) / 5000;
			got.set(idOf(p), { ...p, Fit, Rank });
		}
	};
	const best = () => Math.max(0, ...[...got.values()].map((p) => p.Fit));
	const marks = landmark(name, home?.Name) ?? [];
	await Promise.all([look(want, (n) => fits(want, n) * (marks.length && latin(n) !== want ? .9 : 1)), ...marks.map((m, i) => look(latin(m), (n) => fits(m, n) * (.97 - i * .015)))]);
	if (best() < .85) for (const list of queries(want)) {
		await Promise.all(list.map((q) => look(q, (n) => fits(want, n))));
		if (best() >= SURE) break;
	}
	// "Bratislava main station" or "Žilina Bahnhof": the station of that town.
	const town = want.replace(/ ?\b(?:main|central|hlavn\S*|vlakov\S*|zeleznicn\S*|train|railway|bus|station|\S*bahnhof|hbf|stanic\S*|nadrazi\S*|dworz?\S*|\S*palyaudvar|vokzal\S*|airport|letisk\S*)(?= |$)/g, '').trim();
	if (best() < SURE && town.length >= 3 && town !== want) await look(queries(town)[0]?.[0] ?? town, (n) => fits(town, n) * .95);
	return [...got.values()].sort((a, b) => b.Rank - a.Rank);
}

// Some timetables leave out the middle part of a name: "Žilina,,Fakultná nemocnica".
const tidy = (s) => s.replace(/,\s*,/g, ', ').replace(/\s*\*$/, '');
const spot = (p) => ({ Label: tidy(p.Name), Spec: p.Stops[0], Lat: p.Lat, Lon: p.Lon });

// Other places that fit a name about as well, to choose from.
function others(list, best) {
	if (!best) return [];
	const bare = (p) => latin(tidy(p.Name)).split(', ').filter((x) => x !== latin(city()?.Name)).join(' ');
	const names = new Set([bare(best)]);
	return list.filter((p) => p.Fit > best.Fit - .07 && !names.has(bare(p)) && names.add(bare(p))).slice(0, 3).map(spot);
}

// Finds both ends of a route. Fit is that of the weaker end; Missing names the start nobody knows here.
async function route(r, opts) {
	const [from, to] = await Promise.all([r.From ? realStops(r.From, opts) : [], realStops(r.To, opts)]);
	if (!to.length) return null;
	const end = to.find((p) => !from.length || idOf(p) !== idOf(from[0])) ?? null;
	if (!end) return null;
	return { From: from.length ? spot(from[0]) : null, To: spot(end), ...moment(r, nowSec()), Missing: r.From && !from.length ? r.From : '', Fit: Math.min(end.Fit, r.From ? from[0]?.Fit ?? 0 : 1), Kind: r.Kind ?? 'route', Ends: to, Others: { From: others(from, from[0]), To: others(to, end) } };
}

// Reads the text on the device first and asks the AI only when that is not certain.
async function makeOut(q, { signal, settings = [], loose = false }) {
	const opts = { signal, providers: usableIds(null) };
	const text = q.trim();
	const said = readings(text, lang());
	let maybe = null;
	const consider = (x) => {
		if (x && (!maybe || x.Fit > maybe.Fit + .1)) maybe = x;
		return x && x.Fit >= SURE;
	};
	for (const r of said.filter((x) => !x.Weak).slice(0, 3)) if (consider(await route(r, opts))) return { Route: maybe };
	if (signal?.aborted) return null;
	if (loose) {
		// Spoken text can be just the name of the place to go to.
		const alone = await realStops(text, opts);
		if (alone[0]?.Fit >= .85) return { Route: { From: null, To: spot(alone[0]), Time: null, By: null, Missing: '', Fit: alone[0].Fit, Kind: 'place', Ends: alone, Others: { From: [], To: others(alone, alone[0]) } } };
	}
	const a = online() ? await understand(text, settings, signal).catch(() => null) : null;
	if (signal?.aborted) return null;
	if (a && (a.Kind === 'route' || a.Kind === 'train') && a.To) {
		const x = await route({ From: a.From, To: a.To, Time: a.Time, Day: a.Day, By: a.Arrive }, opts);
		if (consider(x)) return { Route: x, Answer: a };
	}
	for (const r of said.filter((x) => x.Weak)) {
		const x = await route(r, opts);
		if (x?.Fit >= .8) return { Route: x, Answer: a?.Kind === 'route' ? a : null };
	}
	return { Route: maybe, Answer: a };
}

// Returns only what can really be opened, or null. It never throws: without an answer the normal results stay.
export async function ask(q, { signal, settings = [] }) {
	try {
		const { Route, Answer: a } = await makeOut(q, { signal, settings }) ?? {};
		if (signal.aborted) return null;
		const out = { Places: [], Route: null, Lines: [], Setting: a?.Kind === 'setting' ? a.Setting : '' };
		if (Route) {
			if (!Route.Missing && !out.Setting) out.Route = { From: Route.From, To: Route.To, Time: Route.Time, By: Route.By };
			out.Places = Route.Ends.slice(0, 2);
		}
		if (a) {
			const num = /(?:^|[^\d:.])(\d{1,3})(?![\d:.])/.exec(q)?.[1];
			if (num && !a.To && !a.Places.length && !Route) Object.assign(a, { Kind: 'line', Line: num });
			const providers = usableIds(null);
			if (a.Places.length && !Route) {
				const found = (await Promise.all(a.Places.map((n) => realStops(n, { signal, providers })))).flatMap((x) => x.filter((p) => p.Fit >= SURE).slice(0, 2));
				out.Places = [...new Map(found.map((p) => [idOf(p), p])).values()].slice(0, 4);
			}
			if (a.Kind === 'line' && a.Line) {
				const r = await api('/api/lines', { signal, ttl: 600000, params: { providers } });
				out.Lines = (r.Lines ?? []).filter((l) => normalize(String(l.Name)) === normalize(a.Line)).slice(0, 3);
			}
		}
		return out.Route || out.Places.length || out.Lines.length || out.Setting ? out : null;
	} catch {
		return null;
	}
}

// For spoken or typed trips: { From, To, Time, By, Missing, Fit, Others }, or null when it was no trip. From null is
// here, To null with Lost is a trip to a place that no stop is called after.
export async function trip(text, { signal } = {}) {
	try {
		const got = (await makeOut(text, { signal, loose: true }))?.Route;
		if (got) return got;
		const said = readings(text, lang()).find((r) => !r.Weak);
		return said ? { To: null, Lost: said.To } : null;
	} catch {
		return null;
	}
}
