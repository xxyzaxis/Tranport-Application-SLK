import { api } from './api.js';
import { store } from './store.js';
import { t } from './i18n.js';
import { nowSec, hm, duration } from './format.js';
import { usableIds } from './catalog.js';
import { lastPosition } from './location.js';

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

export const TYPES = ['next', 'departures', 'route', 'nearby', 'favorites', 'alerts'];

const TYPE_LABEL = { next: 'W_next', departures: 'W_departures', route: 'W_route', nearby: 'W_nearby', favorites: 'W_favorites', alerts: 'W_alerts' };

export function typeOf(w) {
	return w.Config?.Type ?? (w.Kind === 'next' ? 'next' : w.Kind === 'favorites' ? 'favorites' : 'departures');
}

export function widgetName(type) {
	return t(TYPE_LABEL[type] ?? 'W_departures');
}

export function dayKey(offset = 0) {
	return Number(new Date((nowSec() + offset * 86400) * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' }).replaceAll('-', ''));
}

export const favKey = (f) => f.Ids.join(',');

function favorites() {
	const f = store.Get('favorites');
	return { Lines: new Set((f.Lines ?? []).map((l) => `${l.Provider}|${l.Id}`)), Trips: new Set((f.Trips ?? []).map((x) => `${x.Provider}|${x.TripId}`)) };
}

const isFav = (fav, d) => fav.Lines.has(`${d.Provider}|${d.Line?.Id}`) || fav.Trips.has(`${d.Provider}|${String(d.Trip ?? '').split('@')[0]}`);

function entry(d, live, fav) {
	const predicted = live?.Status === 'live' && live.Predicted ? live.Predicted : 0;
	return {
		L: String(d.Line?.Name ?? ''),
		C: d.Line?.Color || '',
		T: d.Line?.TextColor || '#ffffff',
		H: d.Headsign || '',
		P: d.Stop?.Platform ? `${t('Platform')} ${d.Stop.Platform}` : '',
		S: d.Scheduled ?? d.Time,
		E: predicted,
		Live: predicted ? 1 : 0,
		F: fav && isFav(fav, d) ? 1 : 0,
		M: d.Provider === 'dpmz' && d.Start ? `dpmz|${String(d.Line?.Name ?? '').trim()}|${d.Start}` : '',
		R: d.Trip ? `trip/${d.Provider}/${encodeURIComponent(d.Trip)}/${d.Seq ?? ''}` : '',
	};
}

export async function stopItems(ids, { lines = [], only = '', head = '', max = 60 } = {}) {
	const params = (date) => ({ params: { stops: ids, date } });
	const [dep, t0, t1] = await Promise.all([
		api('/api/departures', { params: { stops: ids, limit: 40, mode: 'dep', window: 3 * 3600 } }).catch(() => null),
		api('/api/timetable', params(dayKey(0))).catch(() => null),
		api('/api/timetable', params(dayKey(1))).catch(() => null),
	]);
	const key = (d) => `${d.Line?.Name}|${d.Scheduled ?? d.Time}|${d.Stop?.Id}`;
	const live = new Map((dep?.Items ?? []).map((d) => [key(d), d]));
	const all = new Map();
	for (const d of [...(t0?.Items ?? []), ...(t1?.Items ?? [])]) all.set(key(d), { ...d, Scheduled: d.Time });
	for (const d of dep?.Items ?? []) if (!all.has(key(d))) all.set(key(d), d);
	const now = nowSec() - 60;
	const fav = favorites();
	const items = [...all.values()]
		.filter((d) => (!lines.length || lines.includes(String(d.Line?.Name))) && (!only || d.Stop?.Id === only) && (!head || d.Headsign === head))
		.map((d) => entry(d, live.get(key(d)), fav))
		.filter((e) => (e.E || e.S) >= now)
		.sort((a, b) => (a.E || a.S) - (b.E || b.S))
		.slice(0, max);
	const name = dep?.Stops?.[0]?.Name ?? t0?.Stops?.[0]?.Name ?? '';
	return { Name: name, Route: `stop/${encodeURIComponent(ids.join(','))}`, Items: items };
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
		const live = first.Realtime?.Status === 'live' && first.Realtime.Departure ? first.Realtime.Departure : 0;
		const rides = j.Legs.filter((l) => l.Kind === 'ride').map((l) => l.Line?.Name).filter(Boolean);
		out.push({
			L: String(first.Line?.Name ?? ''),
			C: first.Line?.Color || '',
			T: first.Line?.TextColor || '#ffffff',
			H: `${hm(j.Departure)} → ${hm(j.Arrival)} · ${duration(j.Duration)}`,
			P: rides.length > 1 ? rides.join(' → ') : first.From?.Platform ? `${t('Platform')} ${first.From.Platform}` : '',
			S: first.Start ?? j.Departure,
			E: live,
			Live: live ? 1 : 0,
			R: 'planner',
		});
	}
	return out.sort((x, y) => (x.E || x.S) - (y.E || y.S));
}

async function routeData(from, to) {
	const providers = usableIds(null);
	const base = nowSec();
	const runs = await Promise.all([0, 3600, 7200, 10800].map((off) => api('/api/plan', { params: { from: from.Ids[0], to: to.Ids[0], time: off ? base + off : undefined, providers, limit: 6 } }).then((r) => r.Journeys ?? [], () => [])));
	return { Title: `${from.Name} → ${to.Name}`, Sub: '', Route: 'planner', Items: journeyItems(runs.flat()).filter((i) => (i.E || i.S) >= nowSec() - 60).slice(0, 30) };
}

const last = new Map();
const EVERY = { route: 300, alerts: 300, favorites: 60, next: 60, departures: 60, nearby: 60 };

async function build(w, force) {
	const s = store.Get('settings');
	const favs = store.Get('favorites').Stops;
	const type = typeOf(w);
	const cfg = { Theme: 'auto', Opacity: 100, Time: 'both', ...(w.Config || {}), Type: type, Clock: s.Clock ?? '24' };
	const small = w.Kind === 'next';
	if (!force && nowSec() - (last.get(w.Id) ?? 0) < (EVERY[type] ?? 60)) return null;
	last.set(w.Id, nowSec());
	if (type === 'favorites') {
		const chosen = cfg.Stops?.length ? cfg.Stops.map((k) => favs.find((f) => favKey(f) === k)).filter(Boolean) : favs.slice(0, 4);
		if (!chosen.length) return { cfg, data: null };
		const stops = await Promise.all(chosen.slice(0, 6).map(async (f) => {
			const r = await stopItems(f.Ids, { max: 8 });
			return { Title: f.Name, Route: r.Route, Items: r.Items };
		}));
		return { cfg, data: { Layout: 'groups', Title: cfg.Title || '', Sub: '', Route: '', Stops: stops } };
	}
	if (type === 'alerts') {
		const r = await api('/api/disruptions', { params: { providers: usableIds(null) } }).catch(() => null);
		const alerts = (r?.Items ?? []).filter((x) => x.Kind === 'alert');
		const texts = alerts.slice(0, 10).map((a) => ({ T: a.Header || a.Lines.join(', '), B: [a.Lines.join(', '), a.Start ? `${hm(a.Start)}${a.End ? '–' + hm(a.End) : ''}` : ''].filter(Boolean).join(' · '), R: 'disruptions' }));
		return { cfg, data: { Layout: 'text', Title: cfg.Title || t('W_alerts'), Sub: '', Route: 'disruptions', Texts: texts, Empty: t('NoDisruptions') } };
	}
	if (type === 'route') {
		if (!cfg.From || !cfg.To) return { cfg, data: null };
		const layout = small ? 'big' : 'list';
		const there = { Layout: layout, ...(await routeData(cfg.From, cfg.To)) };
		if (cfg.Title) there.Title = cfg.Title;
		if (cfg.ReturnAt == null || cfg.ReturnAt === '') return { cfg, data: there };
		const back = { Layout: layout, ...(await routeData(cfg.To, cfg.From)) };
		const at = Number(cfg.ReturnAt);
		return { cfg, data: { Blocks: [{ ...there, From: 0, To: at }, { ...back, From: at, To: 24 }] } };
	}
	if (type === 'nearby') {
		const pos = lastPosition() ?? store.Get('position');
		if (!pos) return { cfg, data: { Layout: small ? 'big' : 'list', Title: t('W_nearby'), Items: [], Empty: t('WidgetNoLocation') } };
		const near = await api('/api/stops/nearby', { params: { lat: pos.Lat.toFixed(5), lon: pos.Lon.toFixed(5), providers: usableIds(null), radius: 1500, departures: 0, limit: 1 } }).catch(() => null);
		const place = near?.Places?.[0];
		if (!place) return { cfg, data: { Layout: small ? 'big' : 'list', Title: t('W_nearby'), Items: [], Empty: t('NoResults') } };
		const r = await stopItems(place.Stops, { max: small ? 6 : 60 });
		return { cfg, data: { Layout: small ? 'big' : 'list', Title: cfg.Title || `${t('WidgetNearYou')}: ${place.Name}`, Sub: '', Route: r.Route, Items: r.Items } };
	}
	const stop = cfg.Stop ?? (favs[0] ? { Ids: favs[0].Ids, Name: favs[0].Name } : null);
	if (!stop) return { cfg, data: null };
	const lines = type === 'next' ? (cfg.Line ? [cfg.Line] : []) : cfg.Lines ?? [];
	const r = await stopItems(stop.Ids, { lines, only: cfg.Platform ?? '', head: cfg.Head ?? '', max: type === 'next' ? 6 : 60 });
	const sub = [lines.join(', '), cfg.Head ? `→ ${cfg.Head}` : cfg.PlatformLabel || ''].filter(Boolean).join(' · ');
	const title = cfg.Title || (type === 'next' && cfg.Line ? `${cfg.Line} · ${stop.Name || r.Name}` : stop.Name || r.Name);
	return { cfg, data: { Layout: type === 'next' || small ? 'big' : 'list', Title: title, Sub: sub, Route: r.Route, Items: r.Items } };
}

let busy = false;

export async function syncWidgets(only = null) {
	if (busy || !widgetsSupported()) return;
	busy = true;
	try {
		const list = (await listWidgets()).filter((w) => !only || w.Id === only.Id);
		if (!list.length) return;
		for (const w0 of list) {
			const w = only && only.Id === w0.Id ? { ...w0, Config: only.Config } : w0;
			const built = await build(w, !!only);
			if (!built) continue;
			await core().invoke('widget_save', { id: w.Id, config: built.cfg, data: built.data });
		}
		await core().invoke('widget_refresh');
	} catch {
	} finally {
		busy = false;
	}
}

export async function saveWidget(w, config) {
	if (busy) await new Promise((r) => setTimeout(r, 1500));
	busy = false;
	await syncWidgets({ Id: w.Id, Config: config });
}

async function pending(go) {
	const p = await core().invoke('widget_pending').catch(() => null);
	if (!p) return;
	if (p.Edit != null) go(`widget/${p.Edit}`);
	else if (p.Open) go(p.Open);
	else if (p.Refresh) syncWidgets();
}

export function startWidgets(go) {
	if (!widgetsSupported()) return;
	pending(go);
	syncWidgets();
	setInterval(() => document.visibilityState === 'visible' && syncWidgets(), 60000);
	addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') pending(go);
		syncWidgets();
	});
}
