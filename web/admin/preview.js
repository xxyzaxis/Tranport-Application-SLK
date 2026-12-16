import { cfg } from '/js/core/remote.js';
import { api } from '/js/core/api.js';
import { loadCatalog } from '/js/core/catalog.js';
import { seedTrip, observe, place } from '/js/core/predict.js';
import { initMap, whenMap, setMapPrefs, setStops, setMajor, setVehicles, setLines, setSelected, setMe, themeChanged } from '/js/ui/map.js';
import { vehicleItem } from '/js/views/shared.js';

const CENTER = { Lat: 49.2231, Lon: 18.7396 };
const PROVIDERS = ['dpmz'];
const COLORS = ['#0a84ff', '#e5332a', '#00a99d', '#d49b00', '#5e5ce6', '#ff6b00'];
const M = 111320;
const kind = new URLSearchParams(location.search).get('preview');
const view = { Zoom: 15.5, Late: true, Selected: false, Lines: true, Theme: '' };
let demo = [];
let live = [];
let lines = [];

const tell = (m) => window.parent.postMessage(m, location.origin);
const dist = (a, b) => Math.hypot((a[0] - b[0]) * M, (a[1] - b[1]) * M * Math.cos(a[0] * Math.PI / 180));

function track(shape) {
	const cum = [0];
	for (let i = 1; i < shape.length; i++) cum.push(cum[i - 1] + dist(shape[i - 1], shape[i]));
	const len = cum.at(-1);
	const at = (s) => {
		const x = Math.max(0, Math.min(len, s));
		let i = 1;
		while (i < cum.length - 1 && cum[i] < x) i++;
		const a = shape[i - 1], b = shape[i];
		const f = cum[i] > cum[i - 1] ? (x - cum[i - 1]) / (cum[i] - cum[i - 1]) : 0;
		const heading = (Math.atan2((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]) * 180 / Math.PI + 360) % 360;
		return { Lat: a[0] + (b[0] - a[0]) * f, Lon: a[1] + (b[1] - a[1]) * f, Heading: heading };
	};
	return { len, at, cum };
}

function theme(v) {
	if (v) document.documentElement.dataset.theme = v;
	else delete document.documentElement.dataset.theme;
	themeChanged();
}

async function pattern(id) {
	const l = await api(`/api/lines/dpmz/${id}`, { ttl: 3600000 });
	const p = [...l.Patterns].filter((x) => x.ShapeExact).sort((a, b) => b.Stops.length - a.Stops.length)[0];
	return p ? { Id: id, Shape: p.Shape, Stops: p.Stops } : null;
}

async function mapScene() {
	lines = (await Promise.all(['3', '4', '6', '14', '22', '26'].map((id) => pattern(id).catch(() => null)))).filter(Boolean).map((l, i) => ({ ...l, Color: COLORS[i], Track: track(l.Shape) }));
	const stops = new Map(lines.flatMap((l) => l.Stops).map((s) => [s.Id, s]));
	api('/api/stops/major', { ttl: 3600000, params: { providers: PROVIDERS } }).then((r) => setMajor(r.Stops ?? []), () => {});
	const drawLines = () => setLines(view.Lines ? lines.map((l, i) => ({ Shape: l.Shape, Color: l.Color, K: i, Group: l.Id })) : []);
	const near = (a, b) => dist([a.Lat, a.Lon], [b.Lat, b.Lon]);
	const busiest = (list, r) => [...list].map((v) => ({ v, n: list.filter((x) => near(x, v) < r).length })).sort((a, b) => b.n - a.n || near(a.v, CENTER) - near(b.v, CENTER))[0]?.v;
	let aimed = false;
	const aim = () => {
		const at = busiest(live.length ? live : demo, view.Zoom > 16 ? 150 : 600);
		if (!at) return;
		CENTER.Lat = at.Lat;
		CENTER.Lon = at.Lon;
		map?.easeTo({ center: [at.Lon, at.Lat], zoom: view.Zoom, duration: aimed ? 500 : 0 });
		aimed = true;
	};
	const draw = () => {
		const list = (live.length ? live : demo).map((v, i) => ({ ...v, Delay: view.Late && i % 3 === 0 ? 600 : 0 }));
		const picked = view.Selected ? [...list].sort((a, b) => dist([a.Lat, a.Lon], [CENTER.Lat, CENTER.Lon]) - dist([b.Lat, b.Lon], [CENTER.Lat, CENTER.Lon]))[0] : null;
		setSelected(picked ? { ...picked, Delay: 0 } : null);
		setVehicles(list);
	};
	let empty = 0;
	const poll = async () => {
		const r = await api('/api/vehicles', { params: { bbox: '49.1,18.6,49.3,18.9', providers: PROVIDERS, estimated: 0 } }).catch(() => null);
		live = (r?.Vehicles ?? []).filter((v) => v.Kind === 'live').map(vehicleItem).sort((a, b) => a.Key.localeCompare(b.Key));
		if (!live.length && ++empty < 4) return setTimeout(poll, 2500);
		if (!live.length) {
			const t = Date.now() / 1000;
			demo = lines.flatMap((l, i) => [0, .33, .66].map((f, k) => ({ Key: `demo-${l.Id}-${k}`, Id: '', Mode: i % 2 ? 'trolleybus' : 'bus', Kind: 'live', Label: l.Id, Color: l.Color, ...l.Track.at((f * l.Track.len + t * 7) % l.Track.len) })));
		}
		tell({ spojeNote: live.length ? `${live.length} real buses, live` : 'No buses are running right now, so these are sample buses.' });
		draw();
		const box = map?.getBounds();
		if (!aimed || box && !(live.length ? live : demo).some((v) => box.contains([v.Lon, v.Lat]))) aim();
	};
	setStops([...stops.values()].map((s) => ({ Id: s.Id, Name: s.Name, Lat: s.Lat, Lon: s.Lon, Platform: true })));
	drawLines();
	tell({ spojeNote: 'Looking for buses' });
	await poll();
	setInterval(() => !document.hidden && poll(), 8000);
	return (key) => {
		if (key === 'Zoom') aim();
		else if (key === 'Lines') drawLines();
		else if (key === 'Blink') {
			setVehicles([]);
			setTimeout(draw, cfg('FadeMs') + 250);
		}
		else draw();
	};
}

async function samples() {
	const r = await api('/api/vehicles', { params: { bbox: '49.1,18.6,49.3,18.9', providers: PROVIDERS, estimated: 0 } });
	return r.Vehicles.filter((v) => v.Kind === 'live' && v.Trip && v.Progress).map((v) => ({ ...vehicleItem(v), Label: v.Line?.Name ?? '' }));
}

async function motionScene() {
	tell({ spojeNote: 'Looking for a bus' });
	let first = [];
	for (let i = 0; i < 8 && !first.length; i++) {
		if (i) await new Promise((done) => setTimeout(done, 2500));
		first = await samples().catch(() => []);
	}
	return first.length ? realScene(first) : sampleScene();
}

function realScene(list) {
	const used = new Set();
	let bus = null;
	let seen = null;
	let off = [];
	let drawn = 0;
	let cam = 0;
	const say = () => tell({ spojeNote: off.length ? `Line ${bus.Label}. At the last report it was drawn ${off.at(-1)} m off, ${Math.round(off.reduce((a, x) => a + x, 0) / off.length)} m on average over ${off.length} ${off.length === 1 ? 'report' : 'reports'}.` : `Line ${bus.Label}, a real bus. Waiting for its next report.` });
	const pick = (from) => {
		const free = from.filter((v) => !used.has(v.Key));
		const pool = free.length ? free : from;
		bus = pool.find((v) => !v.AtStop) ?? pool[0];
		if (!bus) return;
		used.add(bus.Key);
		seen = null;
		off = [];
		setMe(null);
		const mine = bus.Key;
		api(`/api/trips/${bus.Provider}/${encodeURIComponent(bus.Trip)}`, { params: { static: 1 }, ttl: 3600000 }).then((t) => {
			if (bus.Key !== mine) return;
			seedTrip(bus.Provider, bus.Trip, t);
			setLines([{ Shape: t.Shape, Color: bus.Color, K: 0, Group: 'a' }]);
			setStops(t.Stops.map((x) => ({ Id: x.Id, Name: x.Name, Lat: x.Lat, Lon: x.Lon, Platform: true })));
		}, () => {});
		map?.jumpTo({ center: [bus.Lon, bus.Lat] });
		take(bus);
		say();
	};
	const take = (v) => {
		if (seen && v.Ts <= seen.Ts) return;
		const guess = seen ? place(v.Key, v.Ts * 1000) : null;
		if (guess && (v.Lat !== seen.Lat || v.Lon !== seen.Lon || v.AtStop)) off.push(Math.round(dist([guess.Lat, guess.Lon], [v.Lat, v.Lon])));
		if (off.length > 40) off.shift();
		seen = v;
		observe(v);
		if (view.Dot) setMe(v);
		say();
	};
	const poll = async () => {
		const now = await samples().catch(() => null);
		if (!now) return;
		list = now;
		const same = now.find((v) => v.Key === bus?.Key);
		if (same) take(same);
		else if (now.length) pick(now);
	};
	const frame = (now) => {
		requestAnimationFrame(frame);
		if (document.hidden || !seen || now - drawn < 60) return;
		drawn = now;
		const at = place(seen.Key) ?? seen;
		setVehicles([{ ...seen, Key: 'drawn', Id: '', Trip: '', Delay: 0, Lat: at.Lat, Lon: at.Lon, Heading: at.Heading ?? seen.Heading }]);
		if (now - cam > 900) {
			cam = now;
			map?.easeTo({ center: [at.Lon, at.Lat], duration: 1000, easing: (x) => x });
		}
	};
	pick(list);
	setInterval(() => !document.hidden && poll(), 4000);
	requestAnimationFrame(frame);
	return (key) => {
		if (key === 'Next') pick(list);
		if (key === 'Dot') setMe(view.Dot ? seen : null);
	};
}

async function sampleScene() {
	const l = await pattern('4') ?? await pattern('3');
	const tr = track(l.Shape);
	const marks = [];
	let from = 0;
	for (const s of l.Stops) {
		let best = null;
		for (let i = 0; i < l.Shape.length; i++) {
			if (tr.cum[i] < from) continue;
			const d = dist(l.Shape[i], [s.Lat, s.Lon]);
			if (!best || d < best.d) best = { d, s: tr.cum[i] };
			if (tr.cum[i] > from + 2500) break;
		}
		if (!best) continue;
		from = best.s;
		marks.push({ ...s, S: best.s });
	}
	setLines([{ Shape: l.Shape, Color: '#0a84ff', K: 0, Group: 'a' }]);
	setStops(marks.map((s) => ({ Id: s.Id, Name: s.Name, Lat: s.Lat, Lon: s.Lon, Platform: true })));
	const map = await whenMap();
	let run = 0;
	const start = () => {
		const trip = `demo${++run}`;
		const t0 = Date.now() / 1000;
		let clock = t0;
		const stops = marks.map((m, i) => {
			if (i) clock += (m.S - marks[i - 1].S) / 7.5 + 18;
			return { Seq: i + 1, Lat: m.Lat, Lon: m.Lon, Arr: clock, Dep: clock + 15 };
		});
		seedTrip('demo', trip, { Line: { Mode: 'bus' }, Shape: l.Shape, Stops: stops });
		return { trip, i: 1, s: marks[0].S, v: 0, wait: 4, red: marks[0].S + 260, at: 0, sent: 0, cam: 0, err: [] };
	};
	let bus = start();
	let last = performance.now();
	const key = () => `demo|${bus.trip}`;
	const frame = (now) => {
		requestAnimationFrame(frame);
		const dt = Math.min(.1, (now - last) / 1000);
		last = now;
		if (document.hidden) return;
		const next = marks[bus.i];
		if (!next) {
			bus = start();
			return;
		}
		const gap = Math.min(next.S, bus.red > bus.s ? bus.red : Infinity) - bus.s;
		if (bus.wait > 0) bus.wait -= dt;
		else if (gap < .6) {
			if (next.S - bus.s < 1) {
				bus.wait = 12 + (bus.i * 7) % 11;
				bus.i++;
			} else {
				bus.wait = 14;
				bus.red = bus.s + 900;
			}
			bus.v = 0;
		} else {
			const limit = Math.min(11, Math.sqrt(2 * .9 * gap) + .3);
			bus.v = bus.v < limit ? Math.min(limit, bus.v + .9 * dt) : limit;
			bus.s += bus.v * dt;
		}
		const real = tr.at(bus.s);
		const t = Date.now();
		if (t - bus.sent > 8000) {
			bus.sent = t;
			bus.told = real;
			setMe(view.Dot ? real : null);
			const atStop = bus.wait > 0 && Math.abs(marks[bus.i - 1].S - bus.s) < 3;
			observe({ Key: key(), Provider: 'demo', Trip: bus.trip, Mode: 'bus', Kind: 'live', Lat: real.Lat, Lon: real.Lon, Ts: t / 1000, Delay: 0, StopSeq: bus.i, AtStop: atStop, Progress: [1, 2] });
		}
		const guess = place(key(), t);
		if (!guess) return;
		if (now - bus.at > 60) {
			bus.at = now;
			const gone = dist([real.Lat, real.Lon], [guess.Lat, guess.Lon]);
			bus.err.push(gone);
			if (bus.err.length > 160) bus.err.shift();
			setVehicles([
				{ Key: 'drawn', Id: '', Mode: 'bus', Kind: 'live', Label: l.Id, Color: '#ff6b00', ...guess },
			]);
			if (now - bus.cam > 900 && map) {
				bus.cam = now;
				map.easeTo({ center: [guess.Lon, guess.Lat], duration: 1000, easing: (x) => x });
				tell({ spojeNote: `No buses are running now, so this is a made-up bus. It is drawn ${Math.round(bus.err.reduce((a, x) => a + x, 0) / bus.err.length)} m off on average.` });
			}
		}
	};
	requestAnimationFrame(frame);
	return (key) => {
		if (key === 'Next') bus = start();
		if (key === 'Dot') setMe(view.Dot ? bus.told ?? null : null);
	};
}

const catalog = await loadCatalog();
setMapPrefs({ Style: 'auto', Buildings: false, Colors: 'line', Labels: true, LateMin: 5, Platforms: false, Routes: true, Predict: false });
await initMap(document.getElementById('map'), { center: CENTER, zoom: kind === 'motion' ? 16.5 : view.Zoom, styles: catalog.Map });
const map = await whenMap();
document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
let apply = () => {};
addEventListener('message', (e) => {
	if (e.origin !== location.origin || e.source !== window.parent || !e.data?.spojeScene) return;
	for (const [k, v] of Object.entries(e.data.spojeScene)) {
		if (view[k] === v) continue;
		view[k] = v;
		if (k === 'Theme') theme(v);
		else apply(k);
	}
});
try {
	apply = await (kind === 'motion' ? motionScene() : mapScene());
} catch {
	tell({ spojeNote: 'The preview could not load bus data. Try again later.' });
}
tell({ spojeReady: 1 });
