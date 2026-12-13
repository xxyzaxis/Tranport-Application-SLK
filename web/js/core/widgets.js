import { api } from './api.js';
import { store } from './store.js';
import { t } from './i18n.js';
import { nowSec } from './format.js';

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

export function widgetName(kind) {
	return t(kind === 'next' ? 'W_next' : kind === 'favorites' ? 'W_favorites' : 'W_departures');
}

export function dayKey(offset = 0) {
	return Number(new Date((nowSec() + offset * 86400) * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' }).replaceAll('-', ''));
}

export const favKey = (f) => f.Ids.join(',');

function entry(d, live) {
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
		R: d.Trip ? `trip/${d.Provider}/${encodeURIComponent(d.Trip)}/${d.Seq ?? ''}` : '',
	};
}

export async function stopItems(ids, { lines = [], only = '', max = 60 } = {}) {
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
	const items = [...all.values()]
		.filter((d) => (!lines.length || lines.includes(String(d.Line?.Name))) && (!only || d.Stop?.Id === only))
		.map((d) => entry(d, live.get(key(d))))
		.filter((e) => (e.E || e.S) >= now)
		.sort((a, b) => (a.E || a.S) - (b.E || b.S))
		.slice(0, max);
	const name = dep?.Stops?.[0]?.Name ?? t0?.Stops?.[0]?.Name ?? '';
	return { Name: name, Route: `stop/${encodeURIComponent(ids.join(','))}`, Items: items };
}

async function build(w) {
	const s = store.Get('settings');
	const favs = store.Get('favorites').Stops;
	const cfg = { Theme: 'auto', Opacity: 100, Time: 'both', ...(w.Config || {}), Clock: s.Clock ?? '24' };
	if (w.Kind === 'favorites') {
		const chosen = cfg.Stops?.length ? cfg.Stops.map((k) => favs.find((f) => favKey(f) === k)).filter(Boolean) : favs.slice(0, 4);
		if (!chosen.length) return { cfg, data: null };
		const stops = await Promise.all(chosen.slice(0, 6).map(async (f) => {
			const r = await stopItems(f.Ids, { max: 8 });
			return { Title: f.Name, Route: r.Route, Items: r.Items };
		}));
		return { cfg, data: { Title: cfg.Title || '', Sub: '', Route: '', Stops: stops } };
	}
	const stop = cfg.Stop ?? (favs[0] ? { Ids: favs[0].Ids, Name: favs[0].Name } : null);
	if (!stop) return { cfg, data: null };
	const r = await stopItems(stop.Ids, { lines: cfg.Lines ?? [], only: cfg.Platform ?? '', max: w.Kind === 'next' ? 6 : 60 });
	const sub = [cfg.Lines?.length ? cfg.Lines.join(', ') : '', cfg.PlatformLabel || ''].filter(Boolean).join(' · ');
	return { cfg, data: { Title: cfg.Title || stop.Name || r.Name, Sub: sub, Route: r.Route, Items: r.Items } };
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
			const { cfg, data } = await build(w);
			await core().invoke('widget_save', { id: w.Id, config: cfg, data });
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
