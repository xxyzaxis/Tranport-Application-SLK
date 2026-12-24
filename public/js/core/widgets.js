import { api } from './api.js';
import { THEMES, paletteOf } from './design.js';
import { store } from './store.js';
import { t } from './i18n.js';
import { nowSec, hm, duration, dist } from './format.js';
import { usableIds, provider } from './catalog.js';
import { lastPosition } from './location.js';
import { resolve, expired } from './arrival.js';
import { clockOffsetSec, onClock } from './clock.js';
import { pref } from './prefs.js';
import { favKey, favOnly } from './favorites.js';

const core = () => window.__TAURI__?.core;

export function widgetsSupported() {
	return !!core()?.invoke && /Android/i.test(navigator.userAgent);
}

export async function listWidgets() {
	if (!widgetsSupported()) return [];
	try {
		return (await core().invoke('widget_list')) ?? [];
	} catch {
		return [];
	}
}

export const TYPES = ['next', 'departures', 'timetable', 'route', 'nearby', 'favorites', 'alerts'];
export const STYLES = ['standard', 'board', 'bold', 'compact'];

const TYPE_LABEL = { next: 'W_next', departures: 'W_departures', timetable: 'W_timetable', route: 'W_route', nearby: 'W_nearby', favorites: 'W_favorites', alerts: 'W_alerts' };

export function typeOf(w) {
	return w.Config?.Type ?? ({ next: 'next', favorites: 'favorites', timetable: 'timetable' }[w.Kind] ?? 'departures');
}

export function widgetName(type) {
	return t(TYPE_LABEL[type] ?? 'W_departures');
}

export function widgetDefaults() {
	const d = store.Get('settings').Widget ?? {};
	return { Style: d.Style ?? 'standard', Theme: d.Theme ?? 'app', Opacity: d.Opacity ?? 100, Time: d.Time ?? 'both', MaxRows: d.MaxRows ?? 0, ShowInfo: d.ShowInfo !== false, ShowDelay: d.ShowDelay !== false };
}

export function dayKey(offset = 0) {
	return Number(new Date((nowSec() + offset * 86400) * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' }).replaceAll('-', ''));
}

function favorites() {
	const f = store.Get('favorites');
	return { Lines: new Set((f.Lines ?? []).map((l) => `${l.Provider}|${l.Id}`)), Trips: new Set((f.Trips ?? []).map((x) => `${x.Provider}|${x.TripId}`)), Trains: new Set((f.Trips ?? []).filter((x) => x.Number).map((x) => `${x.Provider}|${x.Number}`)) };
}

// Widgets saved before one direction had its own key know it only by its stop ids.
export const pickedStops = (keys, favs) => [...new Set((keys ?? []).map((k) => favs.find((f) => favKey(f) === k) ?? favs.find((f) => f.Ids.join(',') === k)).filter(Boolean))];

// Showing only favorites, a stop with favorite directions shows just those.
function ownDirs(items, { only, head, onlyFav }) {
	if (!onlyFav || only || head) return null;
	const dirs = new Set(store.Get('favorites').Stops.filter((f) => f.Dir).map((f) => f.Ids[0]));
	const here = items.filter((d) => dirs.has(d.Stop?.Id));
	return here.length ? dirs : null;
}

const isFav = (fav, d) => fav.Lines.has(`${d.Provider}|${d.Line?.Id}`) || fav.Trips.has(`${d.Provider}|${String(d.Trip ?? '').split('@')[0]}`) || (d.Line?.Mode === 'train' && !!d.Number && fav.Trains?.has(`${d.Provider}|${d.Number}`));

function liveKey(d) {
	if (d.Provider !== 'dpmz') return '';
	const stop = String(d.Stop?.Id ?? '').split(':').pop();
	const trip = String(d.Trip ?? '').split('@')[0].split('-').pop();
	return `dpmz|${String(d.Line?.Name ?? '').trim()}|${d.Start ?? ''}|${stop}|${trip}`;
}

function entry(d, live, fav) {
	const r = live ? resolve(live) : null;
	const cancelled = live?.Status === 'cancelled' || live?.Status === 'skipped';
	return {
		L: String(d.Line?.Name ?? ''),
		C: d.Line?.Color || '',
		T: d.Line?.TextColor || '#ffffff',
		H: d.Headsign || '',
		P: d.Stop?.Platform ? `${t('Platform')} ${d.Stop.Platform}` : '',
		S: d.Scheduled ?? d.Time,
		E: r?.Live ? r.At : 0,
		A: r?.Live ? live.LiveAt ?? nowSec() : 0,
		Live: r?.Live ? 1 : 0,
		X: cancelled ? 1 : 0,
		F: fav && isFav(fav, d) ? 1 : 0,
		W: d.Risk || live?.Risk ? 1 : 0,
		M: liveKey(d),
		R: d.Trip ? `trip/${d.Provider}/${encodeURIComponent(d.Trip)}/${d.Seq ?? ''}` : '',
		B: d.Line?.Id ? `line/${d.Provider}/${encodeURIComponent(d.Line.Id)}` : '',
	};
}

// Without a connection the engine answers with errors and no departures. That is no reason to empty a widget.
async function answer(path, opts) {
	const r = await api(path, opts);
	if (r.Errors?.length && !r.Items?.length) throw new Error('offline');
	return r;
}

export async function stopItems(ids, { lines = [], only = '', head = '', max = 60, onlyFav = false } = {}) {
	const params = (date) => ({ params: { stops: ids, date } });
	const [dep, t0, t1] = await Promise.all([
		answer('/api/departures', { params: { stops: ids, limit: 80, mode: 'dep', window: 3 * 3600 } }).catch(() => null),
		answer('/api/timetable', params(dayKey(0))).catch(() => null),
		answer('/api/timetable', params(dayKey(1))).catch(() => null),
	]);
	// Without any answer the widget keeps what it has.
	if (!dep && !t0 && !t1) throw new Error('offline');
	const key = (d) => `${d.Line?.Name}|${d.Scheduled ?? d.Time}|${d.Stop?.Id}`;
	const live = new Map((dep?.Items ?? []).map((d) => [key(d), d]));
	const all = new Map();
	for (const d of [...(t0?.Items ?? []), ...(t1?.Items ?? [])]) all.set(key(d), { ...d, Scheduled: d.Time });
	for (const d of dep?.Items ?? []) if (!all.has(key(d))) all.set(key(d), d);
	const now = nowSec();
	// The same choices as the stop screen in the app: favorites highlighted, cancelled trips shown or not.
	// When only favorites are shown there is nothing to highlight.
	const fav = pref('Dep.HighlightFav') && !onlyFav ? favorites() : null;
	const showCancelled = pref('Dep.ShowCancelled');
	const mine = onlyFav ? favorites() : null;
	const dirs = ownDirs([...all.values()], { only, head, onlyFav });
	const items = [...all.values()]
		.filter((d) => (!mine || isFav(mine, d)) && (!dirs || dirs.has(d.Stop?.Id)))
		.filter((d) => (!lines.length || lines.includes(String(d.Line?.Name))) && (!only || d.Stop?.Id === only) && (!head || d.Headsign === head))
		.filter((d) => showCancelled || !['cancelled', 'skipped'].includes(live.get(key(d))?.Status))
		.filter((d) => !expired(live.get(key(d)) ?? { Scheduled: d.Scheduled, Status: 'scheduled' }, now))
		.map((d) => entry(d, live.get(key(d)), fav))
		.sort((a, b) => (a.E || a.S) - (b.E || b.S))
		.slice(0, max);
	const name = dep?.Stops?.[0]?.Name ?? t0?.Stops?.[0]?.Name ?? '';
	const lineNames = new Set(items.map((i) => i.L));
	return { Name: name, Route: `stop/${encodeURIComponent(ids.join(','))}${only ? `/${encodeURIComponent(only)}` : ''}`, Items: items, Lines: lineNames, Live: (dep?.Realtime ?? []).length > 0 };
}

// The timetable of one later day for a stop, kept on the phone so a widget goes on without the app.
async function dayItems(ids, date, { lines = [], only = '', head = '', onlyFav = false } = {}) {
	const r = await answer('/api/timetable', { params: { stops: ids, date } });
	const fav = favorites();
	const mark = pref('Dep.HighlightFav') && !onlyFav ? fav : null;
	const dirs = ownDirs(r.Items ?? [], { only, head, onlyFav });
	return (r.Items ?? [])
		.filter((d) => (!lines.length || lines.includes(String(d.Line?.Name))) && (!only || d.Stop?.Id === only) && (!head || d.Headsign === head) && (!onlyFav || isFav(fav, d)) && (!dirs || dirs.has(d.Stop?.Id)))
		.map((d) => entry({ ...d, Scheduled: d.Time }, null, mark))
		.sort((a, b) => a.S - b.S);
}

const DAYS = 10;
const DAYS_EVERY = 6 * 3600;
const daysAt = new Map();

// The next days of a widget, in the same shape as its data: { "20261217": { Items } } or { Stops: [{ Items }] }.
// The widget takes its next hours from them by itself, every hour.
async function buildDays(type, cfg, data, favs) {
	const keys = Array.from({ length: DAYS }, (_, i) => String(dayKey(i)));
	const list = async (ids, opts) => Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await dayItems(ids, Number(k), opts)])));
	if (type === 'favorites' || (type === 'nearby' && data.Stops)) {
		const stops = await Promise.all(data.Stops.map((s) => {
			const [ids, only = ''] = s.Route.replace(/^stop\//, '').split('/').map(decodeURIComponent);
			return list(ids.split(','), { only, onlyFav: cfg.OnlyFav });
		}));
		return Object.fromEntries(keys.map((k) => [k, { Stops: stops.map((s) => ({ Items: s[k] })) }]));
	}
	const stop = stopOf(cfg, favs);
	if (!stop) return null;
	const opts = { lines: type === 'next' ? (cfg.Line ? [cfg.Line] : []) : cfg.Lines ?? [], only: stop.Only, head: cfg.Head ?? '', onlyFav: cfg.OnlyFav };
	if (type === 'timetable') {
		const hours = await timetableHours(stop, cfg, DAYS);
		return Object.fromEntries(keys.map((k, i) => [k, { Hours: hours.Hours.filter((x) => x.D === i).map((x) => ({ ...x, D: 0 })) }]));
	}
	if (type === 'next' || type === 'departures') {
		const items = await list(stop.Ids, opts);
		return Object.fromEntries(keys.map((k) => [k, { Items: items[k] }]));
	}
	return null;
}

function journeyItems(list) {
	const seen = new Set();
	const out = [];
	for (const j of list) {
		const first = j.Legs.find((l) => l.Kind === 'ride');
		if (!first) continue;
		const key = `${j.Departure}|${first.Line?.Name}`;
		if (seen.has(key)) continue;
		seen.add(key);
		const r = resolve({ Scheduled: first.Start ?? j.Departure, Predicted: first.Realtime?.Departure, Delay: first.Realtime?.Delay, Status: first.Realtime?.Status, LiveAt: first.Realtime?.LiveAt });
		if (expired({ Scheduled: first.Start ?? j.Departure, Predicted: first.Realtime?.Departure, Status: first.Realtime?.Status, LiveAt: first.Realtime?.LiveAt })) continue;
		const rides = j.Legs.filter((l) => l.Kind === 'ride').map((l) => l.Line?.Name).filter(Boolean);
		const info = [rides.length > 1 ? rides.join(' → ') : first.From?.Platform ? `${t('Platform')} ${first.From.Platform}` : ''];
		info.push(j.Transfers ? `${j.Transfers} ${j.Transfers === 1 ? t('Transfer') : t('Transfers')}` : t('Direct'));
		if (j.Walk > 50) info.push(`${t('Walk')} ${Math.max(1, Math.round(j.Walk / 1.3 / 60))} ${t('Min')}`);
		if (j.TransferAtRisk) info.push(`⚠ ${t('TransferRisk')}`);
		if (j.Cancelled) info.push(t('Cancelled'));
		out.push({
			L: String(first.Line?.Name ?? ''),
			C: first.Line?.Color || '',
			T: first.Line?.TextColor || '#ffffff',
			H: `${hm(j.Departure)} → ${hm(j.Arrival)} · ${duration(j.Duration)}`,
			P: info.filter(Boolean).join(' · '),
			S: first.Start ?? j.Departure,
			E: r.Live ? r.At : 0,
			A: r.Live ? first.Realtime.LiveAt ?? nowSec() : 0,
			Live: r.Live ? 1 : 0,
			X: j.Cancelled ? 1 : 0,
			W: j.TransferAtRisk || j.Cancelled ? 1 : 0,
			R: first.Trip ? `trip/${first.Provider}/${encodeURIComponent(first.Trip)}/${first.FromSeq ?? ''}` : 'planner',
			B: first.Line?.Id ? `line/${first.Provider}/${encodeURIComponent(first.Line.Id)}` : '',
		});
	}
	return out.sort((x, y) => (x.E || x.S) - (y.E || y.S));
}

async function routeData(from, to) {
	const providers = usableIds(null);
	const base = nowSec();
	const runs = await Promise.all([0, 3600, 7200, 10800].map((off) => api('/api/plan', { params: { from: from.Ids[0], to: to.Ids[0], time: off ? base + off : undefined, providers, limit: 6 } }).then((r) => (r.Error === 'no-providers' ? null : r.Journeys ?? []), () => null)));
	if (runs.every((r) => !r)) throw new Error('offline');
	return { Title: `${from.Name} → ${to.Name}`, Sub: '', Route: 'planner', Items: journeyItems(runs.flatMap((r) => r ?? [])).slice(0, 30) };
}

let alertCache = { At: 0, Items: [] };

async function disruptions() {
	if (nowSec() - alertCache.At < 120) return alertCache.Items;
	const r = await api('/api/disruptions', { params: { providers: usableIds(null) } }).catch(() => null);
	if (r && (r.Items?.length || !r.Errors?.length)) alertCache = { At: nowSec(), Items: r.Items ?? [] };
	return alertCache.Items;
}

function alertText(a) {
	const op = provider(a.Provider)?.Short ?? '';
	if (a.Kind === 'cancelled') return { T: `${t('CancelledServices')}: ${a.Lines.join(', ')}`, B: [op, `${a.Count ?? a.Items?.length ?? ''}×`].filter(Boolean).join(' · ') };
	if (a.Kind === 'delayed') return { T: `${t('DelayedServices')}: ${a.Lines.join(', ')}`, B: [op, a.MaxDelay ? t('DelayMin', { n: a.MaxDelay }) : ''].filter(Boolean).join(' · ') };
	return { T: a.Header || a.Lines.join(', '), B: [op, a.Lines.join(', '), a.Start ? `${hm(a.Start)}${a.End ? '–' + hm(a.End) : ''}` : ''].filter(Boolean).join(' · ') };
}

function notesFor(lines, alerts) {
	return alerts.filter((a) => a.Kind === 'alert' && (a.Lines ?? []).some((l) => lines.has(String(l)))).slice(0, 3).map((a) => ({ ...alertText(a), R: 'disruptions' }));
}

// Widgets get ready colors. Following the system they get a light and a dark set and choose by themselves.
function lookOf(theme, s) {
	const want = theme === 'app' ? s.Theme || 'system' : theme;
	const pair = !THEMES.some((x) => x.Id === want);
	return { Light: paletteOf(pair ? 'light' : want, s.Accent), Dark: paletteOf(pair ? 'dark' : want, s.Accent) };
}

// The stop of a widget and the one direction it is limited to. Without a chosen stop: the first favorite.
function stopOf(cfg, favs) {
	if (cfg.Stop) return { ...cfg.Stop, Only: cfg.Platform ?? '', Label: cfg.PlatformLabel ?? '' };
	return favs[0] ? { Ids: favs[0].Ids, Name: favs[0].Name, Only: favOnly(favs[0]), Label: favs[0].Dir ?? '' } : null;
}

const last = new Map();
// How often the app rebuilds each widget's data (s). Widgets count down and fetch Žilina live times
// on their own, so the app only needs to refresh the list now and then.
const EVERY = { timetable: 300, route: 180, alerts: 600, favorites: 180, next: 120, departures: 180, nearby: 180 };
const LIVE_EVERY = { saver: 90, auto: 45, fast: 30 };

async function build(w, force) {
	const s = store.Get('settings');
	const favs = store.Get('favorites').Stops;
	const type = typeOf(w);
	const cfg = { ...widgetDefaults(), ...(w.Config || {}), Type: type, Clock: s.Clock ?? '24' };
	// The "Departure board" widget from the widget list starts in the board style.
	if (w.Kind === 'board' && !w.Config?.Style) cfg.Style = 'board';
	// Widgets made before they could follow the app's theme start following it.
	if (w.Config && !w.Config.V && cfg.Theme === 'auto') cfg.Theme = 'app';
	// Before version 3 a widget made from a favorite direction forgot the direction.
	if ((cfg.V ?? 0) < 3 && cfg.Stop && !cfg.Platform && !cfg.Head) {
		const own = favs.find((f) => f.Dir && f.Ids.join(',') === cfg.Stop.Ids.join(','));
		if (own) Object.assign(cfg, { Platform: favOnly(own), PlatformLabel: own.Dir });
	}
	cfg.V = 3;
	cfg.Look = lookOf(cfg.Theme, s);
	const small = w.Kind === 'next';
	const every = (EVERY[type] ?? 60) * ({ saver: 2.5, fast: 0.6 }[s.Widget?.Refresh] ?? 1);
	if (!force && nowSec() - (last.get(w.Id) ?? 0) < every) return null;
	last.set(w.Id, nowSec());
	const base = { Skew: clockOffsetSec(), BuiltAt: nowSec(), LiveEvery: LIVE_EVERY[s.Widget?.Refresh] ?? 45 };
	if (type === 'favorites') {
		// Stops that are no longer favorites drop out; when none of the chosen ones is left, all favorites show.
		const picked = pickedStops(cfg.Stops, favs);
		const chosen = picked.length ? picked : favs.slice(0, 4);
		if (!chosen.length) return { cfg, data: null };
		const stops = await Promise.all(chosen.slice(0, 6).map(async (f) => {
			const r = await stopItems(f.Ids, { max: 40, only: favOnly(f), onlyFav: cfg.OnlyFav });
			return { Title: `${f.Name}${f.Dir ? ` · ${f.Dir}` : ''}`, Route: r.Route, Items: r.Items };
		}));
		return { cfg, data: { ...base, Layout: 'groups', Title: cfg.Title || '', Sub: '', Route: '', Stops: stops, ...(cfg.OnlyFav ? { Empty: t('WidgetNoFavDep') } : {}) } };
	}
	if (type === 'alerts') {
		const fav = store.Get('favorites');
		const favLines = new Set((fav.Lines ?? []).map((l) => String(l.Name ?? '')));
		const all = await disruptions();
		if (!alertCache.At) throw new Error('offline');
		const score = (a) => ((a.Lines ?? []).some((l) => favLines.has(String(l))) ? 0 : 2) + (a.Kind === 'alert' ? 0 : 1);
		const texts = [...all].sort((a, b) => score(a) - score(b)).slice(0, 12).map((a) => ({ ...alertText(a), F: score(a) < 2 ? 1 : 0, R: `disruptions/city/${a.Provider}` }));
		return { cfg, data: { ...base, Layout: 'text', Title: cfg.Title || t('W_alerts'), Sub: '', Route: 'disruptions', Texts: texts, Empty: t('NoDisruptions') } };
	}
	if (type === 'route') {
		if (!cfg.From || !cfg.To) return { cfg, data: null };
		const layout = small ? 'big' : 'list';
		const there = { Layout: layout, ...(await routeData(cfg.From, cfg.To)) };
		if (cfg.Title) there.Title = cfg.Title;
		if (cfg.ReturnAt == null || cfg.ReturnAt === '') return { cfg, data: { ...base, ...there } };
		const back = { Layout: layout, ...(await routeData(cfg.To, cfg.From)) };
		const at = Number(cfg.ReturnAt);
		return { cfg, data: { ...base, Blocks: [{ ...there, From: 0, To: at }, { ...back, From: at, To: 24 }] } };
	}
	if (type === 'nearby') {
		const pos = lastPosition() ?? store.Get('position');
		const layout = small ? 'big' : 'groups';
		if (!pos) return { cfg, data: { ...base, Layout: small ? 'big' : 'list', Title: t('W_nearby'), Items: [], Empty: t('WidgetNoLocation') } };
		const near = await api('/api/stops/nearby', { params: { lat: pos.Lat.toFixed(5), lon: pos.Lon.toFixed(5), providers: usableIds(null), radius: 1500, departures: 0, limit: 4 } }).catch(() => null);
		const places = (near?.Places ?? []).slice(0, small ? 1 : 3);
		if (!places.length) return { cfg, data: { ...base, Layout: small ? 'big' : 'list', Title: t('W_nearby'), Items: [], Empty: t('NoResults') } };
		const stops = await Promise.all(places.map(async (p) => {
			const r = await stopItems(p.Stops, { max: 40 });
			const soon = r.Items.some((i) => (i.E || i.S) - nowSec() < 1200);
			return { Title: `${p.Name}${p.Dist != null ? ` · ${dist(p.Dist)}` : ''}`, Route: r.Route, Items: r.Items, Soon: soon, Dist: p.Dist ?? 0 };
		}));
		stops.sort((a, b) => (b.Soon - a.Soon) || a.Dist - b.Dist);
		if (layout === 'big') return { cfg, data: { ...base, Layout: 'big', Title: cfg.Title || `${t('WidgetNearYou')}: ${stops[0].Title}`, Sub: '', Route: stops[0].Route, Items: stops[0].Items } };
		return { cfg, data: { ...base, Layout: 'groups', Title: cfg.Title || t('W_nearby'), Sub: '', Route: stops[0].Route, Stops: stops.map(({ Soon, Dist, ...x }) => x) } };
	}
	const stop = stopOf(cfg, favs);
	if (!stop) return { cfg, data: null };
	if (type === 'timetable') return { cfg, data: { ...base, ...(await timetableHours(stop, cfg)) } };
	const lines = type === 'next' ? (cfg.Line ? [cfg.Line] : []) : cfg.Lines ?? [];
	const r = await stopItems(stop.Ids, { lines, only: stop.Only, head: cfg.Head ?? '', max: type === 'next' ? 40 : 300, onlyFav: cfg.OnlyFav });
	const sub = [lines.join(', '), cfg.Head ? `→ ${cfg.Head}` : stop.Label].filter(Boolean).join(' · ');
	const title = cfg.Title || (type === 'next' && cfg.Line ? `${cfg.Line} · ${stop.Name || r.Name}` : stop.Name || r.Name);
	const notes = type === 'departures' ? notesFor(r.Lines, await disruptions()) : [];
	return { cfg, data: { ...base, Layout: type === 'next' || small ? 'big' : 'list', Title: title, Sub: sub, Route: r.Route, Items: r.Items, Notes: notes, ...(cfg.OnlyFav ? { Empty: t('WidgetNoFavDep') } : {}) } };
}

// Today's and tomorrow's departures of a stop by hour, like the timetable at the stop.
async function timetableHours(stop, cfg, span = 2) {
	const lines = cfg.Lines ?? [];
	let answers = 0;
	const days = await Promise.all(Array.from({ length: span }, (_, d) => d).map((d) => answer('/api/timetable', { params: { stops: stop.Ids, date: dayKey(d) } }).then((r) => (answers++, r), () => null)));
	if (!answers) throw new Error('offline');
	const hourOf = (sec) => new Date(sec * 1000).toLocaleTimeString('en-GB', { timeZone: 'Europe/Bratislava', hour: '2-digit', minute: '2-digit', hour12: false }).split(':');
	const order = new Map(Array.from({ length: span + 1 }, (_, d) => [dayKey(d), d]));
	const out = new Map();
	const shown = new Set();
	for (const [d, r] of days.entries()) {
		for (const x of r?.Items ?? []) {
			if (lines.length && !lines.includes(String(x.Line?.Name))) continue;
			if (stop.Only && x.Stop?.Id !== stop.Only) continue;
			if (cfg.Head && x.Headsign !== cfg.Head) continue;
			const day = order.get(Number(new Date(x.Time * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' }).replaceAll('-', ''))) ?? span;
			if (x.Time < nowSec() - 60) continue;
			const [h, m] = hourOf(x.Time);
			const k = `${day}|${h}`;
			if (!out.has(k)) out.set(k, { H: h, D: day, list: [] });
			const id = `${x.Time}|${x.Line?.Name}|${x.Stop?.Id}`;
			if (shown.has(id)) continue;
			shown.add(id);
			out.get(k).list.push({ m, line: String(x.Line?.Name ?? '') });
		}
	}
	const multi = new Set([...out.values()].flatMap((o) => o.list.map((x) => x.line))).size > 1;
	const hours = [...out.values()].sort((a, b) => a.D - b.D || a.H.localeCompare(b.H)).map((o) => ({
		H: o.H,
		D: o.D,
		M: o.list.sort((a, b) => a.m.localeCompare(b.m)).map((x) => (multi ? `${x.m}·${x.line}` : x.m)).join('  '),
	}));
	const name = stop.Name || days[0]?.Stops?.[0]?.Name || '';
	const sub = [lines.join(', '), cfg.Head ? `→ ${cfg.Head}` : stop.Label].filter(Boolean).join(' · ');
	return { Layout: 'grid', Title: cfg.Title || name, Sub: sub, Route: `timetable/${encodeURIComponent(stop.Ids.join(','))}`, Hours: hours };
}

let queue = Promise.resolve();
let waiting = false;
let urgent = 0;

async function saveOne(w, own) {
	const built = await build(w, own);
	if (!built || (!own && urgent)) return;
	const type = typeOf({ ...w, Config: built.cfg });
	let days = null;
	if (built.data && (own || nowSec() - (daysAt.get(w.Id) ?? 0) > DAYS_EVERY)) {
		days = await buildDays(type, built.cfg, built.data, store.Get('favorites').Stops).catch(() => null);
		if (days) daysAt.set(w.Id, nowSec());
	}
	if (!own && urgent) return;
	// Stored days of the old settings must not outlive them.
	await core().invoke('widget_save', { id: w.Id, config: built.cfg, data: built.data, days: days ?? (own ? {} : null) });
}

async function run(only) {
	const list = (await listWidgets()).filter((w) => !only || w.Id === only.Id);
	for (const w of list) {
		if (!only && urgent) break;
		if (only) await saveOne({ ...w, Config: only.Config }, true);
		else {
			await saveOne(w, false).catch(() => last.delete(w.Id));
		}
	}
	if (list.length) await core().invoke('widget_refresh');
}

// One run at a time. Saved settings go first, and a refresh that started with the old ones gives way.
export async function syncWidgets() {
	if (waiting || !widgetsSupported()) return;
	waiting = true;
	queue = queue.then(() => {
		waiting = false;
		return run(null);
	}).catch(() => {});
	await queue;
}

export async function saveWidget(w, config) {
	if (!widgetsSupported()) return;
	urgent++;
	const job = queue.then(() => run({ Id: w.Id, Config: { ...structuredClone(config), V: 3 } })).finally(() => {
		urgent--;
		last.clear();
		last.set(w.Id, nowSec());
	});
	queue = job.catch(() => {});
	await job;
}

async function pending(go) {
	const p = await core().invoke('widget_pending').catch(() => null);
	if (!p) return;
	if (p.Edit != null) go(`widget/${p.Edit}`);
	else if (p.Open) go(p.Open);
	else if (p.Refresh) {
		last.clear();
		syncWidgets();
	}
}

export function startWidgets(go) {
	if (!widgetsSupported()) return;
	pending(go);
	syncWidgets();
	const colors = (v) => `${v.Theme}|${v.Accent}|${v.Widget?.Theme}`;
	let shown = colors(store.Get('settings'));
	store.On('settings', (v) => {
		if (colors(v) === shown) return;
		shown = colors(v);
		last.clear();
		setTimeout(() => syncWidgets(), 400);
	});
	// A changed favorite reaches the widgets at once, with the days kept on the phone.
	let favTimer = 0;
	store.On('favorites', () => {
		clearTimeout(favTimer);
		favTimer = setTimeout(() => {
			last.clear();
			daysAt.clear();
			syncWidgets();
		}, 700);
	});
	setInterval(() => document.visibilityState === 'visible' && syncWidgets(), 60000);
	addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') pending(go);
		syncWidgets();
	});
	onClock((reason) => {
		if (reason === 'clock') last.clear();
		syncWidgets();
	});
}
