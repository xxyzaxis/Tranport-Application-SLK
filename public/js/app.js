import { h, icon, logo, appIcon, patch, toast, motionOk } from './core/dom.js';
import { modern } from './core/design.js';
import { t, lang } from './core/i18n.js';
import { store } from './core/store.js';
import { loadCatalog, city, getCatalog } from './core/catalog.js';
import { initMap, themeChanged, clearLayers, setMapPrefs, setMe, flyTo, getCamera, restoreCamera } from './ui/map.js';
import { requestPosition } from './core/location.js';
import { initSheet, setSnap, reapply } from './ui/sheet.js';
import { startTracker } from './views/tracker.js';
import { startClock, setServerTime } from './core/clock.js';
import { inBrowser } from './core/api.js';
import { pref, pruneHistory, renewPlanner } from './core/prefs.js';
import { cfg, onRemote, preview } from './core/remote.js';
import { ordered, tabOn } from './core/layout.js';
import { startNotice } from './ui/notice.js';

const tabsEl = document.getElementById('tabs');
const viewEl = document.getElementById('view');
const ALL_TABS = [
	{ Id: 'city', Icon: 'city', Label: 'City' },
	{ Id: 'trains', Icon: 'train', Label: 'Trains' },
	{ Id: 'sad', Icon: 'coach', Label: 'SAD' },
	{ Id: 'planner', Icon: 'route', Label: 'Planner' },
	{ Id: 'settings', Icon: 'gear', Label: 'Settings' },
	{ Id: 'admin', Icon: 'shield', Label: 'A_Admin' },
];
const mayAdmin = () => !preview && !!store.Get('sync')?.Role;
const HIDES = { trains: 'TabTrains', sad: 'TabSad', planner: 'TabPlanner' };
let tabs = ALL_TABS.filter((tb) => tb.Id !== 'admin');
const loaders = {
	city: () => import('./views/home.js'),
	sad: () => import('./views/home.js'),
	trains: () => import('./views/trains.js'),
	planner: () => import('./views/planner.js'),
	stop: () => import('./views/stop.js'),
	timetable: () => import('./views/timetable.js'),
	trip: () => import('./views/trip.js'),
	line: () => import('./views/line.js'),
	lines: () => import('./views/lines.js'),
	disruptions: () => import('./views/disruptions.js'),
	settings: () => import('./views/settings.js'),
	sync: () => import('./views/sync.js'),
	widget: () => import('./views/widget.js'),
	admin: () => import('./views/admin.js'),
};

let current = null;
let currentTab = sessionStorage.getItem('sp.tab') || (pref('StartMode') === 'last' && localStorage.getItem('sp.lastTab')) || store.Get('settings').StartTab || 'city';
// After a reload the screens opened before are still in the browser's history.
let depth = history.state?.I ?? 0;
let reach = depth;
let mountId = 0;
// How the next screen change animates: 'fwd' (opened something), 'back', 'tab', 'fade' or 'none'.
let navDir = 'none';
let frameCity = false;
let tabCamera = null;
let shown = '';

function openStart() {
	const want = store.Get('settings').StartTab || 'city';
	const tab = tabs.some((tb) => tb.Id === want) ? want : 'city';
	frameCity = tab === 'city';
	go(tab, { root: true });
}

function applyTheme() {
	const s = store.Get('settings');
	const th = s.Theme;
	if (th === 'system') delete document.documentElement.dataset.theme;
	else document.documentElement.dataset.theme = th;
	if (s.Accent && s.Accent !== 'blue') document.documentElement.dataset.accent = s.Accent;
	else delete document.documentElement.dataset.accent;
	document.documentElement.lang = lang();
	document.documentElement.classList.toggle('large', s.TextSize === 'large');
	document.documentElement.classList.toggle('compact', pref('Density', s) === 'compact');
	document.documentElement.classList.toggle('reduce-motion', pref('Motion', s) === 'reduce');
	setMapPrefs({ ...pref('Map', s), ...Object.fromEntries(['Style', 'Buildings', 'Colors', 'Labels', 'LateMin', 'Rotate', 'Start', 'StopSize', 'FavStars', 'Platforms', 'Routes', 'Predict'].map((k) => [k, pref(`Map.${k}`, s)])) });
	themeChanged();
	if (!preview) drawAppIcon().catch(() => {});
	const back = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
	for (const m of document.querySelectorAll('meta[name=theme-color]')) m.content = back;
}

let iconDrawn = '';

// The icon in the browser tab, and on Windows the one in the taskbar and shortcuts, follows the app color.
async function drawAppIcon() {
	const css = getComputedStyle(document.documentElement);
	const accent = store.Get('settings').Accent || 'blue';
	const color = accent === 'blue' ? '#1769e8' : css.getPropertyValue('--acc').trim();
	const ink = accent === 'blue' ? '#ffffff' : css.getPropertyValue('--acc-ink').trim();
	const key = `${color}|${ink}`;
	if (iconDrawn === key) return;
	const first = !iconDrawn;
	iconDrawn = key;
	const link = document.querySelector('link[rel=icon]');
	if (link) link.href = `data:image/svg+xml,${encodeURIComponent(appIcon(color, ink, 64))}`;
	const invoke = window.__TAURI__?.core?.invoke ?? window.__TAURI_INTERNALS__?.invoke;
	if (!invoke || /android|iphone|ipad/i.test(navigator.userAgent)) return;
	const saved = localStorage.getItem('sp.appicon.2');
	if (first && accent === 'blue' && !saved) return;
	const img = new Image(256, 256);
	img.src = `data:image/svg+xml,${encodeURIComponent(appIcon(color, ink, 256))}`;
	await img.decode();
	const c = document.createElement('canvas');
	c.width = c.height = 256;
	const g = c.getContext('2d');
	g.drawImage(img, 0, 0, 256, 256);
	const png = [...new Uint8Array(await (await new Promise((ok) => c.toBlob(ok, 'image/png'))).arrayBuffer())];
	await invoke('app_icon', { png, save: saved !== key });
	localStorage.setItem('sp.appicon.2', key);
}

// What exists for everyone, then what this person wants in the menu and in which order.
function pickTabs() {
	tabs = ordered(ALL_TABS, pref('Layout.Tabs')).filter((tb) => (tb.Id === 'admin' ? mayAdmin() : (!HIDES[tb.Id] || cfg(HIDES[tb.Id])) && tabOn(tb.Id)));
}

function applyRemoteConfig() {
	pickTabs();
	document.documentElement.style.setProperty('--t-page', `${cfg('PageMs')}ms`);
	if (!tabs.some((tb) => tb.Id === currentTab)) currentTab = 'city';
	applyTheme();
	renderTabs();
}

let drawnTabs = '';

function renderTabs() {
	const key = `${tabs.map((tb) => tb.Id)}|${lang()}`;
	if (key === drawnTabs) {
		for (const b of tabsEl.children) b.setAttribute('aria-selected', b.dataset.tab === currentTab ? 'true' : 'false');
		return;
	}
	drawnTabs = key;
	patch(tabsEl, tabs.map((tb) => h('button', { role: 'tab', 'data-tab': tb.Id, 'aria-selected': tb.Id === currentTab ? 'true' : 'false', 'aria-label': t(tb.Label), onclick: () => {
		frameCity = tb.Id === 'city';
		go(tb.Id, { root: true });
	} }, h('span', { class: 'ti' }, icon(tb.Icon, 'nav')), h('span', null, t(tb.Label)))));
}

export function go(hash, { root = false, replace = false } = {}) {
	const target = '#' + hash.replace(/^#/, '');
	if (root) depth = 0;
	else if (!replace && location.hash !== target) depth++;
	if (!replace) reach = depth;
	if (location.hash === target) {
		navDir = 'none';
		return route();
	}
	navDir = root ? 'tab' : replace ? 'fade' : 'fwd';
	if (replace || root) history.replaceState({ I: depth }, '', target);
	else history.pushState({ I: depth }, '', target);
	route();
}

export function back() {
	if (depth > 0) {
		history.back();
	} else {
		go(currentTab, { root: true });
	}
}

function parse() {
	const raw = location.hash.replace(/^#/, '') || currentTab;
	const [name, ...rest] = raw.split('/');
	let args = null;
	try {
		args = rest.map(decodeURIComponent);
	} catch {}
	// A link that was cut off in the middle.
	if (!args) return { Name: 'city', Args: [] };
	return { Name: loaders[name] && (name !== 'admin' || mayAdmin()) && (!HIDES[name] || cfg(HIDES[name])) ? name : 'city', Args: args };
}

async function route() {
	dispatchEvent(new CustomEvent('depth', { detail: { Back: depth > 0, Forward: depth < reach } }));
	const { Name, Args } = parse();
	if (tabs.some((tb) => tb.Id === Name)) {
		currentTab = Name;
		sessionStorage.setItem('sp.tab', Name);
		if (Name !== 'admin') localStorage.setItem('sp.lastTab', Name);
	}
	// The address can be empty (the first screen), so the other devices are told the real one.
	dispatchEvent(new CustomEvent('navigated', { detail: location.hash.length > 1 ? location.hash : `#${Name}` }));
	renderTabs();
	const id = ++mountId;
	const dir = navDir;
	navDir = 'none';
	const isTab = tabs.some((tb) => tb.Id === Name);
	if (dir === 'fwd' && !isTab && tabs.some((tb) => tb.Id === shown)) tabCamera = { Tab: shown, Cam: getCamera() };
	const goBack = dir === 'back' && isTab && tabCamera?.Tab === Name ? tabCamera.Cam : null;
	if (isTab) tabCamera = null;
	shown = Name;
	const toCity = frameCity && Name === 'city';
	frameCity = false;
	const mod = await loaders[Name]();
	if (id !== mountId) return;
	const ctx = { go, back, Tab: currentTab, Name, setSnap, Refresh: () => route(), ToCity: toCity };
	const swap = () => {
		if (id !== mountId) return;
		try {
			current?.();
		} catch {}
		current = null;
		clearLayers();
		viewEl.scrollTop = 0;
		patch(viewEl);
		current = mod.mount(viewEl, Args, ctx) ?? null;
		if (goBack) restoreCamera(goBack);
	};
	const animate = dir !== 'none' && !document.hidden && motionOk();
	const html = document.documentElement;
	if (animate && document.startViewTransition) {
		html.dataset.nav = dir;
		const vt = document.startViewTransition(swap);
		vt.ready.catch(() => {});
		vt.finished.finally(() => {
			if (id === mountId) delete html.dataset.nav;
		});
	} else {
		swap();
		if (animate) {
			viewEl.classList.remove('nav-in');
			void viewEl.offsetWidth;
			viewEl.dataset.enter = dir;
			viewEl.classList.add('nav-in');
		}
	}
}

async function boot() {
	startClock();
	if (!store.Get('settings').EstOff) store.Update('settings', (x) => { x.ShowEstimated = false; x.EstOff = true; });
	onRemote(applyRemoteConfig);
	let role = store.Get('sync')?.Role ?? '';
	store.On('sync', (v) => {
		if ((v?.Role ?? '') === role) return;
		role = v?.Role ?? '';
		applyRemoteConfig();
		if (!role && location.hash.startsWith('#admin')) go('city', { root: true });
	});
	matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
	store.On('settings', applyTheme);
	const { applyDebug } = await import('./views/debug.js');
	applyDebug();
	store.On('settings', applyDebug);
	if (modern) document.getElementById('dock').prepend(h('button', { class: 'brand', type: 'button', 'aria-label': `Spoje · ${t('StartScreen')}`, title: t('StartScreen'), onclick: openStart }, logo(), h('b', null, 'Spoje')));
	initSheet();
	renderTabs();
	import('./ui/titlebar.js').then((m) => m.startTitleBar({ go, reload: () => location.reload() })).catch(() => {});
	let catalog;
	for (let attempt = 0; !catalog; attempt++) {
		try {
			catalog = await loadCatalog();
		} catch (e) {
			const kind = !navigator.onLine ? 'offline' : String(e?.message ?? '').startsWith('HTTP 5') ? 'server-error' : String(e?.message) === 'timeout' ? 'slow' : 'server';
			let left = 10;
			const count = h('span');
			const retryNow = h('button', { class: 'btn w', style: { marginTop: '14px' } }, t('Retry'));
			patch(viewEl, h('div', { class: 'bootfail', role: 'alert' }, icon(kind === 'offline' ? 'offline' : 'alert'), h('h2', null, t('BootFail')), h('p', null, t(`Net_${kind}`)), h('p', { class: 'muted' }, t('BootFailHelp')), count, retryNow));
			await new Promise((resolve) => {
				const tick = () => {
					count.textContent = t('RetryIn', { n: left });
					if (left-- <= 0) return resolve();
					timer = setTimeout(tick, 1000);
				};
				let timer = 0;
				retryNow.onclick = () => {
					clearTimeout(timer);
					resolve();
				};
				addEventListener('online', () => {
					clearTimeout(timer);
					resolve();
				}, { once: true });
				tick();
			});
			patch(viewEl, h('div', { class: 'empty' }, t('Loading')));
		}
	}
	if (!inBrowser) setServerTime(catalog.Time);
	// A sync link opened on a new device is kept until setup is done, then opens the sync form.
	const syncLink = location.hash.startsWith('#sync/') ? location.hash : '';
	const s = store.Get('settings');
	if (!s.Onboarded || !s.City) {
		if (!s.City) {
			const [hub, newcomer] = await Promise.all([import('./core/hub.js'), import('./core/newcomer.js')]);
			await hub.firstConfig();
			newcomer.seedNewcomer();
		}
		const { runOnboarding } = await import('./views/onboarding.js');
		await runOnboarding(catalog);
		if (syncLink) history.replaceState(null, '', syncLink);
	} else if ((s.Scope ?? 1) < 2) {
		const suggested = catalog.Cities.find((x) => x.Id === s.City)?.Suggested;
		store.Update('settings', (x) => {
			if (suggested) x.Providers = suggested;
			x.Scope = 2;
		});
	}
	pruneHistory();
	renewPlanner();
	// The first screen gets its own address, so the phone's back button returns to it.
	if (location.hash.length < 2) history.replaceState({ I: 0 }, '', `#${currentTab}`);
	const c = city() ?? catalog.Cities[0];
	const pos = pref('UseLocation') ? store.Get('position') : null;
	const start = pref('Map.Start');
	let cam = null;
	try {
		cam = start === 'last' ? JSON.parse(localStorage.getItem('sp.camera') ?? 'null') : null;
	} catch {}
	const center = cam?.Lat ? cam : start !== 'city' && pos && Date.now() - pos.At < 3600000 ? pos : c;
	initMap(document.getElementById('map'), { center, zoom: cam?.Zoom ?? 13, styles: catalog.Map }).then(reapply);
	import('./ui/map.js').then((m) => m.onCamera((c2) => localStorage.setItem('sp.camera', JSON.stringify({ Lat: c2.Lat, Lon: c2.Lon, Zoom: Math.round(c2.Zoom * 10) / 10 })))).catch(() => {});
	window.addEventListener('popstate', () => {
		const to = history.state?.I ?? Math.max(0, depth - 1);
		navDir = to > depth ? 'fwd' : 'back';
		depth = to;
		route();
	});
	store.On('settings', (v) => {
		document.documentElement.lang = lang();
		pickTabs();
		renderTabs();
	});
	addEventListener('mapstyle', (e) => store.Update('settings', (x) => { x.Map = { ...x.Map, Style: e.detail }; }));
	addEventListener('maplocate', async () => {
		try {
			const p = await requestPosition();
			setMe(p);
			flyTo(p.Lat, p.Lon, 16);
		} catch {
			toast(t('LocationDenied'));
		}
	});
	const netbar = document.getElementById('netbar');
	addEventListener('net', (e) => {
		const kind = e.detail;
		if (!kind) {
			netbar.hidden = true;
			return;
		}
		patch(netbar, icon(kind === 'offline' ? 'offline' : 'alert'), h('div', { class: 'nb-text' }, h('b', null, t(`Net_${kind}`)), h('span', null, t('NetRetrying'))), h('button', { class: 'nb-btn', type: 'button', onclick: () => route() }, t('Retry')));
		netbar.hidden = false;
	});
	// A minute without a touch: endless animations rest until the next one.
	let quiet = 0;
	const awake = () => {
		document.documentElement.classList.remove('idle');
		clearTimeout(quiet);
		quiet = setTimeout(() => document.documentElement.classList.add('idle'), 60000);
	};
	for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel']) addEventListener(ev, awake, { passive: true, capture: true });
	awake();
	const net = () => document.documentElement.classList.toggle('offline', !navigator.onLine);
	addEventListener('online', net);
	addEventListener('offline', () => {
		net();
		toast(t('OfflineTimetable'));
	});
	net();
	startTracker(go);
	import('./core/sync.js').then((m) => m.startSync()).catch(() => {});
	if (!preview) import('./core/mirror.js').then((m) => m.startMirror((hash) => (hash ? go(hash, { root: ALL_TABS.some((tb) => tb.Id === hash) }) : go(currentTab, { root: true })))).catch(() => {});
	import('./core/hub.js').then((m) => m.startHub()).catch(() => {});
	Promise.all([import('./core/traffic.js'), import('./ui/map.js')]).then(([tr, mp]) => {
		tr.onTraffic(mp.setTraffic);
		tr.startTraffic();
	}).catch(() => {});
	addEventListener('sync-gone', () => toast(t('SY_Gone')));
	if (!preview) Promise.all([import('./ui/planask.js'), import('./core/mirror.js')]).then(([p, m]) => p.startPlans({ open: () => go('planner', { root: true }), follow: () => m.mirroring('Planner') && !m.busy() })).catch(() => {});
	startNotice();
	if ('serviceWorker' in navigator && window.__TAURI_INTERNALS__) {
		navigator.serviceWorker.getRegistrations().then((list) => list.forEach((r) => r.unregister())).catch(() => {});
		if ('caches' in window) caches.keys().then((keys) => keys.forEach((k) => k !== 'timetables' && caches.delete(k))).catch(() => {});
	} else if ('serviceWorker' in navigator && location.protocol !== 'file:') {
		navigator.serviceWorker.register('/sw.js').catch(() => {});
	}
	route();
	setTimeout(() => import('./views/update.js').then((m) => m.checkForUpdate()).catch(() => {}), 4000);
	import('./core/widgets.js').then((m) => m.startWidgets(go)).catch(() => {});
}

export function setTabs() {
	renderTabs();
}

export function notify(text) {
	toast(text);
}

boot();
