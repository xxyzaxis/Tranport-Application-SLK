import { SCHEMA, clean } from '/js/core/remote.js';
import { RELEASE_REPO } from '/js/core/version.js';

const app = document.getElementById('app');
const KEY = 'sp.admin';
const FILES = { 'Spoje-Android.apk': 'Android', 'Spoje-Windows.exe': 'Windows' };
const NAMES = { web: 'Website', windows: 'Windows app', android: 'Android app', '??': 'Unknown', '?': 'Other' };
const ALL = SCHEMA.flatMap((g) => g.items);
const n0 = new Intl.NumberFormat('en-US');
const region = new Intl.DisplayNames(['en'], { type: 'region' });
let key = localStorage.getItem(KEY) ?? '';
let stats = null;
let releases = null;
let sources = null;
let tab = 'overview';
let metric = 'devices';
let span = 30;
let saved = { Rev: 0, Values: {} };
let draft = {};
let frame = null;
let started = false;
let failed = false;

if (location.hash.startsWith('#key=')) {
	key = decodeURIComponent(location.hash.slice(5));
	history.replaceState(null, '', location.pathname);
}

function h(tag, props, ...kids) {
	const svg = ['svg', 'g', 'rect', 'line', 'text', 'path'].includes(tag);
	const el = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
	for (const [k, v] of Object.entries(props ?? {})) {
		if (v === null || v === undefined || v === false) continue;
		if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
		else if (k in el && !svg && k !== 'list' && typeof v !== 'string') el[k] = v;
		else el.setAttribute(k, v === true ? '' : v);
	}
	el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false).map((x) => (x instanceof Node ? x : String(x))));
	return el;
}

async function call(path, init = {}) {
	const r = await fetch(`/hub/admin/${path}`, { ...init, headers: { 'x-admin': key } });
	if (r.status === 403) throw new Error('key');
	if (!r.ok && r.status !== 409) throw new Error(`HTTP ${r.status}`);
	return { status: r.status, body: await r.json() };
}

function login(wrong) {
	started = false;
	const input = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Admin key', placeholder: 'Admin key' });
	app.replaceChildren(h('form', { class: 'login card', onsubmit: (e) => {
		e.preventDefault();
		key = input.value.trim();
		start();
	} }, h('h1', null, 'Spoje admin'), input, wrong ? h('div', { class: 'no', role: 'alert' }, 'That key is not right.') : null, h('button', { class: 'btn p' }, 'Sign in')));
	input.focus();
}

async function start() {
	if (!key) return login(false);
	try {
		stats = (await call('stats')).body;
	} catch (e) {
		if (e.message === 'key') return login(true);
		return app.replaceChildren(h('div', { class: 'login card' }, h('h1', null, 'Cannot reach the server'), h('button', { class: 'btn p', onclick: start }, 'Try again')));
	}
	localStorage.setItem(KEY, key);
	saved = stats.Config;
	draft = { ...clean(saved.Values) };
	started = true;
	render();
	loadReleases();
	loadSources();
}

async function refresh() {
	if (!started || document.visibilityState !== 'visible') return;
	try {
		stats = (await call('stats')).body;
		failed = false;
	} catch (e) {
		if (e.message === 'key') return login(true);
		failed = true;
	}
	if (tab === 'overview' && !document.querySelector('.tip') && !document.querySelector('details[open]')) render();
	else status();
}

async function loadReleases() {
	try {
		const r = await fetch(`https://api.github.com/repos/${RELEASE_REPO}/releases?per_page=100`);
		if (!r.ok) throw new Error();
		releases = (await r.json()).filter((x) => !x.draft).map((x) => ({ Tag: x.tag_name, At: x.published_at, Files: x.assets.filter((a) => /\.(exe|apk)$/.test(a.name)).map((a) => ({ Name: a.name, N: a.download_count })) }));
	} catch {
		releases = 'failed';
	}
	if (tab === 'overview') render();
}

async function loadSources() {
	const list = [['DPMŽ live (MyBus)', '/up/mybus/Home/GetDispatcherMessages'], ['Trains live (jbb.ghsq.de)', '/up/jbb/gtfs/zsr/VehiclePositions'], ['Website files', '/app/files.json']];
	sources = await Promise.all(list.map(async ([name, url]) => {
		const t = performance.now();
		try {
			const r = await fetch(url, { signal: AbortSignal.timeout(15000), cache: 'no-store' });
			return { name, ok: r.ok, note: r.ok ? `${Math.round(performance.now() - t)} ms` : `HTTP ${r.status}` };
		} catch {
			return { name, ok: false, note: 'no answer' };
		}
	}));
	if (tab === 'overview') render();
}

const total = (f) => (Array.isArray(releases) ? releases.flatMap((r) => r.Files).filter((x) => f.test(x.Name)).reduce((a, x) => a + x.N, 0) : null);
const show = (n) => (n === null ? '–' : n0.format(n));

function dayList(n) {
	const base = Date.parse(`${stats.Today}T12:00:00Z`);
	return Array.from({ length: n }, (_, i) => new Date(base - (n - 1 - i) * 86400000).toISOString().slice(0, 10));
}

const files = (day) => Object.entries(stats.Days[day] ?? {}).filter(([k]) => k.startsWith('file:')).reduce((a, [, v]) => a + v, 0);
const value = (day, m) => (m === 'files' ? files(day) : stats.Days[day]?.[m] ?? 0);

function chart(points, what) {
	const W = Math.max(280, app.clientWidth - parseFloat(getComputedStyle(app).paddingLeft) * 2 - 34), H = 190, L = 34, B = 22, T = 8;
	const peak = Math.max(1, ...points.map((p) => p.v));
	const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 50000].find((x) => peak / x <= 4) ?? Math.ceil(peak / 4);
	const top = Math.ceil(peak / step) * step;
	const y = (v) => T + (H - T - B) * (1 - v / top);
	const w = (W - L) / points.length;
	const box = h('div', { class: 'plot' });
	const tip = (p, i) => {
		box.querySelector('.tip')?.remove();
		const scale = box.clientWidth / W;
		box.append(h('div', { class: 'tip', style: `left:${Math.max(70, Math.min(box.clientWidth - 70, (L + (i + .5) * w) * scale))}px;top:${y(p.v) - 6}px` }, `${p.name}: ${n0.format(p.v)} ${what}`));
	};
	const off = () => box.querySelector('.tip')?.remove();
	const every = Math.ceil(points.length / Math.max(3, Math.floor(W / 90)));
	box.append(h('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${what} chart, values in the table below` },
		Array.from({ length: top / step + 1 }, (_, i) => i * step).map((v) => [h('line', { class: 'g', x1: L, x2: W, y1: y(v), y2: y(v) }), h('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, n0.format(v))]),
		points.map((p, i) => {
			const bw = Math.min(24, w - 2), x = L + i * w + (w - bw) / 2, r = Math.min(4, bw / 2, H - B - y(p.v));
			return h('g', { class: 'h', onmouseenter: () => tip(p, i), onmouseleave: off, onclick: () => tip(p, i) },
				h('rect', { x: L + i * w, y: 0, width: w, height: H - B, fill: 'transparent' }),
				p.v > 0 ? h('path', { class: 'b', d: `M${x},${y(0)}V${y(p.v) + r}q0,${-r} ${r},${-r}H${x + bw - r}q${r},0 ${r},${r}V${y(0)}Z` }) : null,
				(points.length - 1 - i) % every === 0 ? h('text', { x: L + (i + .5) * w, y: H - 5, 'text-anchor': i === points.length - 1 ? 'end' : 'middle' }, p.tick) : null);
		})));
	return [box, h('details', null, h('summary', null, 'Show as table'), h('div', null, h('table', null, h('tbody', null, points.toReversed().map((p) => h('tr', null, h('td', null, p.name), h('td', null, n0.format(p.v)))))))) ];
}

function bars(prefix) {
	const sum = {};
	for (const d of dayList(span)) for (const [k, v] of Object.entries(stats.Days[d] ?? {})) if (k.startsWith(prefix)) sum[k.slice(prefix.length)] = (sum[k.slice(prefix.length)] ?? 0) + v;
	const list = Object.entries(sum).sort((a, b) => b[1] - a[1]).slice(0, 8);
	if (!list.length) return h('div', { class: 'muted' }, 'Nothing counted yet.');
	const label = (k) => NAMES[k] ?? (prefix === 'country:' ? region.of(k) : k);
	return h('div', { class: 'bars' }, list.map(([k, v]) => h('div', null, h('span', null, label(k)), h('i', { style: `width:${v / list[0][1] * 100}%` }), h('b', null, n0.format(v)))));
}

function seg(options, current, pick, small) {
	return h('div', { class: `seg${small ? ' s' : ''}` }, options.map(([id, label]) => h('button', { type: 'button', 'aria-pressed': id === current ? 'true' : 'false', onclick: () => pick(id) }, label)));
}

function overview() {
	const on = stats.Online, today = stats.Days[stats.Today] ?? {};
	const tile = (k, v, d) => h('div', { class: 'card tile' }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v), h('div', { class: 'd' }, d));
	const day = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
	const hours = new Map(stats.Hours.map((x) => [x.hour, x.peak]));
	const hourNow = Math.floor(stats.Now / 3600000);
	const win = total(/\.exe$/), droid = total(/\.apk$/);
	const metrics = [['devices', 'Devices'], ['visits', 'Visits'], ['files', 'Downloads']];
	return [
		h('div', { class: 'tiles' },
			tile('Online now', n0.format(on.Total), ['web', 'windows', 'android'].filter((p) => on.Platforms[p]).map((p) => `${NAMES[p]} ${on.Platforms[p]}`).join(' · ') || 'Nobody right now'),
			tile('Devices today', n0.format(today.devices ?? 0), `Most at once today: ${today.peak ?? 0}`),
			tile('Visits today', n0.format(today.visits ?? 0), `${n0.format(stats.Totals.visits ?? 0)} since counting began`),
			tile('Windows downloads', show(win), 'All versions, from GitHub'),
			tile('Android downloads', show(droid), 'All versions, from GitHub')),
		h('div', { class: 'card', style: 'margin-bottom:12px' },
			h('div', { class: 'row' }, seg(metrics, metric, (m) => { metric = m; render(); }, true), seg([[7, '7 days'], [30, '30 days'], [90, '90 days']], span, (x) => { span = x; render(); }, true)),
			h('h2', null, `${metrics.find(([m]) => m === metric)[1]} per day`),
			chart(dayList(span).map((d) => ({ v: value(d, metric), name: day(d), tick: day(d) })), metrics.find(([m]) => m === metric)[1].toLowerCase()),
			metric === 'files' ? h('p', { class: 'muted' }, 'Downloads started from this website. The totals above also include downloads straight from GitHub.') : null),
		h('div', { class: 'card', style: 'margin-bottom:12px' }, h('h2', null, 'Most people online at once, last 48 hours'),
			chart(Array.from({ length: 48 }, (_, i) => {
				const hr = hourNow - 47 + i, d = new Date(hr * 3600000);
				return { v: hours.get(hr) ?? 0, name: d.toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' }), tick: `${d.getHours()}:00` };
			}), 'online')),
		h('div', { class: 'two' }, [['Where they use it', 'platform:'], ['Countries', 'country:'], ['App versions', 'version:']].map(([name, p]) => h('div', { class: 'card' }, h('h2', null, name), bars(p), h('p', { class: 'muted' }, `Devices counted once per day, last ${span} days`)))),
		h('div', { class: 'two' },
			h('div', { class: 'card' }, h('h2', null, 'Downloads by version'),
				releases === null ? h('div', { class: 'muted' }, 'Loading…') : releases === 'failed' ? h('div', { class: 'muted' }, 'GitHub did not answer. ', h('button', { class: 'link', onclick: loadReleases }, 'Try again'))
					: h('table', null, h('thead', null, h('tr', null, h('th', null, 'Version'), h('th', null, 'Windows'), h('th', null, 'Android'))), h('tbody', null, releases.slice(0, 12).map((r) => h('tr', null, h('td', null, r.Tag), [/\.exe$/, /\.apk$/].map((re) => h('td', null, n0.format(r.Files.filter((f) => re.test(f.Name)).reduce((a, f) => a + f.N, 0))))))))),
			h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', null, 'Data sources'), h('button', { class: 'link', onclick: () => { sources = null; render(); loadSources(); } }, 'Check again')),
				sources ? h('table', null, h('tbody', null, sources.map((s) => h('tr', null, h('td', null, s.name), h('td', { class: s.ok ? 'ok' : 'no' }, `${s.ok ? '✓ Working' : '✕ Problem'} · ${s.note}`))))) : h('div', { class: 'muted' }, 'Checking…'))),
	];
}

const dirty = () => JSON.stringify(clean(draft)) !== JSON.stringify(clean(saved.Values));

function sendPreview() {
	frame?.contentWindow?.postMessage({ spojePreview: clean(draft) }, location.origin);
}

function changed() {
	sendPreview();
	savebar();
}

function control(item) {
	const now = () => draft[item.key] ?? item.def;
	const undo = h('button', { class: 'undo', type: 'button', title: 'Back to default', 'aria-label': `${item.label}: back to default` }, '↺');
	const id = `f-${item.key}`;
	const inputs = [];
	const set = (v, from) => {
		draft[item.key] = v;
		for (const i of inputs) if (i !== from) i.type === 'checkbox' ? (i.checked = v) : (i.value = v);
		undo.disabled = v === item.def;
		changed();
	};
	undo.addEventListener('click', () => set(item.def));
	undo.disabled = now() === item.def;
	const label = h('label', { class: 'l', for: id }, item.label);
	const hint = item.hint ? h('div', { class: 'hint' }, item.hint) : null;
	if (item.type === 'bool') {
		inputs.push(h('input', { type: 'checkbox', id, checked: now(), onchange: (e) => set(e.target.checked, e.target) }));
		return h('div', { class: 'item' }, label, inputs[0], undo, hint);
	}
	if (item.type === 'text') {
		const area = h('textarea', { id, rows: 2, maxLength: item.max, oninput: (e) => set(e.target.value, e.target) });
		area.value = now();
		inputs.push(area);
		return h('div', { class: 'item' }, label, h('span'), undo, area, hint);
	}
	const limit = (v) => Math.max(item.min, Math.min(item.max, v));
	const range = h('input', { type: 'range', min: String(item.min), max: String(item.max), step: String(item.step), 'aria-label': item.label, oninput: (e) => set(+e.target.value, e.target) });
	const box = h('input', { type: 'number', id, min: String(item.min), max: String(item.max), step: 'any', oninput: (e) => e.target.value !== '' && Number.isFinite(+e.target.value) && set(limit(+e.target.value), e.target), onblur: (e) => (e.target.value = now()) });
	range.value = now();
	box.value = now();
	inputs.push(range, box);
	return h('div', { class: 'item' }, label, h('div', { class: 'n' }, box, item.unit ? h('span', null, item.unit) : null), undo, range, hint);
}

function configure() {
	frame = h('iframe', { class: 'phone', src: '/?preview', title: 'Live preview of the site' });
	const list = stats.History.filter((x) => x.Rev !== saved.Rev);
	return h('div', { class: 'conf' },
		h('div', { class: 'groups' }, SCHEMA.map((g) => h('section', { class: 'card' }, h('h2', null, g.label), g.items.map(control))),
			h('section', { class: 'card' }, h('div', { class: 'row' }, h('h2', null, 'Earlier versions'), h('button', { class: 'link', onclick: () => { draft = {}; render(); changed(); } }, 'Set everything to default')),
				list.length ? h('div', { class: 'hist' }, list.map((x) => h('div', null, h('span', null, `${new Date(x.At).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} · ${Object.keys(clean(x.Values)).length} changed values`), h('button', { class: 'link', onclick: () => { draft = { ...clean(x.Values) }; render(); changed(); } }, 'Load')))) : h('div', { class: 'muted' }, 'Every time you save, the previous version appears here.'))),
		h('div', { class: 'pre' }, h('p', { class: 'muted', style: 'margin:0 0 8px' }, 'Live preview. Only you see it until you save.'), frame));
}

let message = '';

function savebar() {
	document.querySelector('.save')?.remove();
	if (!started || (!dirty() && !message)) return;
	document.body.append(h('div', { class: 'save', role: 'status' }, h('span', null, dirty() ? message || 'You have changes nobody else sees yet.' : message),
		dirty() ? h('button', { class: 'btn', onclick: () => { draft = { ...clean(saved.Values) }; message = ''; render(); changed(); } }, 'Discard') : null,
		dirty() ? h('button', { class: 'btn p', onclick: store }, 'Save for everyone') : null));
}

async function store(e) {
	e.target.disabled = true;
	try {
		const r = await call('config', { method: 'PUT', body: JSON.stringify({ Rev: saved.Rev, Values: clean(draft) }) });
		saved = { Rev: r.body.Rev, Values: r.body.Values };
		message = r.status === 409 ? 'Someone saved other changes in the meantime. Save again to replace them.' : `Saved. ${stats.Online.Total} open right now got it immediately.`;
	} catch (x) {
		message = x.message === 'key' ? 'The admin key no longer works.' : 'Saving failed. Nothing was changed. Try again.';
	}
	savebar();
	setTimeout(() => {
		message = '';
		savebar();
	}, 6000);
	refresh();
}

function status() {
	const el = document.getElementById('now');
	if (el) el.textContent = failed ? 'Connection lost, retrying…' : `${n0.format(stats.Online.Total)} online now`;
}

function render() {
	frame = null;
	const at = scrollY;
	app.replaceChildren(
		h('header', null, h('img', { src: '/icons/icon.svg', alt: '' }), h('h1', null, 'Spoje admin'), h('b', { id: 'now' }), seg([['overview', 'Statistics'], ['config', 'Configure']], tab, (x) => { tab = x; render(); }), h('button', { class: 'link', onclick: () => { localStorage.removeItem(KEY); key = ''; document.querySelector('.save')?.remove(); login(false); } }, 'Sign out')),
		...[tab === 'overview' ? overview() : configure()].flat());
	status();
	savebar();
	scrollTo(0, at);
}

addEventListener('message', (e) => {
	if (e.origin === location.origin && e.source === frame?.contentWindow && e.data?.spojeReady) sendPreview();
});
addEventListener('beforeunload', (e) => started && dirty() && e.preventDefault());
let resizing = 0;
addEventListener('resize', () => {
	clearTimeout(resizing);
	resizing = setTimeout(() => started && tab === 'overview' && render(), 200);
});
setInterval(refresh, 10000);
document.addEventListener('visibilitychange', refresh);
start();
