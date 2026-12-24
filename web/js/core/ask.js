import { BASE } from './sync.js';
import { api, logDebug } from './api.js';
import { cfg, preview } from './remote.js';
import { pref } from './prefs.js';
import { normalize } from './text.js';
import { city, getCatalog, provider, usableIds } from './catalog.js';
import { lastPosition } from './location.js';
import { nowSec } from './clock.js';
import { lang } from './i18n.js';
import { fits, SURE, findStops, hintNames, km, landmarkIn, latin, settle, soundsLike, tidy } from './names.js';
import { moment, readings, whenIn } from './say.js';

// Offered as "Is this right?", never as certain.
const MAYBE = .55;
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

const idOf = (p) => p.Stops.join();

// The stops a name can mean, the likeliest first, each with how sure that is (Fit, 0 to 1). Only stops from the
// timetable are returned, or the middle of a town for "the center".
export function realStops(name, { signal, providers = usableIds(null) } = {}) {
	const home = city();
	const near = lastPosition() ?? home;
	const search = async (q, more = []) => {
		const list = [...new Set([...providers, ...more])].filter((id) => provider(id)?.Capabilities.Schedule);
		const r = await api('/api/stops/search', { signal, ttl: 300000, quiet: true, params: { q, providers: list, lat: near?.Lat.toFixed(2), lon: near?.Lon.toFixed(2) } }).catch(() => null);
		return r?.Places ?? [];
	};
	return findStops(name, { search, home, near, cities: getCatalog()?.Cities ?? [], type: (p) => provider(p.Providers?.[0])?.Category });
}

// Every stop in and around the person's town.
async function around() {
	const home = city();
	if (!home) return [];
	const [la, lo] = [home.Lat, home.Lon];
	const r = await api('/api/stops/box', { ttl: 3600000, quiet: true, params: { bbox: [la - .11, lo - .13, la + .11, lo + .13].map((x) => x.toFixed(3)), providers: usableIds(null) } }).catch(() => null);
	return (r?.Stops ?? []).map((x) => ({ Name: x.Name, Stops: [x.Id], Lat: x.Lat, Lon: x.Lon, Modes: x.Modes, Providers: [x.Id.split(':')[0]] }));
}

export const spokenHints = async () => hintNames(await around(), city()?.Name).join(', ');

// Speech is written down wrong most often for small places nobody outside knows: Vranie becomes Vranov, 200 km away.
// When the answer is far or uncertain, similar-sounding stops of the own town are asked about first.
async function heardStops(name, opts) {
	const list = await realStops(name, opts);
	const home = city(), top = list[0], said = latin(name).trim();
	const away = top && home ? km(top, home) : 0;
	if (landmarkIn(name) || (getCatalog()?.Cities ?? []).some((c) => latin(c.Name) === said) || (top?.Fit >= SURE && away < 25)) return list;
	// "Zvolen" is the whole name of a place, "Vranov" only a part of one.
	const long = said.includes(' ');
	const town = top ? tidy(top.Name).split(/, | ?- ?/)[0].replace(/ (?:hl|os|osob|hbf|as)\b.*$/i, '').trim() : '';
	const whole = top?.Fit >= SURE && (latin(town) === said || (long && fits(name, town) >= .93));
	if (whole && !long) return list;
	const stops = await around();
	const near = soundsLike(long && whole ? said.split(' ')[0] : name, stops, home?.Name).filter((p) => p.Sound >= (long && whole ? .75 : top?.Fit >= SURE ? .62 : .7)).slice(0, 2);
	if (!near.length) return list;
	const known = new Set(near.map(idOf));
	const ask = (p, Fit) => ({ ...p, Fit: Math.min(p.Fit ?? 1, Fit) });
	// The far place of that name stays a choice, even when only a part of its name was heard.
	const far = list.length ? list : (await api('/api/stops/search', { signal: opts.signal, ttl: 300000, quiet: true, params: { q: name, providers: opts.providers } }).catch(() => null))?.Places?.filter((p) => latin(p.Name).startsWith(said)).slice(0, 1) ?? [];
	const here = near.map((p) => ask(p, .7)), there = far.filter((p) => !known.has(idOf(p))).map((p) => ask(p, .7));
	return long && whole ? [there[0], here[0], ...there.slice(1), ...here.slice(1)] : [here[0], ...there.slice(0, 1), ...here.slice(1), ...there.slice(1)];
}

const spot = (p) => ({ Label: tidy(p.Name), Spec: p.Stops[0], Lat: p.Lat, Lon: p.Lon });

// Other places that fit a name about as well, to choose from.
function others(list, best) {
	if (!best) return [];
	const bare = (p) => latin(tidy(p.Name)).split(', ').filter((x) => x !== latin(city()?.Name)).join(' ');
	const names = new Set([bare(best)]);
	const place = (p) => latin(tidy(p.Name)).split(/, |-/)[0];
	const sure = best.Fit >= SURE;
	return list.filter((p) => p.Fit > best.Fit - (sure ? .03 : .1) && !(sure && (place(p) === place(best) || (p.Loose && !best.Loose))) && !names.has(bare(p)) && names.add(bare(p))).slice(0, 3).map(spot);
}

// Finds both ends of a route. Fit is that of the weaker end; Missing names the start nobody knows here.
async function route(r, opts) {
	const find = opts.heard ? heardStops : realStops;
	const [from, to] = await Promise.all([r.From ? find(r.From, opts) : [], find(r.To, opts)]);
	const end = to.find((p) => !from.length || idOf(p) !== idOf(from[0]));
	if (!end) return null;
	return { From: from.length ? spot(from[0]) : null, To: spot(end), ...moment(r, nowSec()), Missing: r.From && !from.length ? r.From : '', Fit: Math.min(end.Fit, from[0]?.Fit ?? 1), Kind: r.Kind ?? 'route', Ends: to, Others: { From: others(from, from[0]), To: others(to, end) } };
}

const words1 = (text) => text.split(/\s+/).length <= 3;

// Reads the text on the device first and asks the AI only when that is not certain.
async function makeOut(q, { signal, settings = [], loose = false }) {
	const opts = { signal, providers: usableIds(null), heard: loose };
	const text = q.trim();
	const said = readings(text, lang());
	const firm = said.filter((x) => !x.Weak);
	const start = firm[0]?.From ?? '';
	let maybe = await settle(said, (r) => route(r, opts));
	if (maybe && !maybe.Missing && maybe.Fit >= SURE) return { Route: maybe };
	if (signal?.aborted) return null;
	if (loose && !firm.length && !(said[0] && !said[0].From && said[0].Kind === 'route')) {
		// Spoken text can be just the name of the place to go to.
		const alone = await heardStops(text, opts);
		if (alone[0]?.Fit >= (words1(text) ? MAYBE : SURE)) return { Route: { From: null, To: spot(alone[0]), Time: null, By: null, Vague: false, Missing: '', Fit: alone[0].Fit, Kind: 'place', Ends: alone, Others: { From: [], To: others(alone, alone[0]) } } };
	}
	const a = online() ? await understand(text, settings, signal).catch(() => null) : null;
	if (signal?.aborted) return null;
	if (a && (a.Kind === 'route' || a.Kind === 'train') && a.To) {
		// Times are read here: that never guesses, and it knows what day it is.
		const x = await route({ From: a.From || start, To: a.To, ...(whenIn(text) ?? { Time: a.Time, Day: a.Day, By: a.Arrive }) }, opts);
		if (x && !x.Missing && x.Fit >= SURE) return { Route: x, Answer: a };
		if (x && (!maybe || (maybe.Missing && !x.Missing))) maybe = x;
	}
	if (!maybe && !firm.length) for (const r of said) {
		const x = await route(r, opts);
		if (x && !x.Missing && x.Fit >= (loose ? MAYBE : SURE)) return { Route: x, Answer: a?.Kind === 'route' ? a : null };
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
			if (!Route.Missing && !out.Setting) out.Route = { From: Route.From, To: Route.To, Time: Route.Time, By: Route.By, Sure: Route.Fit >= SURE, Vague: Route.Vague };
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

// For spoken or typed trips: { From, To, Time, By, Vague, Missing, Fit, Others }, or null when it was no trip. Vague: a time was
// said that is not certain. From null is
// here, To null with Lost is a trip to a place that no stop is called after.
export async function trip(text, { signal } = {}) {
	try {
		const got = (await makeOut(text, { signal, loose: true }))?.Route;
		if (got) return got;
		const said = readings(text, lang()).find((r) => !r.Weak || (!r.From && (r.Kind === 'route' || landmarkIn(r.To))));
		return said ? { To: null, Lost: said.To } : null;
	} catch {
		return null;
	}
}
