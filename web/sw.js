const SHELL = 'shell-v82';
const API = 'api-v1';
const shell = ['/', '/app.css', '/modern.css', '/voice.css', '/design.js', '/vendor/geist/geist.css', '/vendor/geist/latin.woff2', '/vendor/geist/latin-ext.woff2', '/manifest.webmanifest', '/icons/icon.svg?v=4', '/js/app.js', '/js/core/dom.js', '/js/core/design.js', '/js/core/i18n.js', '/js/core/store.js', '/js/core/api.js', '/js/core/live.js', '/js/core/location.js', '/js/core/format.js', '/js/core/catalog.js', '/js/core/text.js', '/js/ui/map.js', '/js/ui/sheet.js', '/js/ui/titlebar.js', '/js/ui/components.js', '/js/views/home.js', '/js/views/shared.js', '/js/views/tracker.js', '/js/views/notify.js', '/js/views/stop.js', '/js/views/timetable.js', '/js/views/update.js', '/js/core/version.js', '/js/core/clock.js', '/js/core/predict.js', '/js/core/remote.js', '/js/core/hub.js', '/js/core/notices.js', '/js/core/favorites.js', '/js/core/sides.js', '/js/core/ways.js', '/js/core/path.js', '/js/core/streets.js', '/js/core/stopspots.js', '/js/core/plans.js', '/js/core/feed.js', '/js/core/traffic.js', '/js/core/signs.js', '/js/core/iconset.js', '/js/core/abroad.js', '/admin/places.js', '/js/ui/planask.js', '/js/core/layout.js', '/js/ui/sorter.js', '/js/core/i18n-account.js', '/js/core/i18n-hub.js', '/js/ui/dialog.js', '/js/core/account.js', '/js/core/sync.js', '/js/core/merge.js', '/js/core/mirror.js', '/js/core/newcomer.js', '/js/core/i18n-sync.js', '/js/core/i18n-help.js', '/js/core/ask.js', '/js/core/say.js', '/js/core/spot.js', '/js/core/names.js', '/js/core/i18n-voice.js', '/js/ui/voice.js', '/js/views/smart.js', '/js/views/syncopts.js', '/js/views/account.js', '/js/views/sync.js', '/js/ui/notice.js', '/js/core/arrival.js', '/js/core/prefs.js', '/js/core/i18n-settings.js', '/js/views/trip.js', '/js/views/trains.js', '/js/views/planner.js', '/js/views/lines.js', '/js/views/line.js', '/js/views/disruptions.js', '/js/views/settings.js', '/js/views/onboarding.js', '/js/views/debug.js', '/js/views/settings-items.js', '/js/core/haptic.js', '/js/core/motion.js', '/js/core/words.js', '/js/core/widgets.js', '/js/core/borders.js', '/js/core/find.js'];
// Large, or missing when a server runs the engine: saved when they can be, and never stop the rest.
const extra = ['/engine/worker.js', '/engine/spoje_engine.js', '/engine/spoje_engine_bg.wasm', '/vendor/maplibre-gl.js', '/vendor/maplibre-gl.css', ...['Bus2D', 'BusIcon3D', 'BusStopCity', 'SADMainStation', 'SmallBusCityStop', 'SmallSADStop', 'TrafficCone', 'TrafficJam', 'Train2D', 'TrainIcon3D', 'TrainStation', 'Tram2D', 'Tram2DPantograph', 'TramIcon3D', 'TrolleybusIcon3D', 'ZSSKStopSmall'].flatMap((n) => [`/icons/set/light/${n}.png`, `/icons/set/dark/${n}.png`])];

self.addEventListener('install', (e) => {
	e.waitUntil(caches.open(SHELL).then((c) => Promise.all([c.addAll(shell), ...extra.map((x) => c.add(x).catch(() => {}))])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
	e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== API && k !== 'timetables').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function trim() {
	const c = await caches.open(API);
	const keys = await c.keys();
	for (const k of keys.slice(0, Math.max(0, keys.length - 300))) await c.delete(k);
}

async function networkFirst(req) {
	const c = await caches.open(API);
	try {
		const res = await fetch(req, { signal: AbortSignal.timeout(8000) });
		if (res.ok) {
			const copy = new Response(await res.clone().blob(), { headers: new Headers({ 'content-type': res.headers.get('content-type') ?? 'application/json', 'x-stored-at': String(Date.now()) }) });
			c.put(req, copy).then(trim);
		}
		return res;
	} catch (e) {
		const hit = await c.match(req);
		if (!hit) throw e;
		const headers = new Headers(hit.headers);
		headers.set('x-cached-at', hit.headers.get('x-stored-at') ?? '0');
		return new Response(await hit.blob(), { headers });
	}
}

async function cacheFirst(req) {
	const c = await caches.open(SHELL);
	const hit = await c.match(req);
	if (hit) {
		fetch(req).then((res) => res.ok && c.put(req, res.clone())).catch(() => {});
		return hit;
	}
	const res = await fetch(req);
	if (res.ok) c.put(req, res.clone());
	return res;
}

// A connection that is there but does not answer: for a minute everything comes from the device.
let stuck = 0;

async function freshFirst(req) {
	const c = await caches.open(SHELL);
	if (Date.now() < stuck) {
		const hit = await c.match(req, { ignoreSearch: true });
		if (hit) return hit;
	}
	try {
		const res = await fetch(req, { cache: 'no-cache', signal: AbortSignal.timeout(4000) });
		if (res.ok) c.put(req, res.clone());
		return res;
	} catch (e) {
		if (e?.name === 'TimeoutError') stuck = Date.now() + 60000;
		const hit = await c.match(req, { ignoreSearch: true });
		if (hit) return hit;
		throw e;
	}
}

self.addEventListener('fetch', (e) => {
	const url = new URL(e.request.url);
	if (e.request.method !== 'GET' || url.origin !== location.origin) return;
	if (url.pathname.startsWith('/download/') || url.pathname.startsWith('/install') || url.pathname.startsWith('/up/') || url.pathname.startsWith('/data/') || url.pathname.startsWith('/sync/') || url.pathname.startsWith('/hub/') || url.pathname.startsWith('/account/') || url.pathname.startsWith('/privacy') || url.pathname.startsWith('/admin')) return;
	if (url.pathname.startsWith('/api/')) {
		if (url.pathname.startsWith('/api/vehicles') || url.pathname.startsWith('/api/push')) return;
		e.respondWith(networkFirst(e.request));
		return;
	}
	if (e.request.mode === 'navigate') {
		const quick = new Promise((ok) => setTimeout(ok, Date.now() < stuck ? 0 : 3000)).then(async () => {
			const hit = await caches.match('/');
			if (hit) stuck = Date.now() + 60000;
			return hit ?? new Promise(() => {});
		});
		e.respondWith(Promise.race([fetch(e.request).catch(() => caches.match('/')), quick]));
		return;
	}
	e.respondWith(url.pathname.startsWith('/vendor/') ? cacheFirst(e.request) : freshFirst(e.request));
});

self.addEventListener('push', (e) => {
	let d = {};
	try { d = e.data.json(); } catch {}
	e.waitUntil(self.registration.showNotification(d.title ?? 'Spoje', { body: d.body ?? '', tag: d.tag, renotify: !!d.tag, icon: '/icons/icon-192.png', badge: '/icons/icon.svg', silent: !!d.silent, vibrate: d.vibrate === false || d.silent ? undefined : [120, 60, 120], requireInteraction: !!d.urgent, data: { url: d.url ?? '/' } }));
});

self.addEventListener('notificationclick', (e) => {
	e.notification.close();
	const url = e.notification.data?.url ?? '/';
	e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
		for (const c of list) {
			if ('focus' in c) {
				c.navigate(url);
				return c.focus();
			}
		}
		return self.clients.openWindow(url);
	}));
});
