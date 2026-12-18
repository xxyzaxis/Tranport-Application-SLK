import { h, patch } from '../core/dom.js';
import { api, debug, inBrowser, setDebug } from '../core/api.js';
import { store } from '../core/store.js';

let panel = null;
let timer = 0;
let status = [];
let filter = 'all';
let paused = false;

function ago(ms) {
	const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
	return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}`;
}

function clock(ms) {
	const d = new Date(ms);
	return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function shortUrl(u) {
	try {
		const x = new URL(u, location.origin);
		const q = [...x.searchParams].map(([k, v]) => `${k}=${v.length > 40 ? v.slice(0, 40) + '…' : v}`).join('&');
		return (x.origin === location.origin ? '' : x.host) + x.pathname + (q ? '?' + q : '');
	} catch {
		return u;
	}
}

function rtLine(name, r) {
	if (!r) return null;
	const state = r.Error ? `error: ${r.Error}` : r.Ok ? `ok, fetched ${r.FetchedAt ? ago(r.FetchedAt * 1000) : '?'} ago` : r.Active ? 'waiting for first answer' : 'idle (nobody looking)';
	return h('div', { class: r.Error ? 'dbg-bad' : r.Ok ? 'dbg-ok' : 'dbg-dim' }, `  ${name}: ${state}`);
}

function render() {
	if (!panel) return;
	const v = debug.Vehicles;
	const rows = debug.Log.filter((e) => filter === 'all' || (filter === 'errors' ? e.Errors?.length || e.Status >= 400 || e.Status === 0 : e.Kind === filter)).slice(0, 150);
	patch(panel,
		h('div', { class: 'dbg-head' },
			h('b', null, `Debug · ${inBrowser ? 'engine in this browser' : 'server'}`),
			h('select', { onchange: (e) => { filter = e.target.value; render(); } }, ['all', 'api', 'upstream', 'memory', 'errors'].map((k) => h('option', { value: k, selected: k === filter }, k))),
			h('button', { onclick: () => { paused = !paused; render(); } }, paused ? 'Resume' : 'Pause'),
			h('button', { onclick: () => { debug.Log.length = 0; render(); } }, 'Clear'),
			h('button', { onclick: () => navigator.clipboard?.writeText(JSON.stringify({ Status: status, Vehicles: debug.Vehicles, Log: debug.Log }, null, 1)) }, 'Copy'),
			h('button', { onclick: () => panel.classList.toggle('min') }, '–'),
			h('button', { onclick: () => store.Update('settings', (x) => { x.Debug = false; }) }, '×'),
		),
		h('div', { class: 'dbg-body' },
			h('div', { class: 'dbg-sec' },
				h('div', { class: 'dbg-title' }, 'Operators'),
				status.length ? status.map((p) => h('div', null,
					h('div', { class: p.Error ? 'dbg-bad' : '' }, `${p.Id}: ${p.State}${p.Stale ? ' (old copy)' : ''}${p.ValidFrom ? ` · timetable ${p.ValidFrom}–${p.ValidTo}` : ''}${p.Error ? ` · ${p.Error}` : ''}`),
					rtLine('live positions', p.Realtime?.VehiclePositions),
					rtLine('live delays', p.Realtime?.TripUpdates),
					rtLine('alerts', p.Realtime?.Alerts),
				)) : h('div', { class: 'dbg-dim' }, 'loading…'),
			),
			h('div', { class: 'dbg-sec' },
				h('div', { class: 'dbg-title' }, 'On the map'),
				v ? h('div', null,
					h('div', { class: 'dbg-dim' }, `last update ${ago(v.At)} ago · operators with live GPS: ${v.Live.join(', ') || 'none'}`),
					Object.entries(v.By).map(([p, c]) => h('div', null, `${p}: ${c.live} live GPS, ${c.estimated} estimated from timetable${c.scheduled ? `, ${c.scheduled} scheduled` : ''}`)),
					h('div', { class: 'dbg-dim' }, 'Estimated = no GPS for that trip; shown only for operators without live GPS or while live data is still loading.'),
				) : h('div', { class: 'dbg-dim' }, 'no vehicle request yet'),
			),
			h('div', { class: 'dbg-sec' },
				h('div', { class: 'dbg-title' }, `Requests (${debug.Log.length})`),
				rows.map((e) => h('div', { class: `dbg-row ${e.Errors?.length || e.Status >= 400 || e.Status === 0 ? 'dbg-bad' : ''}` },
					h('span', { class: 'dbg-dim' }, clock(e.At)),
					h('span', { class: `dbg-kind k-${e.Kind}` }, e.Kind),
					h('span', null, `${e.Status || 'ERR'} ${e.Ms}ms`),
					h('span', { class: 'dbg-url' }, shortUrl(e.Url)),
					e.Note ? h('span', { class: 'dbg-note' }, e.Note) : null,
					e.Errors?.length ? h('span', { class: 'dbg-err' }, e.Errors.join(' | ')) : null,
				)),
			),
		),
	);
}

let lastNote = Date.now() - 120000;

async function poll() {
	const s = store.Get('settings');
	status = await api('/api/status', { params: { providers: s.Providers }, quiet: true }).catch(() => status);
	if (!inBrowser) {
		const d = await api('/api/debug', { params: { since: lastNote }, quiet: true }).catch(() => null);
		if (d?.Upstream?.length) {
			for (const n of d.Upstream) {
				debug.Log.push({ Kind: 'upstream', ...n });
				lastNote = Math.max(lastNote, n.At);
			}
			debug.Log.sort((a, b) => b.At - a.At);
			if (debug.Log.length > 400) debug.Log.length = 400;
		}
	}
	if (!paused) render();
}

function onLog() {
	if (!paused) render();
}

export function applyDebug() {
	const on = !!store.Get('settings').Debug;
	if (on === !!panel) return;
	setDebug(on);
	if (on) {
		panel = h('div', { class: 'dbg', role: 'log', 'aria-label': 'Debug' });
		document.body.append(panel);
		addEventListener('debug', onLog);
		poll();
		timer = setInterval(poll, 4000);
		render();
	} else {
		removeEventListener('debug', onLog);
		clearInterval(timer);
		panel.remove();
		panel = null;
	}
}
