import { SCHEMA, ITEMS, clean } from '/js/core/remote.js';
import { APP_VERSION, RELEASE_REPO } from '/js/core/version.js';
import { noticePage } from './notices.js';
import { placesPage } from './places.js';
import { h, icon, num, when, ago, appear, ask, seg, panel, state, rows, skeleton, chart, bars, control, calm } from './ui.js';

const BASE = window.__TAURI_INTERNALS__ ? 'https://slovaktransit.xyz' : '';
const KEY = 'sp.admin';
const DRAFT = 'sp.admindraft';
const NAMES = { web: 'Website', windows: 'Windows app', android: 'Android app', '??': 'Unknown', '?': 'Other' };
const LOST = ['key', 'signed-out', 'not-admin', '2fa'];
const WHY = { key: 'That key is not right.', 'bad-login': 'Wrong email or password.', 'bad-code': 'That code is not right. Wait for the next one.', 'slow-down': 'Too many attempts. Wait a few minutes.', 'not-admin': 'This account has no admin rights.', network: 'Cannot connect. Try again.' };
const region = new Intl.DisplayNames(['en'], { type: 'region' });

const PAGES = [
	{ id: 'overview', label: 'Overview', icon: 'grid', sub: 'How the site and apps are doing right now.', build: overviewPage },
	{ id: 'analytics', label: 'Analytics', icon: 'chart', sub: 'Anonymous totals. Nobody can be identified from them.', build: analyticsPage },
	{ id: 'map', label: 'Map configuration', icon: 'map', sub: 'Sizes and behavior of everything on the map.', build: mapPage },
	{ id: 'behavior', label: 'Behavior & animations', icon: 'track', sub: 'How buses move between position updates.', build: behaviorPage },
	{ id: 'lists', label: 'Screens & lists', icon: 'list', sub: 'What each screen shows and how much of it.', build: listsPage },
	{ id: 'sync', label: 'Sync & accounts', icon: 'sync', sub: 'How favorites and settings travel between devices.', build: syncPage },
	{ id: 'newcomers', label: 'New people', icon: 'user', sub: 'What the app looks like when someone opens it for the first time.', build: newcomersPage },
	{ id: 'experiments', label: 'Experiments', icon: 'flask', sub: 'Decide which unfinished features people can use.', build: experimentsPage },
	{ id: 'app', label: 'Application', icon: 'sliders', sub: 'Switches that apply to the whole app.', build: appPage },
	{ id: 'announcements', label: 'Announcements', icon: 'horn', sub: 'Messages at the top of the map, in every language you want.', build: () => noticePage({ call, put, toast, refresh, root: () => root, stats: () => stats }) },
	{ id: 'places', label: 'Traffic & stops', icon: 'map', sub: 'Put your own traffic events on the map, change the police ones, and move, rename or hide stops.', build: () => placesPage({ call, put, toast, root: () => root }) },
	{ id: 'privacy', label: 'Privacy', icon: 'shield', sub: 'Who runs the site and how to reach them.', build: privacyPage },
	{ id: 'all', label: 'All settings', icon: 'search', sub: 'Find any setting, or save and load all of them as a file.', build: allPage },
	{ id: 'history', label: 'Version history', icon: 'history', sub: 'Every saved configuration, and a way back.', build: historyPage },
	{ id: 'admins', label: 'Administrators', icon: 'people', sub: 'Only you can see and change this.', build: adminsPage, owner: true },
];

let root = null;
let pane = null;
let app = null;
let onPage = () => {};
let key = localStorage.getItem(KEY) ?? '';
let stats = null;
let releases = null;
let sources = null;
let admins = null;
let saved = { Rev: 0, Values: {} };
let draft = null;
let page = 'overview';
let current = null;
let started = false;
let failed = false;
let shell = null;
let toastTimer = 0;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const values = () => clean(saved.Values);
const pages = () => PAGES.filter((p) => !p.owner || stats?.Me.Role === 'owner');
const pageOf = (k) => ITEMS.get(k)?.page;
const groupsOf = (id) => SCHEMA.filter((g) => g.page === id);

function token() {
	try {
		return JSON.parse(localStorage.getItem('sp.sync'))?.Token ?? '';
	} catch {
		return '';
	}
}

async function call(path, init = {}) {
	const r = await fetch(`${BASE}/hub/admin/${path}`, { ...init, headers: key ? { 'x-admin': key } : { authorization: `Bearer ${token()}` } });
	const body = await r.json().catch(() => ({}));
	if (r.status === 403) throw new Error(body.Error ?? 'key');
	if (!r.ok && !body.Error) throw new Error(`HTTP ${r.status}`);
	return { status: r.status, body };
}

const put = (path, body) => call(path, { method: 'PUT', body: JSON.stringify(body) });

function changes(from, to) {
	const a = clean(from), b = clean(to);
	return [...ITEMS.keys()].filter((k) => a[k] !== b[k]).map((k) => ({ key: k, item: ITEMS.get(k), from: a[k] ?? ITEMS.get(k).def, to: b[k] ?? ITEMS.get(k).def }));
}

function text(item, v) {
	if (item.type === 'bool') return v ? 'On' : 'Off';
	if (item.type === 'choice') return item.options.find(([x]) => x === v)?.[1] ?? String(v);
	if (item.type === 'text') return v ? `“${v.length > 60 ? `${v.slice(0, 60)}…` : v}”` : 'empty';
	return `${Math.round(v * 100) / 100}${item.unit ? ` ${item.unit}` : ''}`;
}

function diffList(list, max = 99) {
	if (!list.length) return h('p', { class: 'muted' }, 'Nothing changed.');
	return h('ul', { class: 'diff' }, list.slice(0, max).map((c) => h('li', null, h('span', null, c.item.label), h('span', null, h('s', null, text(c.item, c.from)), ' → ', h('b', null, text(c.item, c.to))))), list.length > max ? h('li', { class: 'muted' }, `and ${list.length - max} more`) : null);
}

function toast(message, bad = false) {
	if (!shell) return;
	shell.toast.textContent = message;
	shell.toast.className = `toast on${bad ? ' bad' : ''}`;
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => shell?.toast.classList.remove('on'), 4500);
}

function remember() {
	const list = changes(saved.Values, draft);
	if (list.length) sessionStorage.setItem(DRAFT, JSON.stringify(Object.fromEntries(list.map((c) => [c.key, c.to]))));
	else sessionStorage.removeItem(DRAFT);
}

function rebase(next) {
	const mine = draft ? Object.fromEntries(changes(saved.Values, draft).map((c) => [c.key, c.to])) : JSON.parse(sessionStorage.getItem(DRAFT) ?? '{}');
	saved = { Rev: next.Rev, At: next.At, Values: next.Values };
	draft = { ...clean(next.Values), ...mine };
}

function touched() {
	remember();
	if (!shell) return;
	const list = changes(saved.Values, draft);
	const n = list.length;
	const bar = shell.bar;
	if (n) bar.count.textContent = `${n} unsaved ${n === 1 ? 'change' : 'changes'}`;
	bar.el.classList.toggle('on', n > 0);
	bar.el.inert = !n;
	const dirty = new Set(list.map((c) => pageOf(c.key)));
	for (const [id, b] of shell.links) b.classList.toggle('dirty', dirty.has(id));
}

function change(k, v) {
	draft[k] = v;
	touched();
	current?.changed?.(k, v);
}

async function commit(next, { title, ok, danger = false, intro = '', done, type = '' }) {
	const list = changes(saved.Values, next);
	if (!list.length) return toast('Nothing to change.');
	const yes = await ask(root, { title, ok, danger, type, typeLabel: type ? `Type ${type} to confirm` : '', text: intro, body: h('div', { class: 'dlg-list' }, diffList(list)) });
	if (!yes) return false;
	try {
		const r = await put('config', { Rev: saved.Rev, Values: clean(next) });
		if (r.status === 409) {
			rebase(r.body);
			current?.paint?.();
			touched();
			toast('Someone else saved changes in the meantime. Check yours and save again.', true);
			return false;
		}
		if (r.body.Error) throw new Error(r.body.Error);
		const left = Object.fromEntries(changes(saved.Values, draft).filter((c) => !list.some((x) => x.key === c.key)).map((c) => [c.key, c.to]));
		saved = { Rev: r.body.Rev, At: r.body.At, Values: r.body.Values };
		draft = { ...clean(saved.Values), ...left };
		touched();
		toast(done ?? 'Saved. Everyone has it now.');
		await refresh();
		current?.paint?.();
		return true;
	} catch (e) {
		toast(LOST.includes(e.message) ? 'You no longer have access.' : 'Saving failed. Nothing was changed. Try again.', true);
		return false;
	}
}

function card(...kids) {
	started = false;
	shell = null;
	current = null;
	app.replaceChildren(appear(h('div', { class: 'login' }, kids)));
}

function login(why = '', byKey = false) {
	if (why === '2fa') return card(h('h1', null, 'Turn on two-factor sign-in'), h('p', { class: 'muted' }, 'Admin accounts need it, because this panel changes the site for everyone. It takes a minute.'), h('a', { class: 'btn main', href: '/#sync' }, 'Open my account'), h('button', { class: 'btn', type: 'button', onclick: start }, 'I turned it on'));
	const error = h('p', { class: 'no', role: 'alert', hidden: !WHY[why] }, WHY[why] ?? '');
	const mail = h('input', { type: 'email', name: 'email', autocomplete: 'username', 'aria-label': 'Email', placeholder: 'Email' });
	const pass = h('input', { type: 'password', name: 'password', autocomplete: byKey ? 'off' : 'current-password', 'aria-label': byKey ? 'Admin key' : 'Password', placeholder: byKey ? 'Admin key' : 'Password' });
	const code = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', 'aria-label': '6-digit code', placeholder: '6-digit code', hidden: true });
	const button = h('button', { class: 'btn main' }, 'Sign in');
	card(h('h1', null, 'Spoje admin'), h('form', { onsubmit: async (e) => {
		e.preventDefault();
		if (byKey) {
			key = pass.value.trim();
			return start();
		}
		button.disabled = true;
		try {
			const { signIn } = await import('/js/core/account.js');
			await signIn(mail.value, pass.value, code.value);
			key = '';
			return start();
		} catch (x) {
			if (x.message === 'code') {
				code.hidden = false;
				code.focus();
			} else {
				error.textContent = WHY[x.message] ?? WHY.network;
				error.hidden = false;
			}
		}
		button.disabled = false;
	} }, byKey ? null : mail, pass, byKey ? null : code, error, button), h('button', { class: 'link', type: 'button', onclick: () => login('', !byKey) }, byKey ? 'Use my email account' : 'Use the admin key'));
}

async function start() {
	if (!key && !token()) return login();
	app.replaceChildren(h('div', { class: 'boot' }, skeleton(5)));
	try {
		stats = (await call('stats')).body;
	} catch (e) {
		if (!root) return;
		if (!LOST.includes(e.message) && e.message !== 'slow-down') return card(h('h1', null, 'Cannot reach the server'), h('p', { class: 'muted' }, 'Check your internet connection.'), h('button', { class: 'btn main', type: 'button', onclick: start }, 'Try again'));
		const byKey = !!key;
		if (byKey) localStorage.removeItem(KEY);
		key = '';
		return login(e.message, byKey);
	}
	if (!root) return;
	if (key) localStorage.setItem(KEY, key);
	if (!draft || stats.Config.Rev !== saved.Rev) rebase(stats.Config);
	started = true;
	buildShell();
	show(pages().some((p) => p.id === page) ? page : 'overview');
	loadReleases();
	loadSources();
	loadAdmins();
}

async function refresh() {
	if (!started || !root || document.visibilityState !== 'visible') return;
	try {
		stats = (await call('stats')).body;
		failed = false;
	} catch (e) {
		if (!root) return;
		if (LOST.includes(e.message)) return login(e.message, !!key);
		failed = true;
	}
	if (!root || !shell) return;
	if (stats.Config.Rev !== saved.Rev) {
		rebase(stats.Config);
		current?.paint?.();
		touched();
		toast('Another admin changed the configuration. It is up to date here now.');
	}
	status();
	current?.update?.();
}

async function loadReleases() {
	try {
		const r = await fetch(`https://api.github.com/repos/${RELEASE_REPO}/releases?per_page=100`);
		if (!r.ok) throw new Error();
		releases = (await r.json()).filter((x) => !x.draft).map((x) => ({ Tag: x.tag_name, At: Date.parse(x.published_at), Files: x.assets.filter((a) => /\.(exe|apk)$/.test(a.name)).map((a) => ({ Name: a.name, N: a.download_count })) }));
	} catch {
		releases = 'failed';
	}
	current?.update?.();
}

const SOURCES = [
	{ name: 'Žilina buses (MyBus)', what: 'Live bus positions', url: '/up/mybus/Home/CNR_GetVehicles?r=4&d=&nb=&krs=' },
	{ name: 'Trains (jbb.ghsq.de)', what: 'Live train positions', url: '/up/jbb/gtfs/zsr/VehiclePositions' },
	{ name: 'Train delays (jbb.ghsq.de)', what: 'Delays of trains', url: '/up/jbb/gtfs/zsr/TripUpdates' },
	{ name: 'Website files', what: 'The site and app updates', url: '/app/files.json' },
];

// The live feeds are asked the way the page itself asks them: the apps pass /up/ on by themselves.
async function loadSources() {
	const before = sources;
	sources = await Promise.all(SOURCES.map(async (s, i) => {
		const t = performance.now();
		try {
			const r = await fetch(s.url.startsWith('/up/') ? s.url : BASE + s.url, { signal: AbortSignal.timeout(15000), cache: 'no-store' });
			if (r.ok) await r.arrayBuffer();
			return { ...s, ok: r.ok, note: r.ok ? `${Math.round(performance.now() - t)} ms` : `error ${r.status}`, since: r.ok ? 0 : before?.[i]?.since || Date.now() };
		} catch {
			return { ...s, ok: false, note: 'no answer', since: before?.[i]?.since || Date.now() };
		}
	}));
	shell?.links.get('overview')?.classList.toggle('alert', sources.some((s) => !s.ok));
	current?.update?.();
}

async function loadAdmins() {
	if (stats.Me.Role !== 'owner') return;
	admins = (await call('admins').catch(() => ({ body: admins }))).body;
	current?.update?.();
}

function status() {
	if (!shell) return;
	shell.now.textContent = failed ? 'Connection lost, retrying' : `${num(stats.Online.Total)} online now`;
	shell.now.classList.toggle('off', failed);
}

function buildShell() {
	const links = new Map();
	const now = h('span', { class: 'now' });
	const side = h('aside', { class: 'side' });
	const open = (on) => {
		side.classList.toggle('open', on);
		shade.classList.toggle('on', on);
		menu.setAttribute('aria-expanded', on ? 'true' : 'false');
	};
	const shade = h('div', { class: 'shade', onclick: () => open(false) });
	const menu = h('button', { class: 'menu', type: 'button', 'aria-label': 'Menu', 'aria-expanded': 'false', onclick: () => open(!side.classList.contains('open')) }, icon('menu'));
	const nav = h('nav', { 'aria-label': 'Admin' }, pages().map((p) => {
		const b = h('button', { type: 'button', onclick: () => {
			open(false);
			show(p.id);
		} }, icon(p.icon), h('span', null, p.label), h('i', { class: 'dot' }));
		links.set(p.id, b);
		return b;
	}));
	side.append(h('div', { class: 'brand' }, h('img', { src: '/icons/icon.svg?v=4', alt: '' }), h('b', null, 'Spoje admin')), now, nav, h('div', { class: 'who' }, h('span', null, key ? 'Signed in with the admin key' : stats.Me.Email), key ? h('button', { class: 'link', type: 'button', onclick: () => {
		localStorage.removeItem(KEY);
		key = '';
		login();
	} }, 'Forget key') : h('span', { class: 'muted' }, stats.Me.Role === 'owner' ? 'Owner' : 'Administrator')));
	const title = h('h1');
	const sub = h('p', { class: 'muted' });
	const body = h('div', { class: 'body' });
	const count = h('b');
	const discard = h('button', { class: 'btn', type: 'button', onclick: async () => {
		const list = changes(saved.Values, draft);
		if (list.length > 2 && !await ask(root, { title: 'Discard your changes?', body: h('div', { class: 'dlg-list' }, diffList(list)), ok: 'Discard', danger: true })) return;
		draft = values();
		touched();
		current?.paint?.();
	} }, 'Discard');
	const save = h('button', { class: 'btn main', type: 'button', onclick: () => commit(draft, { title: 'Save for everyone?', intro: 'Every open site and app changes right away.', ok: 'Save for everyone' }) }, 'Save for everyone');
	const bar = { count, el: h('div', { class: 'bar', role: 'status', inert: true }, h('span', { class: 'dot' }), count, discard, save) };
	const toastEl = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
	app.replaceChildren(h('div', { class: 'shell' }, side, shade, h('div', { class: 'content' }, h('header', null, menu, h('div', null, title, sub)), body, bar.el)), toastEl);
	shell = { links, now, title, sub, body, bar, toast: toastEl };
	status();
	touched();
}

function show(id) {
	const p = PAGES.find((x) => x.id === id);
	current?.leave?.();
	page = id;
	onPage(id);
	for (const [k, b] of shell.links) k === id ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
	shell.title.textContent = p.label;
	shell.sub.textContent = p.sub;
	current = p.build();
	shell.body.replaceChildren(current.el);
	pane.scrollTop = 0;
	appear(current.el);
	current.update?.();
	current.ready?.();
}

function lazy(read, draw) {
	const el = h('div');
	let last;
	const update = () => {
		const now = JSON.stringify(read());
		if (now === last) return;
		const first = last === undefined;
		last = now;
		el.replaceChildren(...[draw()].flat());
		if (!first && !calm()) el.animate([{ opacity: .4 }, { opacity: 1 }], { duration: 220 });
	};
	return { el, update };
}

function controls(groups, extra = {}) {
	const list = [];
	const sections = groups.map((g) => {
		const items = g.items.map((i) => control({ ...i, page: g.page }, () => draft, change));
		list.push(...items);
		return { id: g.id, label: g.label, el: h('div', { class: 'items' }, items.map((x) => x.el)) };
	});
	return { sections, paint: () => list.forEach((x) => x.paint()), ...extra };
}

const total = (re) => (Array.isArray(releases) ? releases.flatMap((r) => r.Files).filter((f) => re.test(f.Name)).reduce((a, f) => a + f.N, 0) : null);
const today = () => stats.Days[stats.Today] ?? {};

function noticeState() {
	const { Live = 0, Planned = 0, Text = '' } = stats.Notices ?? {};
	const planned = Planned ? `${Planned} planned` : '';
	if (!Live) return planned || 'None';
	return h('span', null, h('b', null, Live === 1 ? 'Live: ' : `${Live} live: `), Text.length > 60 ? `${Text.slice(0, 60)}…` : Text, planned ? `, ${planned}` : '');
}

function activity() {
	const list = (stats.Log ?? []).map((x) => ({ at: x.at, who: x.email || 'Admin key', ...({
		config: { icon: 'sliders', text: `changed ${x.text.split(',').filter(Boolean).map((k) => ITEMS.get(k)?.label ?? k).slice(0, 3).join(', ') || 'the configuration'}${x.text.split(',').length > 3 ? ' and more' : ''}` },
		grant: { icon: 'people', text: `gave admin rights to ${x.text}` },
		revoke: { icon: 'people', text: `removed admin rights from ${x.text}` },
		notice: { icon: 'horn', text: `published “${x.text}”` },
		'notice-edit': { icon: 'horn', text: `changed the announcement “${x.text}”` },
		'notice-end': { icon: 'horn', text: `ended the announcement “${x.text}”` },
		'notice-delete': { icon: 'horn', text: `deleted the announcement “${x.text}”` },
	}[x.type] ?? { icon: 'info', text: x.type }) }));
	if (Array.isArray(releases)) list.push(...releases.slice(0, 5).map((r) => ({ at: r.At, who: '', icon: 'down', text: `App ${r.Tag} was released` })));
	return list.sort((a, b) => b.at - a.at).slice(0, 8);
}

function overviewPage() {
	const tile = (label, read, sub) => {
		const v = h('strong'), s = h('small');
		return { el: h('div', { class: 'tile' }, h('span', null, label), v, s), update: () => {
			const next = String(read());
			if (v.textContent !== next) {
				const first = !v.textContent;
				v.textContent = next;
				if (!first && !calm()) v.animate([{ opacity: .3, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' });
			}
			s.textContent = sub();
		} };
	};
	const tiles = [
		tile('Currently online', () => num(stats.Online.Total), () => ['web', 'windows', 'android'].filter((p) => stats.Online.Platforms[p]).map((p) => `${NAMES[p]} ${stats.Online.Platforms[p]}`).join(', ') || 'Nobody right now'),
		tile('Devices today', () => num(today().devices ?? 0), () => `Most at once: ${today().peak ?? 0}`),
		tile('Visits today', () => num(today().visits ?? 0), () => `${num(stats.Totals.visits ?? 0)} in total`),
		tile('Windows downloads', () => num(total(/\.exe$/)), () => 'All versions'),
		tile('Android downloads', () => num(total(/\.apk$/)), () => 'All versions'),
	];
	const problems = lazy(() => [failed, sources?.map((s) => [s.ok, s.note]), releases === 'failed'], () => {
		const list = [
			failed ? ['Cannot reach the server', 'The numbers below may be old. Trying again every few seconds.'] : null,
			...(sources ?? []).filter((s) => !s.ok).map((s) => [`${s.name} is not working`, `${s.what} ${s.name === 'Website files' ? 'may' : 'will'} be missing for people. Status: ${s.note}, since ${when(s.since)}.`]),
		].filter(Boolean);
		return list.map(([a, b]) => h('div', { class: 'alarm', role: 'alert' }, icon('alert'), h('div', null, h('b', null, a), h('p', null, b)), h('button', { class: 'btn', type: 'button', onclick: loadSources }, 'Check again')));
	});
	const row = (label, value, action) => h('div', { class: 'row' }, h('span', null, label), h('span', { class: 'val' }, value), action ?? null);
	const go = (id, label) => h('button', { class: 'link', type: 'button', onclick: () => show(id) }, label);
	const health = lazy(() => [failed, saved.Rev, stats.Notices, Array.isArray(releases) ? releases[0]?.Tag : releases], () => h('div', { class: 'rows' },
		row('Application', state(!failed, 'Running', 'Not reachable')),
		row('Website version', APP_VERSION),
		row('Latest Windows and Android release', Array.isArray(releases) ? `${releases[0]?.Tag ?? 'none'}, ${ago(releases[0]?.At ?? 0)}` : releases === 'failed' ? 'GitHub did not answer' : 'Loading'),
		row('Configuration', saved.Rev ? `Version ${saved.Rev}, ${ago(saved.At)}` : 'Defaults', go('history', 'History')),
		row('Announcements', noticeState(), go('announcements', stats.Notices?.Live || stats.Notices?.Planned ? 'Open' : 'Write one'))));
	const data = lazy(() => sources?.map((s) => [s.ok, s.note]), () => (sources ? h('div', { class: 'rows' }, sources.map((s) => row(s.name, state(s.ok, `Working, ${s.note}`, s.note)))) : skeleton(4)));
	const recent = lazy(activity, () => rows(activity().map((x) => h('div', { class: 'event' }, icon(x.icon), h('div', null, x.who ? h('b', null, x.who) : null, x.who ? ' ' : '', x.text), h('time', null, ago(x.at)))), 'Nothing has happened yet.'));
	const last = lazy(() => stats.History.slice(0, 4).map((x) => x.Rev), () => rows(versions().slice(0, 3).map((v) => h('div', { class: 'ver' }, h('div', { class: 'ver-h' }, h('b', null, `Version ${v.Rev}`), h('time', null, `${ago(v.At)}, ${v.By || 'Admin key'}`)), diffList(v.diff, 3))), 'Nobody has changed the configuration yet. The site uses the defaults.'));
	const parts = [...tiles, problems, health, data, recent, last];
	return {
		el: h('div', { class: 'stack' }, problems.el, h('div', { class: 'tiles' }, tiles.map((t) => t.el)),
			h('div', { class: 'cols2' }, panel('Status', health.el), panel('Data sources', data.el)),
			h('div', { class: 'cols2' }, panel('Recent activity', recent.el), panel('Recent configuration changes', last.el))),
		update: () => parts.forEach((p) => p.update()),
	};
}

let metric = 'devices';
let span = 30;

function analyticsPage() {
	const METRICS = [['devices', 'Devices'], ['visits', 'Visits'], ['files', 'Downloads'], ['peak', 'Online users']];
	const HINT = { devices: 'Different devices each day.', visits: 'Every time someone opens the site or app.', files: 'Downloads started from this website. App updates count too.', peak: 'The most people online at the same moment that day.' };
	const days = (n) => {
		const base = Date.parse(`${stats.Today}T12:00:00Z`);
		return Array.from({ length: n }, (_, i) => new Date(base - (n - 1 - i) * 86400000).toISOString().slice(0, 10));
	};
	const read = (d) => {
		const x = stats.Days[d] ?? {};
		return metric === 'files' ? Object.entries(x).filter(([k]) => k.startsWith('file:')).reduce((a, [, v]) => a + v, 0) : x[metric] ?? 0;
	};
	const short = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
	const main = chart(), hours = chart();
	const name = h('h2'), hint = h('p', { class: 'muted' }), sum = h('strong');
	const dist = [['Platforms', 'platform:'], ['Countries', 'country:'], ['Application versions', 'version:']].map(([title, prefix]) => ({ title, prefix, ...bars() }));
	const byVersion = lazy(() => releases, () => {
		if (releases === null) return skeleton(4);
		if (releases === 'failed') return h('p', null, 'GitHub did not answer. ', h('button', { class: 'link', type: 'button', onclick: loadReleases }, 'Try again'));
		const n = (r, re) => r.Files.filter((f) => re.test(f.Name)).reduce((a, f) => a + f.N, 0);
		const max = Math.max(1, ...releases.map((r) => n(r, /./)));
		return h('div', { class: 'scroll' }, h('table', { class: 'vers' }, h('thead', null, h('tr', null, ['Version', '', 'Windows', 'Android', 'Total'].map((x) => h('th', null, x)))), h('tbody', null, releases.slice(0, 15).map((r) => h('tr', null, h('td', null, h('b', null, r.Tag), h('small', null, short(new Date(r.At).toISOString().slice(0, 10)))), h('td', { class: 'meter' }, h('i', { style: `width:${n(r, /./) / max * 100}%` })), h('td', null, num(n(r, /\.exe$/))), h('td', null, num(n(r, /\.apk$/))), h('td', null, num(n(r, /./))))))));
	});
	let drawn = '';
	const update = () => {
		const list = days(span);
		const k = JSON.stringify([metric, span, list.map((d) => stats.Days[d]), stats.Hours]);
		byVersion.update();
		if (k === drawn) return;
		drawn = k;
		const label = METRICS.find(([m]) => m === metric)[1];
		name.textContent = `${label} per day`;
		hint.textContent = HINT[metric];
		const pts = list.map((d) => ({ v: read(d), name: short(d), tick: short(d) }));
		sum.textContent = metric === 'peak' ? `Highest: ${num(Math.max(...pts.map((p) => p.v)))}` : `${num(pts.reduce((a, p) => a + p.v, 0))} in ${span} days`;
		main.update(pts, label.toLowerCase());
		const top = new Map(stats.Hours.map((x) => [x.hour, x.peak]));
		const hr = Math.floor(stats.Now / 3600000);
		hours.update(Array.from({ length: 48 }, (_, i) => {
			const d = new Date((hr - 47 + i) * 3600000);
			return { v: top.get(hr - 47 + i) ?? 0, name: d.toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' }), tick: `${d.getHours()}:00` };
		}), 'people online');
		for (const x of dist) {
			const acc = {};
			for (const d of list) for (const [n, v] of Object.entries(stats.Days[d] ?? {})) if (n.startsWith(x.prefix)) acc[n.slice(x.prefix.length)] = (acc[n.slice(x.prefix.length)] ?? 0) + v;
			x.update(Object.entries(acc).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, v]) => [NAMES[n] ?? (x.prefix === 'country:' ? region.of(n) : n), v]));
		}
	};
	const onResize = () => {
		drawn = '';
		update();
	};
	addEventListener('resize', onResize);
	return {
		el: h('div', { class: 'stack' },
			h('div', { class: 'filters' }, seg(METRICS, metric, (m) => { metric = m; update(); }, 'What to show'), seg([[7, '7 days'], [30, '30 days'], [90, '90 days']], span, (n) => { span = n; update(); }, 'Time range')),
			h('section', { class: 'panel' }, h('div', { class: 'panel-h' }, h('div', null, name, hint), sum), main.el),
			h('section', { class: 'panel' }, h('h2', null, 'Most people online at once, last 48 hours'), hours.el),
			h('div', { class: 'cols3' }, dist.map((x) => panel(x.title, x.el))),
			panel('Downloads by version', byVersion.el)),
		update,
		ready: update,
		leave: () => removeEventListener('resize', onResize),
	};
}

function previewBox(kind, tools = null, legend = null) {
	const frame = h('iframe', { src: `/admin/preview.html?preview=${kind}`, title: 'Live preview' });
	const note = h('p', { class: 'muted' }, 'Loading the map');
	const scene = {};
	const send = () => {
		frame.contentWindow?.postMessage({ spojePreview: clean(draft) }, location.origin);
		if (Object.keys(scene).length) frame.contentWindow?.postMessage({ spojeScene: scene }, location.origin);
	};
	const onMessage = (e) => {
		if (e.origin !== location.origin || e.source !== frame.contentWindow) return;
		if (e.data?.spojeReady) send();
		if (e.data?.spojeNote) note.textContent = e.data.spojeNote;
	};
	addEventListener('message', onMessage);
	const hold = h('div', { class: 'prev-in' }, h('div', { class: 'frame' }, frame), legend, tools?.(scene, send) ?? null, note);
	const toggle = h('button', { class: 'prev-t', type: 'button', 'aria-expanded': 'true', onclick: () => {
		const on = !el.classList.contains('shut');
		el.classList.toggle('shut', on);
		toggle.setAttribute('aria-expanded', on ? 'false' : 'true');
	} }, h('b', null, 'Live preview'), h('span', { class: 'muted' }, 'Only you see it'), icon('down'));
	const el = h('aside', { class: 'prev' }, toggle, h('div', { class: 'prev-b' }, hold));
	return { el, frame, scene, send, leave: () => removeEventListener('message', onMessage) };
}

let mapTab = 'sizes';

function mapPage() {
	const c = controls(groupsOf('map'));
	const chips = new Map();
	const box = previewBox('map', (scene, send) => {
		Object.assign(scene, { Zoom: 15.5, Late: true, Selected: false, Lines: true });
		const chip = (k, label) => {
			const b = h('button', { class: 'chip', type: 'button', onclick: () => set(k, !scene[k]) }, label);
			chips.set(k, b);
			return b;
		};
		const set = (k, v) => {
			scene[k] = v;
			paint();
			send();
		};
		const paint = () => {
			for (const [k, b] of chips) b.setAttribute('aria-pressed', scene[k] ? 'true' : 'false');
			for (const b of zooms.children) b.setAttribute('aria-pressed', +b.dataset.z === scene.Zoom ? 'true' : 'false');
		};
		const zooms = h('div', { class: 'chips' }, [[13.5, 'City'], [15.5, 'Street'], [17.5, 'Stop']].map(([z, label]) => h('button', { class: 'chip', type: 'button', 'data-z': z, onclick: () => set('Zoom', z) }, label)));
		let dark = matchMedia('(prefers-color-scheme: dark)').matches;
		const tools = h('div', { class: 'tools' }, zooms, h('div', { class: 'chips' }, chip('Late', 'Delayed buses'), chip('Selected', 'Selected bus'), chip('Lines', 'Route lines'), h('button', { class: 'chip', type: 'button', onclick: () => {
			dark = !dark;
			set('Theme', dark ? 'dark' : 'light');
		} }, 'Light / dark')));
		scene.set = set;
		paint();
		return tools;
	});
	const set = box.scene.set;
	delete box.scene.set;
	const HELP = { SelectedScale: ['Selected', true], MajorScale: ['Zoom', 13.5], RouteScale: ['Lines', true], RingOn: ['Late', true], RingCycle: ['Late', true], RingReach: ['Late', true], StopRoom: ['Zoom', 17.5], StopDodge: ['Zoom', 17.5] };
	const holder = h('div', { class: 'tabbed' });
	const pick = (id) => {
		mapTab = id;
		const s = c.sections.find((x) => x.id === id);
		holder.replaceChildren(s.el);
		appear(s.el);
		if (id === 'ring') set('Late', true);
	};
	const tabs = seg(c.sections.map((s) => [s.id, s.label]), mapTab, pick, 'Section');
	holder.append(c.sections.find((x) => x.id === mapTab).el);
	let blink = 0;
	return {
		el: h('div', { class: 'work' }, h('div', { class: 'edit' }, tabs, holder), box.el),
		paint: () => {
			c.paint();
			box.send();
		},
		changed: (k, v) => {
			const help = HELP[k];
			if (help && box.scene[help[0]] !== help[1]) set(...help);
			if (k === 'FadeMs') {
				clearTimeout(blink);
				blink = setTimeout(() => set('Blink', Date.now()), 250);
			}
			if (k === 'PageMs' && !calm()) box.frame.animate([{ opacity: 0, transform: 'translateX(40px)' }, { opacity: 1, transform: 'none' }], { duration: Math.max(1, v), easing: 'cubic-bezier(.2,.8,.2,1)' });
			box.send();
		},
		leave: box.leave,
	};
}

function behaviorPage() {
	const c = controls(groupsOf('behavior'));
	const box = previewBox('motion', (scene, send) => {
		const dot = h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', onclick: () => {
			scene.Dot = !scene.Dot;
			dot.setAttribute('aria-pressed', scene.Dot ? 'true' : 'false');
			why.hidden = !scene.Dot;
			send();
		} }, 'Show reported positions');
		const why = h('small', { hidden: true }, 'The blue dot is the last position the bus sent us. It stands still until the next report, about every 8 seconds.');
		return h('div', { class: 'tools' }, h('div', { class: 'chips' }, dot, h('button', { class: 'chip', type: 'button', onclick: () => {
			scene.Next = Date.now();
			send();
		} }, 'Another bus')), why);
	});
	return {
		el: h('div', { class: 'work' }, h('div', { class: 'edit' }, h('p', { class: 'tipbox' }, 'This works only for people with Smooth vehicle motion on. You choose who can use it under ', h('button', { class: 'link', type: 'button', onclick: () => show('experiments') }, 'Experiments'), '.'), c.sections.map((s) => s.el)), box.el),
		paint: () => {
			c.paint();
			box.send();
		},
		changed: box.send,
		leave: box.leave,
	};
}

function simple(id, extra = null, changed = () => {}) {
	const c = controls(groupsOf(id));
	const more = extra?.();
	return { el: h('div', { class: 'stack narrow' }, c.sections.map((s) => panel(s.label, s.el)), more?.el ?? null), paint: () => {
		c.paint();
		more?.update?.();
	}, changed: () => {
		changed();
		more?.update?.();
	} };
}

function experimentsPage() {
	return simple('experiments', () => ({ el: panel('How this works', h('div', { class: 'rows' },
		h('div', { class: 'row' }, h('span', null, 'You decide here whether a feature exists at all.')),
		h('div', { class: 'row' }, h('span', null, 'People then switch it on or off for themselves in Settings, Experiments.')),
		h('div', { class: 'row' }, h('span', null, 'Speeds, waiting times and whether motion starts switched on'), h('button', { class: 'link', type: 'button', onclick: () => show('behavior') }, 'Behavior & animations')))) }));
}

function appPage() {
	return simple('app', () => {
		const tab = (k, name, ic) => ({ k, el: h('div', { class: 'mini-t' }, icon(ic), h('span', null, name)) });
		const list = [tab('', 'City', 'city'), tab('TabTrains', 'Trains', 'train'), tab('TabSad', 'SAD', 'coach'), tab('TabPlanner', 'Planner', 'route'), tab('', 'Settings', 'gear')];
		const update = () => list.forEach((x) => x.el.classList.toggle('gone', !!x.k && !(draft[x.k] ?? true)));
		update();
		return { el: panel('Navigation people will see', h('div', { class: 'mini' }, list.map((x) => x.el))), update };
	});
}

const tip = (...kids) => h('p', { class: 'tipbox' }, kids);

function listsPage() {
	const p = simple('lists');
	p.el.prepend(tip('People see a change the next time they open the screen.'));
	return p;
}

function syncPage() {
	return simple('sync', () => ({ el: panel('What people choose themselves', h('div', { class: 'rows' },
		h('div', { class: 'row' }, h('span', null, 'Each device can leave out favorites, history, appearance, city, notifications or other settings.')),
		h('div', { class: 'row' }, h('span', null, 'Mirroring of open stops, the map and the planner can be switched off one by one.')),
		h('div', { class: 'row' }, h('span', null, 'Whether mirroring starts switched on for new people'), h('button', { class: 'link', type: 'button', onclick: () => show('newcomers') }, 'New people')))) }));
}

function newcomersPage() {
	const p = simple('newcomers');
	p.el.prepend(tip('These apply once, when someone opens the app for the first time. People who already use it keep what they have.'));
	return p;
}

function allPage() {
	const groups = SCHEMA.map((g) => {
		const list = g.items.map((i) => ({ ...control({ ...i }, () => draft, change), find: `${i.label} ${i.hint ?? ''} ${g.label}`.toLowerCase() }));
		const title = PAGES.find((p) => p.id === g.page)?.label ?? '';
		return { list, el: panel(`${title}: ${g.label}`, h('div', { class: 'items' }, list.map((x) => x.el))) };
	});
	const none = h('p', { class: 'muted', hidden: true }, 'Nothing matches.');
	let only = false;
	const find = h('input', { type: 'search', placeholder: 'Search settings', 'aria-label': 'Search settings', oninput: () => filter() });
	const filter = () => {
		const q = find.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
		let any = false;
		for (const g of groups) {
			let n = 0;
			for (const x of g.list) {
				const i = ITEMS.get(x.key);
				x.el.hidden = !q.every((w) => x.find.includes(w)) || (only && (draft[x.key] ?? i.def) === i.def);
				if (!x.el.hidden) n++;
			}
			g.el.hidden = !n;
			any ||= n > 0;
		}
		none.hidden = any;
	};
	const save = () => {
		const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify({ Spoje: 'config', Rev: saved.Rev, Values: values() }, null, 2)], { type: 'application/json' })), download: `spoje-config-${saved.Rev}.json` });
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 10000);
	};
	const paint = () => {
		groups.forEach((g) => g.list.forEach((x) => x.paint()));
		filter();
	};
	const file = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: async () => {
		const f = file.files[0];
		file.value = '';
		if (!f) return;
		let v = null;
		try {
			const x = JSON.parse(await f.text());
			v = x?.Spoje === 'config' && x.Values && typeof x.Values === 'object' ? x.Values : null;
		} catch {}
		if (!v) return toast('That is not a Spoje configuration file.', true);
		draft = { ...clean(v) };
		touched();
		paint();
		const n = changes(saved.Values, draft).length;
		toast(n ? 'Loaded. Nothing is live until you save.' : 'The file is the same as what is live.');
	} });
	return {
		el: h('div', { class: 'stack narrow' },
			h('div', { class: 'findbar' }, find, seg([['all', 'All'], ['changed', 'Changed only']], 'all', (v) => { only = v === 'changed'; filter(); }, 'Which settings')),
			none, groups.map((g) => g.el),
			panel('Backup', h('p', { class: 'muted' }, 'The file holds these settings only, no accounts or statistics.'), h('div', { class: 'findbar' }, h('button', { class: 'btn', type: 'button', onclick: save }, 'Save to a file'), h('button', { class: 'btn', type: 'button', onclick: () => file.click() }, 'Load from a file'), file))),
		paint,
	};
}

function privacyPage() {
	const missing = lazy(() => [!!draft.LegalName, !!draft.LegalContact], () => (draft.LegalName && draft.LegalContact ? [] : h('div', { class: 'alarm soft' }, icon('info'), h('div', null, h('b', null, 'The policy is not complete yet'), h('p', null, 'GDPR requires the name of whoever runs the site and a way to contact them.')))));
	const out = simple('privacy', () => ({ el: h('p', null, h('a', { href: `${BASE}/privacy/?lang=en`, target: '_blank', rel: 'noopener' }, 'Open the privacy policy')), update: missing.update }));
	out.el.prepend(missing.el);
	missing.update();
	return out;
}

function versions() {
	return stats.History.map((x, i) => ({ ...x, diff: changes(stats.History[i + 1]?.Values ?? (x.Rev === 1 ? {} : x.Values), x.Values) }));
}

function historyPage() {
	const list = lazy(() => [stats.History.map((x) => x.Rev), saved.Rev], () => rows(versions().map((v) => h('div', { class: 'ver' },
		h('div', { class: 'ver-h' }, h('div', null, h('b', null, `Version ${v.Rev}`), v.Rev === saved.Rev ? h('span', { class: 'tag' }, 'Live now') : null, h('time', null, `${when(v.At)} by ${v.By || 'the admin key'}`)),
			v.Rev === saved.Rev ? null : h('button', { class: 'btn', type: 'button', onclick: () => commit(v.Values, { title: `Restore version ${v.Rev}?`, intro: 'This changes the following for everyone right away. The current version stays in the history.', ok: 'Restore', done: `Version ${v.Rev} is live again.` }) }, 'Restore')),
		diffList(v.diff, 6))), 'Nothing saved yet. The site uses the defaults. Your first save appears here.'));
	return {
		el: h('div', { class: 'stack narrow' }, panel('Saved versions', list.el), panel('Back to defaults', h('p', { class: 'muted' }, 'Resets every setting in this panel for everyone, including the privacy contact. Announcements, administrators and what people saved themselves stay.'), h('button', { class: 'btn bad', type: 'button', onclick: () => commit({}, { title: 'Reset everything to the defaults?', intro: 'This resets all of these for everyone right away. You can restore the current version from this page afterwards.', ok: 'Reset everything', danger: true, type: 'RESET', done: 'Everything is back to the defaults.' }) }, 'Restore all defaults'))),
		update: list.update,
	};
}

function adminsPage() {
	const ERR = { 'no-account': 'Nobody has an account with this email yet. Ask them to create one in Settings first.', already: 'This account is already an administrator.', 'bad-email': 'Check the email address.' };
	const input = h('input', { type: 'email', id: 'adm-mail', placeholder: 'name@example.com', autocomplete: 'off' });
	const error = h('p', { class: 'no', role: 'alert' });
	const button = h('button', { class: 'btn main' }, 'Give admin rights');
	const grant = async (Email, Sure) => {
		const r = await put('grant', { Email, Sure }).catch(() => ({ body: { Error: 'network' } }));
		if (r.body.Error === 'unverified') {
			if (await ask(root, { title: 'This email was never confirmed', text: `Someone else could have registered ${Email}. The account was created on ${when(r.body.At)}. Continue only if the person told you they created it.`, ok: 'Give admin rights', danger: true })) return grant(Email, true);
			return;
		}
		if (r.body.Error) {
			error.textContent = ERR[r.body.Error] ?? 'That did not work. Try again.';
			return;
		}
		input.value = '';
		toast(`${Email} is now an administrator.${r.body.Sent ? ' We emailed them.' : ' Tell them yourself, we cannot email this address.'}`);
		await Promise.all([loadAdmins(), refresh()]);
	};
	const submit = async (e) => {
		e.preventDefault();
		error.textContent = '';
		const Email = input.value.trim().toLowerCase();
		if (!/^\S+@\S+\.\S+$/.test(Email)) {
			error.textContent = ERR['bad-email'];
			return;
		}
		if (!await ask(root, { title: `Make ${Email} an administrator?`, text: 'They can see the statistics and change the site for everyone. They cannot add or remove administrators.', ok: 'Give admin rights' })) return;
		button.disabled = true;
		await grant(Email, false);
		button.disabled = false;
	};
	const remove = async (a) => {
		if (!await ask(root, { title: `Remove ${a.Email}?`, text: 'They lose access to this panel right away. Their own account and favorites stay.', ok: 'Remove access', danger: true })) return;
		const r = await put('revoke', { Uid: a.Uid }).catch(() => ({ body: { Error: 'network' } }));
		toast(r.body.Error ? 'That did not work. Try again.' : `${a.Email} is no longer an administrator.`, !!r.body.Error);
		await Promise.all([loadAdmins(), refresh()]);
	};
	const list = lazy(() => admins, () => (admins ? h('div', { class: 'people' }, admins.map((a) => h('div', { class: 'person' }, h('span', { class: 'pic' }, a.Email[0].toUpperCase()), h('div', null, h('b', null, a.Email), h('span', { class: 'tag' }, a.Role === 'owner' ? 'Owner' : 'Administrator'), h('div', { class: 'facts' }, state(a.Verified, 'Email confirmed', 'Email not confirmed'), state(a.Totp, '2FA on', '2FA off, cannot open the panel yet'))), a.Role === 'owner' ? null : h('button', { class: 'btn', type: 'button', onclick: () => remove(a) }, 'Remove access')))) : skeleton(2)));
	return {
		el: h('div', { class: 'stack narrow' }, panel('Add an administrator', h('p', { class: 'muted' }, 'They need an account on the site and two-factor sign-in.'), h('form', { class: 'give', novalidate: true, onsubmit: submit }, h('label', { for: 'adm-mail', class: 'sr' }, 'Email of the account'), input, button), error), panel('Who has access', list.el)),
		update: list.update,
	};
}

export function openAdmin(shadow, scroller, opts = {}) {
	root = shadow;
	pane = scroller;
	onPage = opts.onPage ?? (() => {});
	if (PAGES.some((p) => p.id === opts.page)) page = opts.page;
	app = h('div', { id: 'app' });
	root.append(app);
	const onLeave = (e) => started && changes(saved.Values, draft).length && e.preventDefault();
	const onKey = (e) => {
		if (e.key === 'Escape') root.querySelector('.shade.on')?.click();
	};
	const onSeen = () => document.visibilityState === 'visible' && refresh();
	addEventListener('beforeunload', onLeave);
	addEventListener('keydown', onKey);
	document.addEventListener('visibilitychange', onSeen);
	const timer = setInterval(refresh, 10000);
	const check = setInterval(() => started && document.visibilityState === 'visible' && loadSources(), 60000);
	start();
	return () => {
		clearInterval(timer);
		clearInterval(check);
		removeEventListener('beforeunload', onLeave);
		removeEventListener('keydown', onKey);
		document.removeEventListener('visibilitychange', onSeen);
		current?.leave?.();
		app.remove();
		started = false;
		root = null;
		shell = null;
		current = null;
	};
}

export function setKey(v) {
	key = v;
}
