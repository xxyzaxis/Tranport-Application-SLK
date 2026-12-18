import { fold, snapTo } from '../core/stopspots.js';
import { store } from '../core/store.js';
import { t, lang } from '../core/i18n.js';
import { delayText } from '../core/format.js';
import { iconPath } from '../core/dom.js';
import { modern, THEMES } from '../core/design.js';
import { cfg, onRemote } from '../core/remote.js';
import { observe, place as predictPlace, predicted as isPredicted } from '../core/predict.js';
import { SIGNS, signOf, signPx, signUrl } from '../core/signs.js';
import { stopFixes } from '../core/api.js';
import { provider } from '../core/catalog.js';
import { iconSrc, replaced } from '../core/iconset.js';
import { riskEvents } from '../core/traffic.js';

const place = (key, t) => (motionOn() ? predictPlace(key, t) : null);
const predicted = (key) => motionOn() && isPredicted(key);
const motionOn = () => prefs.Predict && cfg('LabPredict');

function token(name, fallback) {
	const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
	return /^#|^rgb/.test(v) ? v : fallback;
}

function touch() {
	return matchMedia('(max-width: 899px)').matches;
}

const MODES = ['bus', 'trolleybus', 'tram', 'train', 'metro', 'ferry', 'cable'];

const glyphs = {};
let glyphsReady = null;

// Vehicles on the map are the app's own 3D pictures, white, in the circle of their line.
const PICTURES_3D = { bus: 'BusIcon3D', trolleybus: 'TrolleybusIcon3D', tram: 'TramIcon3D', train: 'TrainIcon3D' };

function pictureGlyph(name) {
	return new Promise((resolve) => {
		const img = new Image();
		img.onload = () => {
			const c = document.createElement('canvas');
			c.width = c.height = 72;
			const k = Math.min(44 / img.naturalWidth, 40 / img.naturalHeight);
			const w = img.naturalWidth * k, h = img.naturalHeight * k;
			const g = c.getContext('2d');
			g.imageSmoothingQuality = 'high';
			g.drawImage(img, 36 - w / 2, 36 - h / 2, w, h);
			// A replaced picture can have any colors; in the colored circle it is white like the others.
			if (replaced(name)) {
				g.globalCompositeOperation = 'source-in';
				g.fillStyle = '#fff';
				g.fillRect(0, 0, 72, 72);
			}
			resolve(c);
		};
		img.onerror = () => resolve(null);
		img.src = iconSrc(name, 'dark');
	});
}

function loadGlyphs() {
	glyphsReady ??= Promise.all(MODES.map((mode) => PICTURES_3D[mode] ? pictureGlyph(PICTURES_3D[mode]).then((c) => { if (c) glyphs[mode] = c; }) : new Promise((resolve) => {
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 36 36"><g transform="translate(7 7) scale(.917)" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${iconPath(mode)}</g></svg>`;
		const img = new Image(72, 72);
		img.onload = () => {
			glyphs[mode] = img;
			resolve();
		};
		img.onerror = () => resolve();
		img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
	})));
	return glyphsReady;
}

function vehicleImage(id) {
	const [, mode, kind, theme, color] = id.split('|');
	const glyph = glyphs[mode] ?? glyphs.bus;
	if (!glyph) return null;
	const live = kind === 'l';
	const bg = theme === 'd' ? '#000' : '#fff';
	const c = document.createElement('canvas');
	c.width = c.height = 72;
	const g = c.getContext('2d');
	g.beginPath();
	g.arc(36, 36, 32, 0, Math.PI * 2);
	g.fillStyle = live ? color : bg;
	g.fill();
	g.lineWidth = live ? 4 : 5;
	g.strokeStyle = live ? bg : color;
	if (!live) g.setLineDash([8, 6]);
	g.stroke();
	if (live) {
		g.drawImage(glyph, 0, 0);
	} else {
		const tint = document.createElement('canvas');
		tint.width = tint.height = 72;
		const tg = tint.getContext('2d');
		tg.drawImage(glyph, 0, 0);
		tg.globalCompositeOperation = 'source-in';
		tg.fillStyle = color;
		tg.fillRect(0, 0, 72, 72);
		g.drawImage(tint, 0, 0);
	}
	// Drawn large and reduced once, smoothly, to about the size it is shown at: the map itself would
	// shrink it by skipping pixels, which leaves rough edges.
	const size = vehiclePx();
	if (size >= 72) return g.getImageData(0, 0, 72, 72);
	const out = document.createElement('canvas');
	out.width = out.height = size;
	const og = out.getContext('2d');
	og.imageSmoothingQuality = 'high';
	og.drawImage(c, 0, 0, size, size);
	return og.getImageData(0, 0, size, size);
}

const density = () => Math.min(3, Math.max(1, window.devicePixelRatio || 1));
const vehiclePx = () => Math.min(72, Math.round(28 * density()));

function arrowImage(k = 1) {
	const size = Math.ceil(50 + 18 * (k - 1) + 6) * 2;
	const c = document.createElement('canvas');
	c.width = c.height = size;
	const m = size / 2;
	const base = m - 32;
	const g = c.getContext('2d');
	g.beginPath();
	g.moveTo(m, base - 18 * k);
	g.lineTo(m + 15 * k, base);
	g.lineTo(m, base - 6 * k);
	g.lineTo(m - 15 * k, base);
	g.closePath();
	g.fillStyle = '#000';
	g.fill();
	return distanceField(g.getImageData(0, 0, size, size));
}

// MapLibre draws the outline of a recolored icon from the distance to its edge, so the image has to
// hold that distance (three quarters at the edge, over 8 px), not just the shape.
function distanceField(img) {
	const { width: w, height: h, data: px } = img;
	const far = 1e9;
	const outer = new Float64Array(w * h), inner = new Float64Array(w * h);
	for (let i = 0; i < w * h; i++) {
		const a = px[i * 4 + 3] / 255;
		outer[i] = a === 1 ? 0 : a === 0 ? far : Math.max(0, .5 - a) ** 2;
		inner[i] = a === 1 ? far : a === 0 ? 0 : Math.max(0, a - .5) ** 2;
	}
	const n = Math.max(w, h);
	const f = new Float64Array(n), v = new Uint16Array(n), z = new Float64Array(n + 1);
	const line = (grid, start, step, len) => {
		v[0] = 0;
		z[0] = -far;
		z[1] = far;
		f[0] = grid[start];
		for (let q = 1, k = 0; q < len; q++) {
			f[q] = grid[start + q * step];
			let at;
			do {
				const p = v[k];
				at = (f[q] - f[p] + q * q - p * p) / (q - p) / 2;
			} while (at <= z[k] && --k > -1);
			k++;
			v[k] = q;
			z[k] = at;
			z[k + 1] = far;
		}
		for (let q = 0, k = 0; q < len; q++) {
			while (z[k + 1] < q) k++;
			grid[start + q * step] = f[v[k]] + (q - v[k]) ** 2;
		}
	};
	for (const grid of [outer, inner]) {
		for (let x = 0; x < w; x++) line(grid, x, w, h);
		for (let y = 0; y < h; y++) line(grid, y * w, 1, w);
	}
	for (let i = 0; i < w * h; i++) {
		const d = Math.sqrt(outer[i]) - Math.sqrt(inner[i]);
		px[i * 4 + 3] = Math.max(0, Math.min(255, Math.round(255 - 255 * (d / 8 + .25))));
	}
	return img;
}

const PALETTE = { bus: '#0a84ff', trolleybus: '#00a99d', tram: '#e5332a', train: '#ff8a00', metro: '#af52de', ferry: '#30b0c7', cable: '#a2845e' };

const LINE_COLORS = ['#0a84ff', '#e5332a', '#ff6b00', '#5e5ce6', '#00a99d', '#bf5af2', '#d49b00', '#ff375f', '#0f9bd7', '#8e5c3c', '#c2185b', '#3a6ea5'];

function trainColor(name) {
	const n = String(name ?? '').trim().toUpperCase();
	if (/^(EX|EC|IC|EN|RJ|LE|SC|RR)\b/.test(n)) return '#5e5ce6';
	if (/^(R|REX|ZR)\b/.test(n)) return '#e5332a';
	return PALETTE.train;
}

export function vehicleColor(mode, lineColor, providerColor, lineName) {
	if (prefs.Colors === 'mono') return '#8e8e93';
	if (prefs.Colors === 'mode') return PALETTE[mode] ?? PALETTE.bus;
	return colorOfLine(mode, lineColor, providerColor, lineName);
}

export function colorOfLine(mode, lineColor, providerColor, lineName) {
	const own = /^#[0-9a-f]{6}$/i.test(lineColor ?? '') && lineColor.toLowerCase() !== (providerColor ?? '').toLowerCase() ? lineColor : null;
	if (own) return own.toLowerCase();
	if (mode === 'train') return trainColor(lineName);
	if (!lineName) return PALETTE[mode] ?? PALETTE.bus;
	let hash = 0;
	for (const ch of String(lineName)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
	return LINE_COLORS[hash % LINE_COLORS.length];
}

function addBuildings(dark) {
	const src = Object.entries(map.getStyle().sources ?? {}).find(([, s]) => s.type === 'vector')?.[0];
	if (!src || map.getLayer('buildings-3d')) return;
	const before = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
	map.addLayer({
		id: 'buildings-3d',
		type: 'fill-extrusion',
		source: src,
		'source-layer': FONTS[family()].Buildings,
		minzoom: 15,
		paint: {
			'fill-extrusion-color': dark ? '#1f1f22' : '#e4e4e8',
			'fill-extrusion-height': ['coalesce', ['get', 'render_height'], ['get', 'height'], 8],
			'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0],
			'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0, 16, .85],
		},
	}, before);
}

const loadSvg = (svg, w, h = w) => new Promise((resolve) => {
	const img = new Image(w, h);
	img.onload = () => resolve(img);
	img.onerror = () => resolve(null);
	img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
});
const BUS = '<path fill-rule="evenodd" d="M10.3 5h3.4v1.1h1.5a1.8 1.8 0 0 1 1.8 1.8v.5h1v1.9h-1v5.1a.8.8 0 0 1-.8.8h-.3v1.5h-2.1v-1.5h-3.6v1.5H8.1v-1.5h-.3a.8.8 0 0 1-.8-.8v-5.1H6V8.4h1v-.5a1.8 1.8 0 0 1 1.8-1.8h1.5ZM8.2 8.1v3.7h7.6V8.1ZM8.9 13.1a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8Zm6.2 0a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8Z"/>';

// A bus stop sign on a pole, standing on the place: red for main stations, white for other stops.
const STAR = '<path d="M12 4.6l2.15 4.35 4.8.7-3.47 3.39.82 4.78L12 15.56l-4.3 2.26.82-4.78L5.05 9.65l4.8-.7z"/>';

function poleSign(w, face, ink, edge, sign = BUS) {
	const px = Math.round(w * density());
	const py = Math.round(px * 4 / 3);
	return loadSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${py}" viewBox="0 0 24 32"><path d="M12 17v13.4M8.6 30.4h6.8" stroke="#fff" stroke-width="5" stroke-linecap="round"/><rect x="1" y="1" width="22" height="18" rx="4.6" fill="#fff"/><path d="M12 17v13.2M8.8 30.2h6.4" stroke="${edge}" stroke-width="2.5" stroke-linecap="round"/><rect x="2.2" y="2.2" width="19.6" height="15.6" rx="3.4" fill="${face}" stroke="${edge}" stroke-width="1.6"/><g fill="${ink}" transform="translate(12 10.1) scale(.93) translate(-12 -11.6)">${sign}</g></svg>`, px, py);
}

const RED = '#e5383b';
const mainSign = (k) => poleSign(26 * k, RED, '#fff', '#a4161a');

// Every other stop is a plain rounded square that sits exactly on the place, so it is easy to hit.
// The small white arrow inside says which way its buses go.
const SQUARE = { stop: ['#6b7280', 22], 'stop-sel': ['#1f1f1f', 32], 'stop-fav': ['#ffc400', 24] };
const squareKind = (id) => SQUARE[id.replace('-dir', '')];
// Stops are the app's own tiles: gray for city stops, blue for SAD, red for ŽSR. Main stations get the big ones.
const STOP_PICS = { city: 'SmallBusCityStop', sad: 'SmallSADStop', rail: 'ZSSKStopSmall' };
const MAJOR_PICS = { city: 'BusStopCity', sad: 'SADMainStation', rail: 'TrainStation' };
const KINDS = Object.keys(STOP_PICS);
const pics = {};
const picture = (name) => (pics[name] ??= new Promise((resolve) => {
	const img = new Image();
	img.onload = () => resolve(img);
	img.onerror = () => resolve(null);
	img.src = iconSrc(name);
}));

function kindOf(id) {
	const c = provider(String(id).split(':')[0])?.Category;
	return c === 'rail' ? 'rail' : c === 'regional' ? 'sad' : 'city';
}

const majorKind = (ids) => (ids.some((id) => kindOf(id) === 'rail') ? 'rail' : ids.some((id) => kindOf(id) === 'sad') ? 'sad' : 'city');

// A tile drawn at the size it is shown: picked ones get a dark frame, favorites a yellow star.
async function tile(name, w, variant = '') {
	const img = await picture(name);
	if (!img) return null;
	const d = density();
	const frame = variant === 'sel' ? 3 * d : 0;
	const px = Math.round(w * d);
	const c = document.createElement('canvas');
	c.width = c.height = px;
	const g = c.getContext('2d');
	g.imageSmoothingQuality = 'high';
	const inner = px - frame * 2;
	const k = Math.min(inner / img.naturalWidth, inner / img.naturalHeight);
	const iw = img.naturalWidth * k, ih = img.naturalHeight * k;
	if (frame) {
		g.fillStyle = '#1f1f1f';
		g.beginPath();
		g.roundRect(px / 2 - iw / 2 - frame, px / 2 - ih / 2 - frame, iw + frame * 2, ih + frame * 2, inner * .3);
		g.fill();
	}
	g.drawImage(img, px / 2 - iw / 2, px / 2 - ih / 2, iw, ih);
	if (variant === 'fav') {
		const s = px * .5;
		const star = await loadSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(s)}" height="${Math.round(s)}" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="#ffc400" stroke="#fff" stroke-width="2"/><g fill="#1a1a1a" transform="translate(12 12.4) scale(.78) translate(-12 -11.4)">${STAR}</g></svg>`, Math.round(s));
		if (star) g.drawImage(star, px - s, 0, s, s);
	}
	return g.getImageData(0, 0, px, px);
}

const squareSign = (kind, id, k) => tile(STOP_PICS[kind], squareKind(id)[1] * k, id === 'stop-sel' ? 'sel' : id === 'stop-fav' ? 'fav' : '');

// Signs are drawn at the size they are shown and swapped at these zooms, never stretched.
const STOP_STEPS = [[0, .88], [14.5, 1], [16, 1.15], [17.5, 1.35], [18.6, 1.6]];
const MAJOR_STEPS = [[0, .62], [11, .74], [12.8, .9], [14, 1]];
// From here a main station shows a sign for each place its buses stop, instead of one for all.
const SPLIT = 14.8;
const bySteps = (steps, pick) => ['step', ['zoom'], pick(0), ...steps.slice(1).flatMap(([z], i) => [z, pick(i + 1)])];

// The arrow that says which way the buses go sits just outside the tile and turns around it.
function dirSign(id, k) {
	const [, w] = squareKind(id);
	const px = Math.round(w * k * 1.9 * density());
	return loadSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 38 38"><path d="M19 .8l5.4 6.4L19 5.6l-5.4 1.6z" fill="#1f1f1f" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>`, px);
}
const stopTextShift = () => bySteps(STOP_STEPS, (i) => ['case', ['==', ['get', 'sel'], 1], ['literal', [0, (SQUARE['stop-sel'][1] / 2 * STOP_STEPS[i][1] * stopScaleNow() + 3) / 12.5]], ['literal', [0, (SQUARE.stop[1] / 2 * STOP_STEPS[i][1] * stopScaleNow() + 3) / 11.5]]]);
const stopScaleNow = () => (prefs.StopSize === 'large' ? 1.35 : 1) * cfg('StopScale');

async function addSigns(dark) {
	const put = async (id, made) => {
		const img = await made;
		if (img && map && !map.hasImage(id)) map.addImage(id, img, { pixelRatio: density() });
	};
	await Promise.all([
		...STOP_STEPS.flatMap(([, k], i) => [...KINDS.flatMap((kind) => [['stop', ''], ['stop-sel', '-sel'], ['stop-fav', '-fav']].map(([id, end]) => put(`stop-${kind}${end}@${i}`, squareSign(kind, id, k)))), ...['stop', 'stop-sel', 'stop-fav'].map((id) => put(`dir-${id}@${i}`, dirSign(id, k)))]),
		...MAJOR_STEPS.flatMap(([, k], i) => [put(`major@${i}`, mainSign(k * 1.08)), ...KINDS.map((kind) => put(`major-${kind}@${i}`, tile(MAJOR_PICS[kind], 30 * k))), put(`major-fav@${i}`, majorImage(true, dark, 29 * k))]),
	]);
}

function stopImage(sel, dark) {
	const acc = token('--acc', '#0a63d1');
	const face = sel ? acc : dark ? '#2c2c2e' : '#ffffff';
	const ink = sel ? '#ffffff' : dark ? '#d1d1d6' : '#3a3a3c';
	const edge = sel ? '#ffffff' : dark ? '#8e8e93' : '#636366';
	const s = sel ? 34 : 24;
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${s * 2}" height="${s * 2}" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="6" fill="${face}" stroke="${edge}" stroke-width="1.6"/><g transform="translate(5 5) scale(.583)" fill="none" stroke="${ink}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3h8M12 3v14M8 21h8"/><rect x="7" y="5" width="10" height="7" rx="2"/></g></svg>`;
	return new Promise((resolve) => {
		const img = new Image(s * 2, s * 2);
		img.onload = () => resolve(img);
		img.onerror = () => resolve(null);
		img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
	});
}

let osmStops = [];
let osmKey = '';

function refreshOsm() {
	if (!map?.isStyleLoaded()) return false;
	const out = [];
	const seen = new Set();
	for (const [id, src] of Object.entries(map.getStyle().sources ?? {})) {
		if (src.type !== 'vector') continue;
		for (const layer of ['poi', 'pois', 'public_transport']) {
			let feats = [];
			try {
				feats = map.querySourceFeatures(id, { sourceLayer: layer });
			} catch {}
			for (const ft of feats) {
				const p = ft.properties ?? {};
				if (ft.geometry?.type !== 'Point' || !(p.class === 'bus' || p.subclass === 'bus_stop' || p.kind === 'bus_stop')) continue;
				const [lon, lat] = ft.geometry.coordinates;
				const k = `${lat.toFixed(5)},${lon.toFixed(5)}`;
				if (seen.has(k)) continue;
				seen.add(k);
				out.push({ Lat: lat, Lon: lon, Name: fold(p.name ?? p['name:latin'] ?? p.name_int) });
			}
		}
	}
	const key = out.map((o) => `${o.Lat},${o.Lon}`).sort().join('|');
	if (key === osmKey) return false;
	osmKey = key;
	osmStops = out;
	return true;
}

function alertImage() {
	const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 24 24"><path d="M12 2.5L23 21.5H1z" fill="#ff9f0a" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 9v5.5M12 17.5v.5" stroke="#1c1c1e" stroke-width="2.4" stroke-linecap="round"/></svg>';
	return new Promise((resolve) => {
		const img = new Image(64, 64);
		img.onload = () => resolve(img);
		img.onerror = () => resolve(null);
		img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
	});
}

const CLOSED = ['closed', 'oneway', 'area'];

function signImage(key) {
	return new Promise((resolve) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = () => resolve(null);
		img.src = signUrl(key);
	});
}

function majorImage(fav, dark, w = 0) {
	const face = fav ? '#ffcc00' : dark ? '#0a84ff' : '#0a60d6';
	const ink = fav ? '#1c1c1e' : '#fff';
	const glyph = fav
		? '<path d="M12 4.5l2.3 4.7 5.2.8-3.8 3.7.9 5.2L12 16.4l-4.6 2.5.9-5.2-3.8-3.7 5.2-.8z" fill="#1c1c1e"/>'
		: `<g fill="none" stroke="${ink}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 4.5h7M12 4.5v3"/><rect x="7" y="7.5" width="10" height="8" rx="2"/><path d="M9 18.5l1-3M15 18.5l-1-3M9 11.5h6"/></g>`;
	const px = w ? Math.round(w * density()) : 64;
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 24 24"><rect x="1.5" y="1.5" width="21" height="21" rx="6.5" fill="${face}" stroke="${dark ? '#000' : '#fff'}" stroke-width="2"/>${glyph}</svg>`;
	return new Promise((resolve) => {
		const img = new Image(px, px);
		img.onload = () => resolve(img);
		img.onerror = () => resolve(null);
		img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
	});
}

async function addModeImages(dark) {
	await Promise.all([
		modern ? addSigns(dark) : null,
		...(modern ? [] : ['stop', 'stop-sel']).map((id) => stopImage(id === 'stop-sel', dark).then((img) => {
			if (img && map && !map.hasImage(id)) map.addImage(id, img, { pixelRatio: 2 });
		})),
		alertImage().then((img) => {
			if (img && map && !map.hasImage('alert-pin')) map.addImage('alert-pin', img, { pixelRatio: 2 });
		}),
		...Object.keys(SIGNS).map((key) => signImage(key).then((img) => {
			if (img && map && !map.hasImage(`sign-${key}`)) map.addImage(`sign-${key}`, img, { pixelRatio: signPx(img) });
		})),
		...(modern ? [] : [true, false]).map((fav) => majorImage(fav, dark).then((img) => {
			const id = fav ? 'major-fav' : 'major';
			if (img && map && !map.hasImage(id)) map.addImage(id, img, { pixelRatio: 2 });
		})),
	]);
}

let lib = null;
let map = null;
let ready = null;
let styleUrls = { Light: null, Dark: null };
let currentStyle = null;
const data = { vehicles: [], stops: [], route: null, routeStops: [], me: null, selected: null, lines: [], major: [], alerts: [], traffic: [] };
const handlers = { vehicle: null, stop: null, routeStop: null, move: null, point: null, empty: null };
let anim = 0;

function loadLib() {
	if (lib) return Promise.resolve(lib);
	return new Promise((resolve, reject) => {
		const css = document.createElement('link');
		css.rel = 'stylesheet';
		css.href = '/vendor/maplibre-gl.css';
		document.head.append(css);
		const s = document.createElement('script');
		s.src = '/vendor/maplibre-gl.js';
		s.onload = () => resolve(lib = window.maplibregl);
		s.onerror = reject;
		document.head.append(s);
	});
}

function isDark() {
	const t = document.documentElement.dataset.theme;
	const known = THEMES.find((x) => x.Id === t);
	return known ? known.Dark : matchMedia('(prefers-color-scheme: dark)').matches;
}

const STYLE_BASE = 'https://tiles.openfreemap.org/styles/';
const EXTRA_STYLES = {
	voyager: { Url: 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json', Family: 'carto' },
	carto_light: { Url: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json', Family: 'carto' },
	carto_dark: { Url: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json', Family: 'carto', Dark: true },
	colorful: { Url: 'https://tiles.versatiles.org/assets/styles/colorful/style.json', Family: 'versatiles' },
	colorful_dark: { Url: 'https://tiles.versatiles.org/assets/styles/colorful-dark/style.json', Family: 'versatiles', Dark: true },
	gray: { Url: 'https://tiles.versatiles.org/assets/styles/gray/style.json', Family: 'versatiles' },
};
export const MAP_STYLES = ['auto', 'positron', 'bright', 'liberty', 'dark', 'fiord', ...Object.keys(EXTRA_STYLES)];
const FONTS = {
	openfreemap: { Regular: ['Noto Sans Regular'], Bold: ['Noto Sans Bold'], Buildings: 'building' },
	carto: { Regular: ['Montserrat Medium', 'Open Sans Regular', 'Noto Sans Regular', 'Noto Sans CJK JP Regular'], Bold: ['Montserrat SemiBold', 'Open Sans Bold', 'Noto Sans Regular', 'Noto Sans CJK JP Regular'], Buildings: 'buildings' },
	versatiles: { Regular: ['noto_sans_regular'], Bold: ['noto_sans_bold'], Buildings: 'buildings' },
};

// The style actually shown: "auto" is the colorful map, in its dark version when the app is dark.
function effectiveStyle() {
	if (prefs.Style === 'auto' || !MAP_STYLES.includes(prefs.Style)) return isDark() ? 'colorful_dark' : 'colorful';
	return prefs.Style;
}

function family() {
	if (currentStyle && (currentStyle === styleUrls.Light || currentStyle === styleUrls.Dark)) return 'openfreemap';
	return EXTRA_STYLES[effectiveStyle()]?.Family ?? 'openfreemap';
}
let prefs = { Style: 'auto', Buildings: true, Colors: 'line', Labels: true, LateMin: 5, Rotate: false, StopSize: 'normal', FavStars: true, Platforms: true, Routes: true, Predict: false };

export function reducedMotion() {
	return document.documentElement.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function stopSize() {
	const k = (prefs.StopSize === 'large' ? 1.35 : 1) * cfg('StopScale');
	if (modern) return k;
	return ['interpolate', ['linear'], ['zoom'], ...STOP_SCALE.flatMap(([z, s]) => [z, ['case', ['==', ['get', 'sel'], 1], s * 1.25 * k, s * k]])];
}

function applyRotate() {
	if (!map) return;
	if (prefs.Rotate) {
		map.dragRotate.enable();
		map.touchZoomRotate.enableRotation();
	} else {
		map.dragRotate.disable();
		map.touchZoomRotate.disableRotation();
		if (map.getBearing() !== 0) map.easeTo({ bearing: 0, duration: reducedMotion() ? 0 : 300 });
	}
}

function scaled(stops, key) {
	return ['interpolate', ['linear'], ['zoom'], ...stops.flatMap(([z, v]) => [z, v * cfg(key)])];
}

const majorSize = () => (modern ? cfg('MajorScale') : scaled([[9, .45], [12.5, .6], [13.5, .85], [15, .95]], 'MajorScale'));

function applyRemoteLayers() {
	LATE_CYCLE = cfg('RingCycle') * 1000;
	FADE = cfg('FadeMs');
	if (!map?.getLayer('vehicles')) return;
	const layout = (id, k, v) => map.setLayoutProperty(id, k, v);
	const paint = (id, k, v) => map.setPaintProperty(id, k, v);
	const r = cfg('RouteScale');
	needArrow();
	layout('stops', 'icon-size', stopSize());
	if (modern) {
		for (const id of ['stop-heading', 'stop-heading-sel']) layout(id, 'icon-size', stopSize());
		layout('stop-labels', 'text-offset', stopTextShift());
	} else layout('stop-heading', 'icon-size', ['interpolate', ['linear'], ['zoom'], 14, .95 * cfg('StopScale'), 17, ['case', ['==', ['get', 'sel'], 1], 1.5 * cfg('StopScale'), 1.2 * cfg('StopScale')]]);
	layout('major', 'icon-size', majorSize());
	layout('vehicles', 'icon-size', byZoom((k) => k));
	layout('vehicles', 'text-size', byZoom((k, z) => labelSize(z)));
	layout('vehicles', 'text-offset', labelOffset());
	layout('vehicle-heading', 'icon-size', byZoom((k) => k));
	layout('vehicle-heading', 'icon-image', arrowName());
	for (const id of ['stops', 'stop-labels', 'stop-clusters', 'stop-cluster-count']) map.setLayerZoomRange(id, cfg('StopZoom'), 24);
	map.setLayerZoomRange('stop-heading', Math.max(14, cfg('StopZoom')), 24);
	paint('vehicle-dots', 'circle-radius', scaled([[7, 3], [10, 5.8]], 'VehicleScale'));
	for (const id of ['vehicle-late']) paint(id, 'circle-stroke-width', byZoom((k) => 1.4 + 1.6 * k));
	paint('vehicle-late', 'circle-radius', lateRadius(1));
	paint('lines', 'line-width', scaled([[11, 2], [16, 4]], 'RouteScale'));
	paint('lines-casing', 'line-width', scaled([[11, 4], [16, 7]], 'RouteScale'));
	for (const id of ['lines', 'lines-casing']) paint(id, 'line-offset', ['interpolate', ['linear'], ['zoom'], 11, ['*', ['get', 'k'], 2 * r], 16, ['*', ['get', 'k'], 4.5 * r]]);
	paint('route', 'line-width', 4.5 * r);
	paint('route-casing', 'line-width', 8 * r);
	paint('route-past', 'line-width', 4 * r);
}

function applyLayerPrefs() {
	if (!map) return;
	const vis = (id, on) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
	if (map.getLayer('stops')) map.setLayoutProperty('stops', 'icon-size', stopSize());
	vis('lines', prefs.Routes);
	vis('lines-casing', prefs.Routes);
	vis('stop-heading', prefs.Platforms);
	vis('stop-heading-sel', prefs.Platforms);
}

function styleUrl() {
	const s = effectiveStyle();
	if (EXTRA_STYLES[s]) return EXTRA_STYLES[s].Url;
	return STYLE_BASE + s;
}

function mapDark() {
	if (currentStyle && (currentStyle === styleUrls.Light || currentStyle === styleUrls.Dark)) return currentStyle === styleUrls.Dark;
	const s = effectiveStyle();
	if (EXTRA_STYLES[s]) return !!EXTRA_STYLES[s].Dark;
	return s === 'dark' || s === 'fiord';
}

export function setMapPrefs(p) {
	const old = prefs;
	prefs = { ...prefs, ...p };
	if (!map) return;
	if (old.Style !== prefs.Style) return themeChanged();
	if (map.getLayer('buildings-3d')) map.setLayoutProperty('buildings-3d', 'visibility', prefs.Buildings ? 'visible' : 'none');
	if (map.getLayer('vehicles')) map.setLayoutProperty('vehicles', 'text-field', prefs.Labels ? ['get', 'label'] : '');
	if (old.Rotate !== prefs.Rotate) applyRotate();
	applyLayerPrefs();
	push();
}

let LATE_CYCLE = 2000;
let FADE = 450;
const fadeIn = new Map();
let ghosts = [];

function isLate(v) {
	return cfg('RingOn') && prefs.LateMin > 0 && v.Kind === 'live' && (v.Delay ?? 0) >= prefs.LateMin * 60;
}

const VEHICLE_SCALE = [[10, .34], [13, .46], [15, .54], [17, .66], [19, .85]];
const STOP_SCALE = [[13, .84], [15, 1], [17, 1.22], [19, 1.58]];

function vehicleScale(z = map?.getZoom() ?? 15) {
	const s = VEHICLE_SCALE.map(([a, k]) => [a, k * cfg('VehicleScale')]);
	if (z <= s[0][0]) return s[0][1];
	for (let i = 1; i < s.length; i++) if (z <= s[i][0]) return s[i - 1][1] + (s[i][1] - s[i - 1][1]) * (z - s[i - 1][0]) / (s[i][0] - s[i - 1][0]);
	return s[s.length - 1][1];
}

function byZoom(fn) {
	return ['interpolate', ['linear'], ['zoom'], ...VEHICLE_SCALE.flatMap(([z, k]) => [z, fn(k * cfg('VehicleScale'), z)])];
}

function labelSize(z) {
	return (z <= 10 ? 10 : z >= 19 ? 14 : 10 + (z - 10) * 4 / 9) * cfg('LabelScale');
}

function labelOffset() {
	return byZoom((k, z) => ['literal', [(17 * k + 4) / labelSize(z), 0]]);
}

function arrowName() {
	return `veh-arrow-${cfg('ArrowScale')}`;
}

function needArrow() {
	const id = arrowName();
	if (!map.hasImage(id)) map.addImage(id, arrowImage(2.25 * cfg('ArrowScale')), { pixelRatio: 2, sdf: true });
}

function lateRadius(f) {
	return byZoom((k) => (17 * k + 3) * f);
}

function onScreen(v, b) {
	return v.Lat < b.getNorth() && v.Lat > b.getSouth() && v.Lon < b.getEast() && v.Lon > b.getWest();
}

const rings = new Map();
let ringBox = null;

let ringTimer = 0;

// Moves all rings along together, 12 times a second. They rest when nobody uses the app.
function ringTick() {
	ringTimer = 0;
	if (!rings.size || document.visibilityState !== 'visible') return;
	if (!idle()) ringBox.style.setProperty('--at', `${-Math.round(performance.now() % LATE_CYCLE)}ms`);
	ringTimer = setTimeout(ringTick, idle() ? 1000 : 80);
}

// The rings around late vehicles are plain elements over the map, so a pulsing ring never makes the map draw again.
function syncLate() {
	if (!map?.getLayer('vehicle-late')) return;
	const still = reducedMotion();
	const z = map.getZoom();
	const s = data.selected;
	const hidden = (v) => s && (v.Key === s.Key || (v.Label === s.Label && Math.abs(v.Lat - s.Lat) < .004 && Math.abs(v.Lon - s.Lon) < .006));
	const late = still || z < 10 ? [] : data.vehicles.filter(isLate);
	const b = late.length ? map.getBounds() : null;
	const list = late.filter((v) => onScreen(v, b) && !hidden(v));
	const mode = still ? 'visible' : 'none';
	if (map.getLayoutProperty('vehicle-late', 'visibility') !== mode) map.setLayoutProperty('vehicle-late', 'visibility', mode);
	if (!ringBox) {
		ringBox = document.createElement('div');
		ringBox.className = 'rings';
		map.getCanvasContainer().insertBefore(ringBox, map.getCanvas().nextSibling);
	}
	const keep = new Set(list.map((v) => v.Key));
	for (const [key, el] of rings) if (!keep.has(key)) {
		el.remove();
		rings.delete(key);
	}
	if (!list.length) return;
	ringTimer ||= setTimeout(ringTick, 0);
	const k = vehicleScale(z);
	ringBox.style.setProperty('--cycle', `${LATE_CYCLE}ms`);
	ringBox.style.setProperty('--reach', 1 + cfg('RingReach'));
	for (const v of list) {
		let el = rings.get(v.Key);
		if (!el) {
			el = document.createElement('div');
			el.append(document.createElement('i'), document.createElement('u'));
			rings.set(v.Key, el);
			ringBox.append(el);
		}
		const p = map.project([v.Lon, v.Lat]);
		el.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) scale(${((17 * k + 3) / 20).toFixed(3)})`;
	}
}

document.addEventListener('visibilitychange', () => {
	syncLate();
	startMotion();
});

let motionFrame = 0;
let motionDrawn = 0;
let motionSeen = 0;
const drawnAt = new Map();
let frameMs = 16;
// Buses cross a few pixels a second, so 30 frames a second look the same as 60 and cost half.
const FRAME = 30;
// The glide to a new position after each update: 15 steps a second over 0.8 s are smooth enough at bus
// speeds and cost a third of drawing at full rate.
const GLIDE_STEP = 66;
const GLIDE_MS = 800;
// Nobody touched the app for a minute: it may be left open on a desk.
const idle = () => document.documentElement.classList.contains('idle');

function motionStep(now) {
	motionFrame = 0;
	if (!map || document.visibilityState !== 'visible') return;
	const z = map.getZoom();
	const gap = reducedMotion() ? 1000 : (z < 11 ? 500 : z < 13 ? 100 : FRAME) * (frameMs > 45 ? 3 : 1) * (idle() ? 3 : 1);
	if (motionSeen) frameMs += (Math.min(100, now - motionSeen) - frameMs) * .05;
	motionSeen = now;
	if (now - motionDrawn >= gap) {
		motionDrawn = now;
		const t = Date.now();
		let any = false;
		let shift = 0;
		const px = 1 / metersPerPixel();
		for (const v of data.vehicles) {
			const q = place(v.Key, t);
			if (!q) continue;
			any = true;
			const at = drawnAt.get(v.Key);
			const turn = at && Number.isFinite(q.Heading) && Number.isFinite(at[2]) && Math.abs(q.Heading - at[2]) > 3;
			shift = at && !turn ? Math.max(shift, Math.abs(q.Lat - at[0]) * 110540 * px, Math.abs(q.Lon - at[1]) * 73000 * px) : 9;
			v.Lat = q.Lat;
			v.Lon = q.Lon;
			v.Heading = q.Heading;
		}
		const sel = data.selected;
		const q = sel ? place(sel.Key, t) : null;
		if (q) {
			any = true;
			Object.assign(sel, q);
			syncMarker();
		}
		if (!any) return;
		if (shift > .35 || fadeIn.size || ghosts.length) {
			drawnAt.clear();
			for (const v of data.vehicles) drawnAt.set(v.Key, [v.Lat, v.Lon, v.Heading]);
			map.getSource('vehicles')?.setData(vehicleFeatures(data.vehicles));
			dodge();
		}
	}
	motionFrame = requestAnimationFrame(motionStep);
}

function startMotion() {
	if (!motionFrame && map && document.visibilityState === 'visible') motionFrame = requestAnimationFrame(motionStep);
}

function smooth(k) {
	return k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k);
}

function fadeOf(key, now) {
	const s = fadeIn.get(key);
	if (s === undefined) return 1;
	if (now - s >= FADE) {
		fadeIn.delete(key);
		return 1;
	}
	return smooth((now - s) / FADE);
}

function fc(features) {
	return { type: 'FeatureCollection', features };
}

function vehicleFeatures(list) {
	const s = data.selected;
	const near = (v) => s && v.Label === s.Label && Math.abs(v.Lat - s.Lat) < .004 && Math.abs(v.Lon - s.Lon) * Math.cos(s.Lat * Math.PI / 180) < .004;
	const now = performance.now();
	ghosts = ghosts.filter((g) => now - g.start < FADE);
	const feature = (v, fade) => ({
		type: 'Feature',
		id: v.Key,
		geometry: { type: 'Point', coordinates: [v.Lon, v.Lat] },
		properties: { id: v.Id, mode: MODES.includes(v.Mode) ? v.Mode : 'bus', color: v.Color || PALETTE.bus, label: v.Label || '', live: v.Kind === 'live' ? 1 : 0, late: isLate(v) ? 1 : 0, head: v.Headsign || '', delay: v.Delay ?? '', next: v.NextStop || '', vno: v.VehicleNo || '', heading: Number.isFinite(v.Heading) ? v.Heading : -1, fade },
	});
	const shown = (v) => !s || (v.Key !== s.Key && !near(v));
	return fc([
		...list.filter(shown).map((v) => feature(v, fadeOf(v.Key, now))),
		...ghosts.filter((g) => shown(g.v)).map((g) => feature(g.v, 1 - smooth((now - g.start) / FADE))),
	]);
}

// The stretches of a route that pass a traffic event (within 60 m) are cut out and drawn apart, with the
// event's sign in their middle: the bus may be slowed there.
const RISK_M = 60;
function nearEvent(p, events) {
	const k = Math.cos(p[1] * Math.PI / 180) * 111320;
	const close = (a, b) => {
		const ax = (a[0] - p[0]) * k, ay = (a[1] - p[1]) * 111320, bx = (b[0] - p[0]) * k, by = (b[1] - p[1]) * 111320;
		const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
		const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
		return Math.hypot(ax + t * dx, ay + t * dy) <= RISK_M;
	};
	for (const e of events) {
		if (e.Points.some((q) => close(q, q))) return e;
		for (const l of [...e.Lines, ...e.Areas]) for (let i = 0; i < l.length; i++) if (close(l[i], l[Math.min(i + 1, l.length - 1)])) return e;
	}
	return null;
}

function withRisk(features) {
	const events = riskEvents();
	if (!events.length) return { lines: features, signs: [] };
	const lines = [], signs = [];
	for (const f of features) {
		const c = f.geometry.coordinates;
		if (f.properties.part === 'walk' || c.length < 2) {
			lines.push(f);
			continue;
		}
		const hit = c.map((p) => nearEvent(p, events));
		let i = 0;
		while (i < c.length) {
			const e = hit[i];
			let j = i;
			while (j + 1 < c.length && hit[j + 1] === e) j++;
			const piece = c.slice(Math.max(0, i - (e ? 1 : 0)), Math.min(c.length, j + 2));
			if (piece.length > 1) lines.push({ ...f, geometry: { type: 'LineString', coordinates: piece }, properties: { ...f.properties, ...(e ? { risk: 1 } : {}) } });
			if (e) signs.push({ type: 'Feature', geometry: { type: 'Point', coordinates: c[Math.floor((i + j) / 2)] }, properties: { sign: signOf(e), icon: e.Icon ?? '', name: e.Title || t(`Tr_${e.Type}`) } });
			i = j + 1;
		}
	}
	return { lines, signs };
}

let riskSigns = fc([]);
function routeWithRisk(route) {
	const { lines, signs } = withRisk(routeFeatures(route).features);
	riskSigns = fc(signs);
	return fc(lines);
}

addEventListener('risk-events', () => push());

function routeFeatures(route) {
	if (route?.Parts) return fc(route.Parts.map((p) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: p.Shape.map(([a, b]) => [b, a]) }, properties: { color: p.Color, part: p.Kind === 'walk' ? 'walk' : 'future' } })));
	if (!route?.Shape?.length) return fc([]);
	const line = route.Shape.map(([a, b]) => [b, a]);
	const feature = (coords, part) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: { color: route.Color, part } });
	if (route.Done) return fc([feature(line, 'past')]);
	if (!route.At) return fc([feature(line, 'future')]);
	const [la, lo] = route.At;
	let best = 0, bestD = Infinity;
	for (let i = 0; i < route.Shape.length; i++) {
		const d = (route.Shape[i][0] - la) ** 2 + ((route.Shape[i][1] - lo) * Math.cos(la * Math.PI / 180)) ** 2;
		if (d < bestD) {
			bestD = d;
			best = i;
		}
	}
	const at = [lo, la];
	const past = [...line.slice(0, best + 1), at];
	const future = [at, ...line.slice(best + 1)];
	return fc([past.length > 1 ? feature(past, 'past') : null, future.length > 1 ? feature(future, 'future') : null].filter(Boolean));
}

function addLayers() {
	const dark = mapDark();
	map.addSource('route', { type: 'geojson', data: fc([]) });
	map.addSource('route-risk-signs', { type: 'geojson', data: fc([]) });
	map.addSource('lines', { type: 'geojson', data: fc([]) });
	map.addSource('route-stops', { type: 'geojson', data: fc([]), maxzoom: 14 });
	map.addSource('stops', { type: 'geojson', data: fc([]), cluster: true, clusterMaxZoom: 14, clusterRadius: 26, maxzoom: 15, buffer: 64 });
	map.addSource('vehicles', { type: 'geojson', data: fc([]), maxzoom: 14, buffer: 64 });
	map.addSource('major', { type: 'geojson', data: fc([]), maxzoom: 14 });
	map.addSource('alerts', { type: 'geojson', data: fc([]), maxzoom: 14 });
	map.addSource('traffic', { type: 'geojson', data: fc([]), maxzoom: 14 });
	map.addSource('me', { type: 'geojson', data: fc([]), maxzoom: 14 });
	const round = { 'line-join': 'round', 'line-cap': 'round' };
	map.addLayer({ id: 'lines-casing', type: 'line', source: 'lines', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': dark ? '#000' : '#fff', 'line-opacity': .9, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 4, 16, 7], 'line-offset': ['interpolate', ['linear'], ['zoom'], 11, ['*', ['get', 'k'], 2], 16, ['*', ['get', 'k'], 4.5]] } });
	map.addLayer({ id: 'lines', type: 'line', source: 'lines', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2, 16, 4], 'line-offset': ['interpolate', ['linear'], ['zoom'], 11, ['*', ['get', 'k'], 2], 16, ['*', ['get', 'k'], 4.5]] } });
	map.addLayer({ id: 'route-casing', type: 'line', source: 'route', filter: ['!=', ['get', 'part'], 'walk'], paint: { 'line-color': dark ? '#000' : '#fff', 'line-width': 8, 'line-opacity': .9 }, layout: round });
	map.addLayer({ id: 'route-walk', type: 'line', source: 'route', filter: ['==', ['get', 'part'], 'walk'], paint: { 'line-color': dark ? '#d0d0d6' : '#4b5160', 'line-width': 4.5, 'line-dasharray': [0, 1.9] }, layout: round });
	map.addLayer({ id: 'route-past', type: 'line', source: 'route', filter: ['==', ['get', 'part'], 'past'], paint: { 'line-color': dark ? '#636366' : '#a1a1a8', 'line-width': 4, 'line-dasharray': [1.2, 1.6] }, layout: { 'line-join': 'round' } });
	map.addLayer({ id: 'route', type: 'line', source: 'route', filter: ['==', ['get', 'part'], 'future'], paint: { 'line-color': ['get', 'color'], 'line-width': 4.5 }, layout: round });
	map.addLayer({ id: 'route-risk-base', type: 'line', source: 'route', filter: ['==', ['get', 'risk'], 1], layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 6, 16, 12] } });
	map.addLayer({ id: 'route-risk', type: 'line', source: 'route', filter: ['==', ['get', 'risk'], 1], layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': '#e30613', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 6, 16, 12], 'line-dasharray': [1, 1] } });
	const closedType = ['in', ['get', 'type'], ['literal', CLOSED]];
	map.addLayer({ id: 'traffic-area', type: 'fill', source: 'traffic', filter: ['==', ['geometry-type'], 'Polygon'], minzoom: 9, paint: { 'fill-color': '#e30613', 'fill-opacity': .16, 'fill-outline-color': '#e30613' } });
	map.addLayer({ id: 'traffic-casing', type: 'line', source: 'traffic', filter: ['==', ['geometry-type'], 'LineString'], minzoom: 9, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': dark ? '#000' : '#fff', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 4, 14, 8, 17, 12] } });
	map.addLayer({ id: 'traffic-line', type: 'line', source: 'traffic', filter: ['all', ['==', ['geometry-type'], 'LineString'], closedType], minzoom: 9, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#e30613', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2, 14, 5, 17, 8] } });
	map.addLayer({ id: 'traffic-slow', type: 'line', source: 'traffic', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!', closedType]], minzoom: 9, layout: { 'line-join': 'round' }, paint: { 'line-color': '#ff8a00', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2, 14, 5, 17, 8], 'line-dasharray': [2, 1.2] } });
	const acc = token('--acc', '#0a63d1');
	const muted = token('--ink3', '#8b8f99');
	const halo = dark ? '#000' : '#fff';
	const plain = ['!', ['has', 'point_count']];
	const poiShown = (map.getStyle().layers ?? []).some((l) => l.type === 'symbol' && ['poi', 'pois', 'public_transport'].includes(l['source-layer']) && l.layout?.visibility !== 'none');
	map.addLayer({ id: 'stop-clusters', type: 'circle', source: 'stops', minzoom: 13, filter: ['has', 'point_count'], paint: {
		'circle-radius': ['step', ['get', 'point_count'], 11, 6, 13, 15, 15],
		'circle-color': modern ? SQUARE.stop[0] : dark ? '#2c2c2e' : '#ffffff',
		'circle-stroke-color': modern ? '#ffffff' : muted,
		'circle-stroke-width': 1.5,
	} });
	map.addLayer({ id: 'stop-cluster-count', type: 'symbol', source: 'stops', minzoom: 13, filter: ['has', 'point_count'], layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': FONTS[family()].Bold, 'text-size': 11, 'text-allow-overlap': true }, paint: { 'text-color': modern ? '#ffffff' : dark ? '#f2f2f5' : '#14161b' } });
	// A main station is never drawn twice: either its one sign, or the signs of its places.
	const under = ['case', ['all', ['==', ['get', 'main'], 1], ['==', ['get', 'sel'], 0]], 0, 1];
	const signFade = modern ? ['step', ['zoom'], under, SPLIT, 1] : 1;
	map.addLayer({ id: 'stops', type: 'symbol', source: 'stops', minzoom: 13, filter: plain, layout: {
		'icon-image': modern ? bySteps(STOP_STEPS, (i) => ['concat', 'stop-', ['get', 'kind'], ['case', ['==', ['get', 'sel'], 1], '-sel', ['==', ['get', 'fav'], 1], '-fav', ''], `@${i}`]) : ['case', ['==', ['get', 'sel'], 1], 'stop-sel', 'stop'],
		'icon-size': stopSize(),
		'icon-allow-overlap': true,
		'icon-ignore-placement': true,
		'symbol-sort-key': ['+', ['*', 2, ['get', 'sel']], ['get', 'main']],
	}, paint: { 'icon-opacity': signFade } });
	map.addLayer({ id: 'stop-labels', type: 'symbol', source: 'stops', minzoom: 13, filter: plain, layout: {
		'text-field': modern ? ['step', ['zoom'], ['case', ['==', ['get', 'sel'], 1], ['get', 'name'], ''], SPLIT, ['case', ['any', ['==', ['get', 'sel'], 1], ['==', ['get', 'main'], 1]], ['get', 'name'], ''], 16.5, ['case', ['==', ['get', 'sel'], 1], ['get', 'name'], poiShown ? ['==', ['get', 'osm'], 1] : false, '', ['get', 'name']]] : ['case', ['==', ['get', 'sel'], 1], ['get', 'name'], poiShown ? ['==', ['get', 'osm'], 1] : false, '', ['step', ['zoom'], '', 16.5, ['get', 'name']]],
		'text-font': modern ? ['case', ['==', ['get', 'main'], 1], ['literal', FONTS[family()].Bold], ['literal', FONTS[family()].Regular]] : FONTS[family()].Regular,
		'text-size': ['case', ['==', ['get', 'sel'], 1], 12.5, 11.5],
		'text-anchor': 'top',
		'text-offset': modern ? stopTextShift() : [0, 1.4],
		'text-optional': true,
		'text-max-width': 9,
	}, paint: { 'text-color': dark ? '#d1d1d6' : '#3a3a3c', 'text-halo-color': halo, 'text-halo-width': 1.4 } });
	if (!map.hasImage('v-arrow')) map.addImage('v-arrow', arrowImage(), { pixelRatio: 2, sdf: true });
	if (modern) for (const [id, sel] of [['stop-heading', 0], ['stop-heading-sel', 1]]) {
		map.addLayer({ id, type: 'symbol', source: 'stops', minzoom: 14, filter: ['all', plain, ['>=', ['get', 'heading'], 0], ['==', ['get', 'sel'], sel]], layout: {
			'icon-image': bySteps(STOP_STEPS, (n) => (sel ? `dir-stop-sel@${n}` : ['case', ['==', ['get', 'fav'], 1], `dir-stop-fav@${n}`, `dir-stop@${n}`])),
			'icon-rotate': ['get', 'heading'],
			'icon-rotation-alignment': 'map',
			'icon-size': stopSize(),
			'icon-allow-overlap': true,
			'icon-ignore-placement': true,
		}, paint: { 'icon-opacity': signFade } });
	} else map.addLayer({ id: 'stop-heading', type: 'symbol', source: 'stops', minzoom: 14, filter: ['all', plain, ['>=', ['get', 'heading'], 0]], layout: {
		'icon-image': 'v-arrow',
		'icon-rotate': ['get', 'heading'],
		'icon-rotation-alignment': 'map',
		'icon-size': ['interpolate', ['linear'], ['zoom'], 14, 0.8, 17, ['case', ['==', ['get', 'sel'], 1], 1.35, 1]],
		'icon-allow-overlap': true,
		'icon-ignore-placement': true,
	}, paint: { 'icon-color': ['case', ['==', ['get', 'sel'], 1], modern ? '#1b1b1b' : acc, modern ? ['case', ['==', ['get', 'main'], 1], RED, '#2d3138'] : muted], 'icon-halo-color': modern ? '#fff' : halo, 'icon-halo-width': 1.4, 'icon-translate': modern ? ['interpolate', ['linear'], ['zoom'], 14, ['literal', [0, -16]], 17, ['literal', [0, -22]], 19, ['literal', [0, -28]]] : [0, 0], 'icon-translate-anchor': 'viewport', 'icon-opacity': signFade } });
	addBuildings(dark);
	if (map.getLayer('buildings-3d') && !prefs.Buildings) map.setLayoutProperty('buildings-3d', 'visibility', 'none');
	const bg = dark ? '#000' : '#fff';
	const gray = muted;
	const bad = token('--bad', '#c8243a');
	map.addLayer({ id: 'route-stops', type: 'circle', source: 'route-stops', paint: {
		'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, ['case', ['==', ['get', 'mid'], 1], 2, 3.5], 16, ['case', ['==', ['get', 'mid'], 1], 4, 6]],
		'circle-color': ['case', ['==', ['get', 'past'], 1], ['get', 'color'], bg],
		'circle-stroke-color': ['get', 'color'],
		'circle-stroke-width': 2.2,
	} });
	map.addLayer({ id: 'route-stop-labels', type: 'symbol', source: 'route-stops', minzoom: 12, layout: { 'text-field': ['get', 'label'], 'text-font': FONTS[family()].Bold, 'text-size': 12, 'text-anchor': 'left', 'text-offset': [0.9, 0], 'text-justify': 'left', 'text-optional': true }, paint: { 'text-color': ['case', ['==', ['get', 'past'], 1], gray, dark ? '#fff' : '#1c1c1e'], 'text-halo-color': bg, 'text-halo-width': 1.5 } });
	map.addLayer({ id: 'major', type: 'symbol', source: 'major', maxzoom: modern ? SPLIT : 15.6, layout: {
		...(modern ? { 'icon-anchor': 'center' } : {}),
		'icon-image': modern ? bySteps(MAJOR_STEPS, (i) => ['case', ['==', ['get', 'fav'], 1], `major-fav@${i}`, ['concat', 'major-', ['get', 'kind'], `@${i}`]]) : ['case', ['==', ['get', 'fav'], 1], 'major-fav', 'major'],
		'icon-size': majorSize(),
		'icon-allow-overlap': true,
		'symbol-sort-key': ['-', 0, ['get', 'rank']],
		'text-field': ['step', ['zoom'], ['case', ['==', ['get', 'fav'], 1], ['get', 'name'], ''], 11.5, ['get', 'name']],
		'text-font': FONTS[family()].Bold,
		'text-size': ['interpolate', ['linear'], ['zoom'], 11, 11, 13.5, 12.5, 16, 15],
		'text-anchor': 'top',
		'text-offset': modern ? ['literal', [0, 1.2]] : ['interpolate', ['linear'], ['zoom'], 11, ['literal', [0, 0.9]], 13.5, ['literal', [0, 1.2]], 16, ['literal', [0, 1.5]]],
		'text-optional': true,
		'text-max-width': 9,
	}, paint: { 'text-color': dark ? '#fff' : modern ? '#171b24' : '#0a3d91', 'text-halo-color': dark ? '#000' : '#fff', 'text-halo-width': 1.8, ...(modern ? {} : { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], 14.3, 1, 15.5, 0], 'text-opacity': ['interpolate', ['linear'], ['zoom'], 14.6, 1, 15.5, 0] }) } });
	map.addLayer({ id: 'alerts', type: 'symbol', source: 'alerts', layout: {
		'icon-image': 'alert-pin',
		'icon-size': ['interpolate', ['linear'], ['zoom'], 9, 0.6, 14, 0.9, 17, 1.1],
		'icon-allow-overlap': true,
		'text-field': ['step', ['zoom'], '', 12, ['get', 'name']],
		'text-font': FONTS[family()].Bold,
		'text-size': 12,
		'text-anchor': 'top',
		'text-offset': [0, 1.2],
		'text-optional': true,
	}, paint: { 'text-color': '#ff9f0a', 'text-halo-color': dark ? '#000' : '#fff', 'text-halo-width': 1.6 } });
	map.addLayer({ id: 'traffic-hot', type: 'circle', source: 'traffic', filter: ['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', 'hot'], 1]], minzoom: 7, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 14, 12, 20, 16, 26], 'circle-color': 'rgba(227,6,19,.18)', 'circle-stroke-color': '#e30613', 'circle-stroke-width': 3 } });
	map.addLayer({ id: 'traffic', type: 'symbol', source: 'traffic', filter: ['==', ['geometry-type'], 'Point'], minzoom: 7, layout: {
		'icon-image': ['case', ['!=', ['get', 'icon'], ''], ['concat', 'icon-', ['get', 'icon']], ['concat', 'sign-', ['get', 'sign']]],
		'icon-size': ['interpolate', ['linear'], ['zoom'], 7, ['*', ['get', 'size'], ['case', ['==', ['get', 'hot'], 1], .7, .45]], 12, ['*', ['get', 'size'], ['case', ['==', ['get', 'hot'], 1], 1, .7]], 16, ['*', ['get', 'size'], ['case', ['==', ['get', 'hot'], 1], 1.2, .95]]],
		'icon-allow-overlap': true,
		'symbol-sort-key': ['case', closedType, 0, 1],
	} });
	map.addLayer({ id: 'route-risk-signs', type: 'symbol', source: 'route-risk-signs', layout: { 'icon-image': ['case', ['!=', ['get', 'icon'], ''], ['concat', 'icon-', ['get', 'icon']], ['concat', 'sign-', ['get', 'sign']]], 'icon-size': ['interpolate', ['linear'], ['zoom'], 10, .7, 16, 1.1], 'icon-allow-overlap': true } });
	map.addLayer({ id: 'me', type: 'circle', source: 'me', paint: { 'circle-radius': 7, 'circle-color': acc, 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
	map.addLayer({ id: 'vehicle-dots', type: 'circle', source: 'vehicles', maxzoom: 10, paint: {
		'circle-opacity': ['get', 'fade'],
		'circle-stroke-opacity': ['get', 'fade'],
		'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 3, 11, 5],
		'circle-color': ['case', ['==', ['get', 'live'], 1], ['get', 'color'], bg],
		'circle-stroke-color': ['case', ['==', ['get', 'late'], 1], bad, ['==', ['get', 'live'], 1], bg, ['get', 'color']],
		'circle-stroke-width': ['case', ['==', ['get', 'late'], 1], 2.5, ['==', ['get', 'live'], 1], 1.2, 2],
	} });
	const lateFilter = ['==', ['get', 'late'], 1];
	const instant = { duration: 0, delay: 0 };
	const still = { 'circle-radius-transition': instant, 'circle-opacity-transition': instant, 'circle-stroke-opacity-transition': instant };
	map.addLayer({ id: 'vehicle-late', type: 'circle', source: 'vehicles', minzoom: 10, filter: lateFilter, paint: { 'circle-radius': lateRadius(1), 'circle-color': bad, 'circle-opacity': ['*', .14, ['get', 'fade']], 'circle-stroke-color': bad, 'circle-stroke-width': byZoom((k) => 1.4 + 1.6 * k), 'circle-stroke-opacity': ['get', 'fade'], ...still } });
	needArrow();
	map.addLayer({ id: 'vehicle-heading', type: 'symbol', source: 'vehicles', minzoom: 10, filter: ['>=', ['get', 'heading'], 0], layout: {
		'icon-image': arrowName(),
		'icon-rotate': ['get', 'heading'],
		'icon-rotation-alignment': 'map',
		'icon-size': byZoom((k) => k),
		'icon-allow-overlap': true,
		'icon-ignore-placement': true,
	}, paint: { 'icon-color': ['get', 'color'], 'icon-halo-color': bg, 'icon-halo-width': 1.2, 'icon-opacity': ['get', 'fade'] } });
	map.addLayer({ id: 'vehicles', type: 'symbol', source: 'vehicles', minzoom: 10, layout: {
		'icon-image': ['concat', 'v|', ['get', 'mode'], '|', ['case', ['==', ['get', 'live'], 1], 'l', 'e'], '|', dark ? 'd' : 'l', '|', ['get', 'color']],
		'icon-size': byZoom((k) => k),
		'icon-allow-overlap': true,
		'icon-ignore-placement': true,
		'text-field': prefs.Labels ? ['get', 'label'] : '',
		'text-font': FONTS[family()].Bold,
		'text-anchor': 'left',
		'text-offset': labelOffset(),
		'text-size': byZoom((k, z) => labelSize(z)),
		'text-optional': true,
	}, paint: { 'text-color': ['get', 'color'], 'text-halo-color': bg, 'text-halo-width': 2, 'icon-opacity': ['get', 'fade'], 'text-opacity': ['get', 'fade'] } });
	addModeImages(dark);
	for (const el of rings.values()) el.remove();
	rings.clear();
	applyRemoteLayers();
	applyLayerPrefs();
	push();
}

let marker = null;
let markerEl = null;

function el(tag, cls, text) {
	const e = document.createElement(tag);
	if (cls) e.className = cls;
	if (text !== undefined && text !== null) e.textContent = text;
	return e;
}

function svgIcon(name) {
	const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	s.setAttribute('viewBox', '0 0 24 24');
	s.setAttribute('aria-hidden', 'true');
	s.innerHTML = iconPath(name);
	return s;
}

function renderCard(card, c) {
	card.replaceChildren();
	const top = el('div', 'vc-top');
	const line = el('span', 'vc-line', c.Line ?? '');
	line.style.background = c.Color || '#555';
	line.style.color = c.TextColor || '#fff';
	if (c.LineTip) line.dataset.tip = c.LineTip;
	const head = el('span', 'vc-head', c.Headsign ?? '');
	const status = el('span', `vc-status ${c.DelayClass ?? ''}`.trim(), c.DelayText ?? '');
	if (c.StatusTip) status.dataset.tip = c.StatusTip;
	top.append(line, head, status);
	card.append(top);
	if (c.NextName) {
		const next = el('div', 'vc-next');
		const left = el('div', 'vc-nl');
		left.append(el('span', 'vc-label', c.NextLabel ?? ''), el('span', 'vc-stop', c.NextName));
		const right = el('div', 'vc-nr');
		right.append(el('b', null, c.NextTime ?? ''), el('span', null, c.NextIn ?? ''));
		next.append(left, right);
		card.append(next);
	}
	if (c.Total > 1) {
		const prog = el('div', 'vc-prog');
		const bar = el('div', 'vc-bar');
		const fill = el('i');
		fill.style.width = `${Math.round((Math.max(0, c.Passed) / (c.Total - 1)) * 100)}%`;
		fill.style.background = c.Color || 'var(--acc)';
		bar.append(fill);
		const row = el('div', 'vc-prow');
		row.append(el('span', null, t('StopsDone', { n: Math.max(0, c.Passed + 1), total: c.Total })), el('span', null, c.DestTime ? t('ArriveAt', { time: c.DestTime }) : ''));
		prog.append(bar, row);
		card.append(prog);
	}
	if (c.Extra?.length) {
		const x = el('div', 'vc-extra');
		for (const [k, v] of c.Extra) {
			const d = el('div');
			d.append(el('span', null, k), el('b', null, v));
			x.append(d);
		}
		card.append(x);
	}
	const meta = el('div', 'vc-meta');
	if (c.Vehicle) {
		const b = el('span', 'vc-chip');
		b.dataset.tip = t('VehicleNo', { n: c.Vehicle });
		b.append(svgIcon(c.Mode || 'bus'), c.Vehicle);
		meta.append(b);
	}
	for (const [name, label] of c.Features ?? []) {
		const f = el('span', 'vc-feat');
		f.dataset.tip = label;
		f.setAttribute('aria-label', label);
		f.append(svgIcon(name));
		meta.append(f);
	}
	if (c.Then) {
		const n = el('span', 'vc-chip');
		n.dataset.tip = t('ContinuesAs', { line: c.Then });
		n.append(svgIcon('next'), c.Then);
		meta.append(n);
	}
	const live = el('span', `vc-live ${c.Ts ? '' : 'est'}`.trim());
	if (c.Ts) {
		const s = el('span', null, t('UpdatedAgo', { t: '…' }));
		s.dataset.since = c.Ts;
		live.append(el('i'), s);
		live.dataset.tip = t('LivePosition');
	} else {
		live.append(el('span', null, t('Estimated')));
		live.dataset.tip = t('EstimatedPosition');
	}
	meta.append(live);
	card.append(meta);
}

// Following: the map stays locked on the selected vehicle until someone drags it away.
let follow = 'off';
let followButton = null;
let settling = false;

function drawFollow() {
	if (!followButton) return;
	followButton.parentNode.hidden = follow === 'off';
	followButton.setAttribute('aria-pressed', follow === 'on' ? 'true' : 'false');
}

function holdVehicle() {
	const v = data.selected;
	if (follow !== 'on' || !v || settling || map.isZooming() || map.isRotating() || document.hidden) return;
	const c = map.getCenter();
	const px = metersPerPixel();
	if (Math.abs(c.lat - v.Lat) * 110540 < px * .3 && Math.abs(c.lng - v.Lon) * 73000 < px * .3) return;
	map.jumpTo({ center: [v.Lon, v.Lat] });
}

// 'on' locks the map, 'free' keeps the button that locks it again, 'off' ends following.
export function setFollow(mode) {
	follow = mode;
	drawFollow();
	const v = data.selected;
	if (mode !== 'on' || !map || !v) return;
	settling = true;
	const done = () => {
		settling = false;
		holdVehicle();
	};
	map.once('moveend', done);
	map.easeTo({ center: [v.Lon, v.Lat], zoom: Math.max(map.getZoom(), 15.8), duration: reducedMotion() ? 0 : 700 });
}

export function followMode() {
	return follow;
}

function syncMarker() {
	const v = data.selected;
	if (!map || !lib) return;
	holdVehicle();
	if (!v) {
		marker?.remove();
		marker = null;
		return;
	}
	if (!markerEl) {
		markerEl = document.createElement('div');
		markerEl.className = 'vsel';
		markerEl.innerHTML = '<div class="vcard" hidden></div><div class="vin"><span class="vmark"><span class="vping"></span><span class="varrow" hidden></span><span class="vdot"></span></span><span class="vlabel"></span></div>';
		const cardEl = markerEl.querySelector('.vcard');
		for (const ev of ['mousedown', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchend', 'wheel']) cardEl.addEventListener(ev, (e) => e.stopPropagation());
	}
	const card = markerEl.querySelector('.vcard');
	const c = v.Card;
	card.hidden = !c;
	if (c) {
		const key = JSON.stringify(c);
		if (card.dataset.key !== key) {
			card.dataset.key = key;
			renderCard(card, c);
		}
	}
	markerEl.classList.toggle('est', v.Kind !== 'live');
	const mode = MODES.includes(v.Mode) ? v.Mode : 'bus';
	const dot = markerEl.querySelector('.vdot');
	if (dot.dataset.mode !== mode) {
		dot.dataset.mode = mode;
		dot.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${iconPath(mode)}</svg>`;
	}
	markerEl.querySelector('.vlabel').textContent = v.Label || '';
	const arrow = markerEl.querySelector('.varrow');
	arrow.hidden = !Number.isFinite(v.Heading);
	if (Number.isFinite(v.Heading)) arrow.style.setProperty('--h', `${Math.round(v.Heading)}deg`);
	markerEl.title = v.Kind === 'live' ? '' : 'estimated';
	sizeMarker();
	if (!marker) marker = new lib.Marker({ element: markerEl, anchor: 'left', offset: [0, 0] }).setLngLat([v.Lon, v.Lat]).addTo(map);
	else marker.setLngLat([v.Lon, v.Lat]);
	if (!card.hidden) fitCard(card);
}

function sizeMarker() {
	markerEl?.style.setProperty('--vs', Math.min(2.5, (vehicleScale() * 1.1 + .08) * cfg('SelectedScale')).toFixed(3));
	markerEl?.style.setProperty('--as', cfg('ArrowScale'));
}

function fitCard(card) {
	const area = map.getContainer().getBoundingClientRect();
	const pad = matchMedia('(min-width: 900px)').matches && !modern ? { left: 470, top: 12 } : { left: 8, top: 8 };
	card.classList.remove('below');
	card.style.setProperty('--shift', '0px');
	const r = card.getBoundingClientRect();
	let shift = 0;
	const edge = area.right - (modern ? 60 : 8);
	if (r.right > edge) shift = r.right - edge;
	if (r.left - shift < area.left + pad.left) shift = r.left - (area.left + pad.left);
	card.style.setProperty('--shift', `${Math.round(shift)}px`);
	if (r.top < area.top + pad.top + 56) card.classList.add('below');
}

let tipEl = null;
let touched = -1e9;
let tipTimer = 0;

function tipText(f) {
	const p = f.properties;
	if (f.layer.id === 'vehicles' || f.layer.id === 'vehicle-dots') {
		const sub = [p.live === 1 ? '' : t('Estimated'), p.delay !== '' && p.delay !== undefined && Math.round(+p.delay / 60) !== 0 ? delayText(+p.delay) : '', p.next ? `${t('NextStop')}: ${p.next}` : ''].filter(Boolean).join(' · ');
		return [p.head ? `${p.label} → ${p.head}` : p.label, sub];
	}
	if (f.layer.id === 'route-stops') return [p.name || '', p.label || ''];
	if (f.layer.id === 'alerts') return [p.name || '', p.head || t('Disruptions')];
	if (f.layer.id.startsWith('traffic')) return [p.name || '', p.name === t(`Tr_${p.type}`) ? '' : t(`Tr_${p.type}`)];
	if (f.layer.id === 'major') return [p.name || '', p.fav === 1 ? t('Favorites') : t('Station')];
	return [p.name || '', ''];
}

function showTip(f, point, lift) {
	// The From and To box already says which stop it is.
	if (!f || !map || popupRef?.isOpen()) return;
	clearTimeout(tipTimer);
	const [a, b] = tipText(f);
	if (!a) return;
	if (!tipEl) {
		tipEl = document.createElement('div');
		tipEl.className = 'mtip';
		tipEl.setAttribute('role', 'tooltip');
		map.getContainer().append(tipEl);
	}
	tipEl.innerHTML = '';
	const top = document.createElement('b');
	top.textContent = a;
	tipEl.append(top);
	if (b) {
		const s = document.createElement('span');
		s.textContent = b;
		tipEl.append(s);
	}
	tipEl.style.left = `${point.x}px`;
	tipEl.style.top = `${Math.max(4, point.y - lift)}px`;
	tipEl.hidden = false;
}

function hideTip(delay) {
	clearTimeout(tipTimer);
	tipTimer = setTimeout(() => tipEl && (tipEl.hidden = true), delay);
}

function ping() {
	if (!markerEl) return;
	markerEl.classList.remove('ping');
	void markerEl.offsetWidth;
	markerEl.classList.add('ping');
}

let snapped = [];
let mainStops = new Set();
let favIds = new Set();
let favNames = new Set();
let favWhole = new Set();
let shifts = new Map();
let dodgeFrame = 0;
let dodgeDrawn = 0;

function drawStops() {
	const m = metersPerPixel();
	put('stops', fc(snapped.map((s) => {
		const d = shifts.get(s.Id);
		const at = d ? [s.Lon + d.x * m / (111320 * Math.cos(s.Lat * Math.PI / 180)), s.Lat - d.y * m / 110540] : [s.Lon, s.Lat];
		return { type: 'Feature', geometry: { type: 'Point', coordinates: at }, properties: { id: s.Id, kind: kindOf(s.Id), name: s.Name, sel: s.Sel ? 1 : 0, fav: prefs.FavStars && (favIds.has(s.Id) || (favNames.has(s.Name) && (!s.Platform || favWhole.has(s.Name)))) ? 1 : 0, main: mainStops.has(s.Id) || mainStops.has(s.Name) ? 1 : 0, osm: s.Osm ? 1 : 0, plat: s.Platform ? 1 : 0, heading: Number.isFinite(s.Heading) ? s.Heading : -1 } };
	})));
}

function metersPerPixel() {
	return 40075016.7 * Math.cos(map.getCenter().lat * Math.PI / 180) / (512 * 2 ** map.getZoom());
}

function dodgeTargets() {
	const out = new Map();
	if (!cfg('StopDodge') || map.getZoom() < 15 || !snapped.length) return out;
	const m = metersPerPixel();
	const all = data.selected ? [...data.vehicles, data.selected] : data.vehicles;
	const room = 17 * vehicleScale() + cfg('StopRoom');
	for (const s of snapped) {
		const kx = 111320 * Math.cos(s.Lat * Math.PI / 180) / m, ky = 110540 / m;
		let best = null;
		for (const v of all) {
			const dx = (s.Lon - v.Lon) * kx, dy = (v.Lat - s.Lat) * ky;
			const d = Math.hypot(dx, dy);
			if (d >= room) continue;
			const h = (Number.isFinite(v.Heading) && v.Heading >= 0 ? v.Heading : 0) * Math.PI / 180;
			const rx = Math.cos(h), ry = Math.sin(h);
			const side = dx * rx + dy * ry;
			const along = Math.sqrt(Math.max(0, d * d - side * side));
			const was = shifts.get(s.Id);
			const held = was ? Math.sign(was.x * rx + was.y * ry) : 0;
			const way = Math.abs(side) < 4 ? held || 1 : Math.sign(side);
			const push = Math.sqrt(room * room - along * along) - way * side;
			if (push > 0 && (!best || push > best.push)) best = { push, x: rx * way * push, y: ry * way * push };
		}
		if (best) out.set(s.Id, best);
	}
	return out;
}

function dodge() {
	if (!dodgeFrame && map?.getSource('stops') && document.visibilityState === 'visible') dodgeFrame = requestAnimationFrame(dodgeStep);
}

function dodgeStep(now) {
	dodgeFrame = 0;
	if (!map?.getSource('stops')) return;
	if (now - dodgeDrawn < 33) return dodge();
	const ease = reducedMotion() ? 1 : 1 - Math.exp(-Math.min(120, now - dodgeDrawn) / 110);
	dodgeDrawn = now;
	const want = dodgeTargets();
	const next = new Map();
	let moved = false;
	for (const id of new Set([...want.keys(), ...shifts.keys()])) {
		const a = shifts.get(id) ?? { x: 0, y: 0 }, b = want.get(id) ?? { x: 0, y: 0 };
		const gap = Math.hypot(b.x - a.x, b.y - a.y);
		if (gap > .3) moved = true;
		const d = gap > .3 ? { x: a.x + (b.x - a.x) * ease, y: a.y + (b.y - a.y) * ease } : a;
		if (want.has(id) || Math.hypot(d.x, d.y) > .4) next.set(id, d);
	}
	if (!moved && next.size === shifts.size) return;
	shifts = next;
	drawStops();
	dodge();
}

const lastPut = new WeakMap();

// A source whose data did not change is left alone: every update makes the map rebuild its tiles and labels.
function put(id, value) {
	const src = map.getSource(id);
	if (!src) return;
	const key = JSON.stringify(value);
	if (lastPut.get(src) === key) return;
	lastPut.set(src, key);
	src.setData(value);
}

let linesPut = null;

// A replaced picture is used at once: everything drawn from the old one is drawn again.
addEventListener('icon-set', () => {
	glyphsReady = null;
	for (const k of Object.keys(pics)) delete pics[k];
	if (!map) return;
	for (const id of map.listImages()) if (/^(v\||stop-|major-|sign-)/.test(id)) map.removeImage(id);
	loadGlyphs().then(() => push());
	addModeImages(mapDark()).then(() => push());
});

addEventListener('stop-fixes', () => push());

function push() {
	syncMarker();
	syncLate();
	if (!map?.getSource('vehicles') || !map.getSource('route-stops')) return;
	map.getSource('vehicles').setData(vehicleFeatures(Object.keys(glyphs).length ? data.vehicles : []));
	// Stops an administrator placed stay where they were put; hidden ones are not drawn.
	const fixed = new Map(stopFixes().map((f) => [f.Stop, f]));
	const shownStops = data.stops.filter((s) => !fixed.get(s.Id)?.Hidden);
	snapped = [...snapTo(shownStops.filter((s) => !fixed.get(s.Id)?.Lat), osmStops), ...shownStops.filter((s) => fixed.get(s.Id)?.Lat).map((s) => ({ ...s, Lat: fixed.get(s.Id).Lat, Lon: fixed.get(s.Id).Lon, Osm: true }))];
	drawStops();
	dodge();
	put('route', routeWithRisk(data.route));
	put('route-risk-signs', riskSigns);
	const lines = data.lines.length && data.linesFc ? data.linesFc : null;
	const lineSrc = map.getSource('lines');
	if (lineSrc && (linesPut?.src !== lineSrc || linesPut.value !== lines)) {
		linesPut = { src: lineSrc, value: lines };
		lineSrc.setData(lines ?? fc([]));
	}
	put('route-stops', fc(data.routeStops.map((s) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [s.Lon, s.Lat] }, properties: { id: s.Id, color: s.Color, past: s.Past ? 1 : 0, mid: s.Mid ? 1 : 0, label: s.Label ?? '', name: s.Name ?? '' } }))));
	put('alerts', fc(data.alerts.map((a) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [a.Lon, a.Lat] }, properties: { id: a.Ids.join(','), name: a.Name, head: a.Header ?? '' } }))));
	put('major', fc(data.major.filter((s) => (prefs.FavStars || !s.Fav) && !s.Ids.every((id) => fixed.get(id)?.Hidden)).map((s, i) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [s.Lon, s.Lat] }, properties: { id: s.Ids.join(','), kind: majorKind(s.Ids), name: s.Name, fav: s.Fav ? 1 : 0, plat: s.Fav && !s.Whole ? 1 : 0, rank: s.Fav ? 1000 : (s.Lines ?? 0) - i * 0.01 } }))));
	put('traffic', fc(data.traffic.flatMap((e) => {
		const props = { id: e.Id, type: e.Type, sign: signOf(e), icon: e.Icon ?? '', size: e.Size ?? 1, name: e.Title || t(`Tr_${e.Type}`), hot: trafficHot.has(e.Id) ? 1 : 0 };
		return [
			...e.Areas.map((ring) => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: props })),
			...e.Lines.map((line) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: line }, properties: props })),
			...(guessedRoads.get(`${e.Id}@${e.Changed}`) ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: guessedRoads.get(`${e.Id}@${e.Changed}`) }, properties: { ...props, guess: 1 } }] : []),
			...(e.Points.length ? e.Points : [e.Lines[0]?.[0] ?? e.Areas[0]?.[0]].filter(Boolean)).map((p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: props })),
		];
	})));
	put('me', data.me ? fc([{ type: 'Feature', geometry: { type: 'Point', coordinates: [data.me.Lon, data.me.Lat] }, properties: {} }]) : fc([]));
}

// Battery saver draws the map with fewer pixels. Text stays readable and the graphics chip does about half the work.
const sharpness = () => Math.min(window.devicePixelRatio || 1, store.Get('settings').Refresh === 'saver' ? 1.4 : 2);

store.On('settings', () => {
	if (map && Math.abs(map.getPixelRatio() - sharpness()) > .01) map.setPixelRatio(sharpness());
});

export function initMap(el, { center, zoom = 13, styles }) {
	styleUrls = styles;
	if (ready) return ready;
	ready = (async () => {
		try {
			await loadLib();
			if (!lib.supported?.({ failIfMajorPerformanceCaveat: false }) && lib.supported) throw new Error('webgl');
			currentStyle = styleUrl();
			map = new lib.Map({ container: el, style: currentStyle, center: [center.Lon, center.Lat], zoom, attributionControl: { compact: true }, pitchWithRotate: true, dragRotate: false, maxPitch: 60, fadeDuration: 120, renderWorldCopies: false, maxTileCacheSize: 12, maxTileCacheZoomLevels: 1, pixelRatio: sharpness() });
			applyRotate();
			el.append(controls());
			map.on('style.load', () => {
				osmKey = '';
				osmStops = [];
				addLayers();
			});
			map.on('zoom', () => {
				sizeMarker();
				if (shifts.size && map.getSource('stops')) drawStops();
				dodge();
			});
			map.on('idle', () => {
				if (data.stops.length && refreshOsm()) push();
			});
			map.on('styleimagemissing', (e) => {
				if (!e.id?.startsWith('v|') || map.hasImage(e.id)) return;
				const img = vehicleImage(e.id);
				if (img) map.addImage(e.id, img, { pixelRatio: img.width / 36 });
			});
			loadGlyphs().then(() => push());
			map.on('error', (e) => {
				if (String(e?.error?.message ?? '').includes('style') && currentStyle !== styleUrls.Light && currentStyle !== styleUrls.Dark) map.setStyle(currentStyle = isDark() ? styleUrls.Dark : styleUrls.Light);
			});
			let moveTimer = 0;
			let userMove = false;
			let lastInput = 0;
			for (const ev of ['pointerdown', 'wheel', 'touchstart', 'keydown']) map.getCanvasContainer().addEventListener(ev, () => { lastInput = Date.now(); touchedAt = lastInput; }, { passive: true });
			map.on('movestart', (e) => {
				userMove = !!e.originalEvent || Date.now() - lastInput < 1500;
			});
			map.on('moveend', (e) => {
				if (userMove || e.originalEvent || Date.now() - lastInput < 1500) {
					const c = map.getCenter();
					const v = viewSize();
					for (const fn of cameraListeners) fn({ Lat: c.lat, Lon: c.lng, Zoom: map.getZoom(), Bearing: map.getBearing(), Pitch: map.getPitch(), W: v.W, H: v.H });
				}
				userMove = false;
				clearTimeout(moveTimer);
				moveTimer = setTimeout(() => handlers.move?.(bounds(), map.getZoom()), 250);
			});
			map.on('render', syncLate);
			// Moving vehicles alone never need more than 30 frames a second, whatever the screen can do.
			const repaint = map.triggerRepaint.bind(map);
			let painted = 0;
			let queued = 0;
			map.on('render', () => { painted = performance.now(); });
			map.triggerRepaint = () => {
				const left = painted + (frameMs > 45 ? 60 : FRAME - 2) - performance.now();
				if (left <= 0 || map.isMoving()) return repaint();
				queued ||= setTimeout(() => {
					queued = 0;
					repaint();
				}, left);
			};
			map.on('click', (e) => {
				const r = touch() ? 14 : 8;
				const box = [[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]];
				if (!handlers.point) {
					if (handlers.routeStop && map.getLayer('route-stops') && !map.queryRenderedFeatures(box, { layers: ['vehicles', 'vehicle-dots'].filter((l) => map.getLayer(l)) }).length) {
						const hit = map.queryRenderedFeatures(box, { layers: ['route-stops', 'route-stop-labels'] })[0];
						if (hit) return handlers.routeStop(hit.properties.id);
					}
					const layers = ['vehicles', 'vehicle-dots', 'stops', 'route-stops', 'major', ...TRAFFIC_LAYERS].filter((l) => map.getLayer(l));
					if (handlers.empty && !map.queryRenderedFeatures(box, { layers }).length) handlers.empty();
					return;
				}
				if (map.getLayer('vehicles') && map.queryRenderedFeatures(box, { layers: ['vehicles'] }).length) return;
				const stop = map.getLayer('stops') ? map.queryRenderedFeatures(box, { layers: ['stops'] })[0] : null;
				const major = !stop && map.getLayer('major') ? map.queryRenderedFeatures(box, { layers: ['major'] })[0] : null;
				const hit = stop ?? major;
				const at = hit ? hit.geometry.coordinates : [e.lngLat.lng, e.lngLat.lat];
				const ids = hit ? String(hit.properties.id).split(',') : [];
				handlers.point({ Lat: at[1], Lon: at[0], Stop: hit ? { Id: ids[0], Ids: ids, Name: hit.properties.name, Major: !!major && hit.properties.plat !== 1 } : null });
			});
			const away = (f, pt) => {
				const q = map.project(f.geometry.coordinates);
				return Math.hypot(q.x - pt.x, q.y - pt.y);
			};
			const nearestVehicle = (pt, r) => {
				const layers = ['vehicles', 'vehicle-dots'].filter((l) => map.getLayer(l));
				return map.queryRenderedFeatures([[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]], { layers }).sort((a, b) => away(a, pt) - away(b, pt))[0] ?? null;
			};
			const vehicleClick = (ft) => {
				const p = ft.properties;
				if (p.id) return handlers.vehicle?.(p.id);
				const [lon, lat] = ft.geometry.coordinates;
				const el = document.createElement('div');
				el.className = 'mpop-in';
				const title = document.createElement('div');
				title.className = 'mpop-t';
				title.textContent = p.label ? `${p.label}${p.head ? ` → ${p.head}` : ''}` : t(`Mode_${p.mode}`);
				const sub = document.createElement('div');
				sub.className = 'mpop-s';
				sub.textContent = [p.live === 1 ? t('LivePosition') : t('EstimatedPosition'), p.vno ? t('VehicleNo', { n: p.vno }) : ''].filter(Boolean).join(' · ');
				const note = document.createElement('div');
				note.className = 'mpop-s';
				note.textContent = t('NoTripInfo');
				el.append(title, sub, note);
				popup(lat, lon, el);
			};
			const under = (e, layer) => map.getLayer(layer) && map.queryRenderedFeatures([[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]], { layers: [layer] }).length > 0;
			// Stops are small and buses cover them, so a tap takes whatever is closest to the finger.
			const nearestStop = (e, r) => {
				if (!map.getLayer('stops') || (map.getZoom() < 14 && under(e, 'major'))) return null;
				const hidden = (p) => modern && map.getZoom() < SPLIT && p.main === 1 && p.sel !== 1;
				return map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: ['stops'] }).filter((f) => !hidden(f.properties)).sort((a, b) => away(a, e.point) - away(b, e.point))[0] ?? null;
			};
			map.on('click', (e) => {
				const direct = nearestVehicle(e.point, 1);
				if (direct) return vehicleClick(direct);
				const layers = TRAFFIC_LAYERS.filter((l) => map.getLayer(l));
				const road = !handlers.point && layers.length ? map.queryRenderedFeatures([[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]], { layers })[0] : null;
				const event = road && data.traffic.find((x) => x.Id === road.properties.id);
				if (event && !nearestStop(e, 6)) return trafficCard(event, e.lngLat.lat, e.lngLat.lng);
				const other = under(e, 'major') || under(e, 'alerts');
				const bus = touch() && !other ? nearestVehicle(e.point, 14) : null;
				const stop = handlers.point ? null : nearestStop(e, other ? 6 : touch() ? 16 : 6);
				if (stop && (!bus || away(stop, e.point) <= away(bus, e.point))) return handlers.stop?.(stop.properties.id, { Platform: stop.properties.plat === 1 });
				if (bus) vehicleClick(bus);
			});
			map.on('click', 'alerts', (e) => !handlers.point && handlers.stop?.(e.features[0].properties.id));
			map.on('click', 'major', (e) => !handlers.point && !under(e, 'vehicles') && !nearestStop(e, 6) && handlers.stop?.(e.features[0].properties.id, { Platform: e.features[0].properties.plat === 1 }));
			for (const l of ['vehicles', 'vehicle-dots', 'stops', 'route-stops', 'major', 'alerts', ...TRAFFIC_LAYERS]) {
				map.on('mouseenter', l, () => (map.getCanvas().style.cursor = 'pointer'));
				map.on('mouseleave', l, () => (map.getCanvas().style.cursor = ''));
			}
			for (const l of ['vehicles', 'vehicle-dots', 'stops', 'route-stops', 'major', 'alerts', 'traffic', 'traffic-line', 'traffic-slow']) {
				// After a tap a phone also reports a mouse that moved there. It never leaves, so neither would the name.
				map.on('mousemove', l, (e) => performance.now() - touched > 1500 && showTip(e.features[0], e.point, 16));
				map.on('mouseleave', l, () => hideTip(0));
				map.on('touchstart', l, (e) => showTip(e.features[0], e.point, 72));
			}
			map.on('touchstart', () => { touched = performance.now(); });
			map.on('touchend', () => {
				touched = performance.now();
				hideTip(900);
			});
			map.on('touchcancel', () => hideTip(0));
			map.on('dragstart', (e) => {
				hideTip(0);
				if (follow === 'on' && e.originalEvent) setFollow('free');
			});
			map.on('zoomend', holdVehicle);
			map.on('idle', guessRoads);
			// Icons an administrator uploaded are fetched the first time something shows them.
			map.on('styleimagemissing', (e) => {
				if (!/^icon-[a-f0-9]{18}$/.test(e.id) || asked.has(e.id)) return;
				asked.add(e.id);
				fetch(`/up/icon/${e.id.slice(5)}`).then((r) => (r.ok ? r.blob() : Promise.reject())).then(createImageBitmap).then((img) => {
					if (map && !map.hasImage(e.id)) map.addImage(e.id, img, { pixelRatio: 2 });
				}).catch(() => asked.delete(e.id));
			});
			map.on('move', placeEffects);
			await new Promise((r) => map.once('load', r));
			return map;
		} catch (e) {
			console.warn('[map] unavailable', e.message);
			map = null;
			return null;
		}
	})();
	return ready;
}

export function themeChanged() {
	if (!map) return;
	const next = styleUrl();
	if (next === currentStyle) return;
	currentStyle = next;
	map.setStyle(next, { diff: false });
}

export function bounds() {
	if (!map) return null;
	const b = map.getBounds();
	return [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()];
}

export function zoom() {
	return map?.getZoom() ?? 0;
}

export function on(kind, fn) {
	handlers[kind] = fn;
}

export function setPadding(p) {
	if (!map) return;
	const old = map.getPadding();
	if (Object.keys(p).every((k) => p[k] === old[k])) return;
	map.setPadding(p);
}

function ctlButton(name, label, onClick) {
	const b = document.createElement('button');
	b.type = 'button';
	b.setAttribute('aria-label', label);
	b.title = label;
	b.innerHTML = `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${iconPath(name)}</svg>`;
	b.addEventListener('click', onClick);
	return b;
}

let styleMenu = null;

function closeStyleMenu() {
	styleMenu?.remove();
	styleMenu = null;
}

function openStyleMenu(anchor) {
	if (styleMenu) return closeStyleMenu();
	const menu = document.createElement('div');
	menu.className = 'stylemenu';
	menu.setAttribute('role', 'menu');
	const head = document.createElement('div');
	head.className = 'h';
	head.textContent = t('MapStyle');
	menu.append(head);
	for (const id of MAP_STYLES) {
		const b = document.createElement('button');
		b.type = 'button';
		b.setAttribute('role', 'menuitemradio');
		b.setAttribute('aria-checked', prefs.Style === id ? 'true' : 'false');
		b.textContent = t(`Style_${id}`);
		if (prefs.Style === id) b.insertAdjacentHTML('beforeend', `<svg class="i s" viewBox="0 0 24 24" aria-hidden="true">${iconPath('check')}</svg>`);
		b.addEventListener('click', () => {
			closeStyleMenu();
			dispatchEvent(new CustomEvent('mapstyle', { detail: id }));
		});
		menu.append(b);
	}
	const box = map.getContainer();
	box.append(menu);
	const r = anchor.getBoundingClientRect();
	const c = box.getBoundingClientRect();
	menu.style.top = `${r.top - c.top}px`;
	menu.style.right = `${c.right - r.left + 8}px`;
	styleMenu = menu;
	const away = (e) => {
		if (!menu.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) {
			closeStyleMenu();
			document.removeEventListener('pointerdown', away, true);
		}
	};
	document.addEventListener('pointerdown', away, true);
}

function controls() {
	const wrap = document.createElement('div');
	wrap.className = 'mapctl';
	const zoom = document.createElement('div');
	zoom.className = 'grp';
	zoom.append(ctlButton('plus', t('ZoomIn'), () => map.zoomIn({ duration: 220 })), ctlButton('minus', t('ZoomOut'), () => map.zoomOut({ duration: 220 })));
	const tools = document.createElement('div');
	tools.className = 'grp';
	const tilt = ctlButton('box', t('Tilt3D'), () => {
		const on = map.getPitch() < 5;
		map.easeTo({ pitch: on ? 55 : 0, zoom: on ? Math.max(map.getZoom(), 16) : map.getZoom(), duration: 600 });
		tilt.setAttribute('aria-pressed', on ? 'true' : 'false');
	});
	tilt.setAttribute('aria-pressed', 'false');
	map.on('pitchend', () => tilt.setAttribute('aria-pressed', map.getPitch() >= 5 ? 'true' : 'false'));
	const layers = ctlButton('layers', t('MapStyle'), () => openStyleMenu(layers));
	tools.append(ctlButton('locate', t('MyLocation'), () => dispatchEvent(new CustomEvent('maplocate'))), tilt, layers);
	const hold = document.createElement('div');
	hold.className = 'grp';
	followButton = ctlButton('live', t('FollowBus'), () => setFollow(follow === 'on' ? 'free' : 'on'));
	hold.append(followButton);
	wrap.append(zoom, tools, hold);
	drawFollow();
	return wrap;
}

const cameraListeners = [];

export function onCamera(fn) {
	cameraListeners.push(fn);
}

function viewSize() {
	const p = map.getPadding();
	const canvas = map.getCanvas();
	return { W: Math.max(1, canvas.clientWidth - p.left - p.right), H: Math.max(1, canvas.clientHeight - p.top - p.bottom) };
}

export function setCamera(c) {
	if (!map || !Number.isFinite(c?.Lat) || !Number.isFinite(c?.Lon)) return;
	let z = c.Zoom ?? map.getZoom();
	if (c.W > 0 && c.H > 0) {
		const v = viewSize();
		z += Math.log2(Math.min(v.W / c.W, v.H / c.H));
	}
	z = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), z));
	map.easeTo({ center: [c.Lon, c.Lat], zoom: z, bearing: c.Bearing ?? 0, pitch: c.Pitch ?? 0, duration: reducedMotion() ? 0 : 300 });
}

export function flyTo(lat, lon, z) {
	if (!located({ Lat: lat, Lon: lon })) return;
	map?.easeTo({ center: [lon, lat], zoom: z ?? Math.max(map.getZoom(), 14), duration: reducedMotion() ? 0 : 600 });
}

export function focus(lat, lon, z) {
	if (!map || !Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) return;
	flyTo(lat, lon, Math.max(map.getZoom(), z));
}

let touchedAt = 0;

export function movedSince(at) {
	return touchedAt > at;
}

export function getCamera() {
	if (!map) return null;
	const c = map.getCenter();
	return { center: [c.lng, c.lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
}

export function restoreCamera(c) {
	if (map && c) map.easeTo({ ...c, duration: reducedMotion() ? 0 : 500 });
}

// Keeps (lat, lon) in the middle of the visible map and zooms so that the given points fit around it.
export function frame(lat, lon, points = [], min = 15, max = 17) {
	if (!map || !located({ Lat: lat, Lon: lon })) return;
	const { W, H } = viewSize();
	const y = (la) => Math.log(Math.tan(Math.PI / 4 + (la * Math.PI) / 360)) / (2 * Math.PI);
	let zoom = max;
	for (const [la, lo] of points.filter(realPoint)) {
		const dx = Math.abs(lo - lon) / 360, dy = Math.abs(y(la) - y(lat));
		if (dx > 0) zoom = Math.min(zoom, Math.log2(Math.max(40, W / 2 - 50) / (dx * 512)));
		if (dy > 0) zoom = Math.min(zoom, Math.log2(Math.max(40, H / 2 - 50) / (dy * 512)));
	}
	map.easeTo({ center: [lon, lat], zoom: Math.max(min, zoom), duration: reducedMotion() ? 0 : 600 });
}

export function fit(points, maxZoom = 15) {
	points = points.filter(([la, lo]) => Number.isFinite(la) && Number.isFinite(lo) && !(la === 0 && lo === 0));
	if (!map || !points.length) return;
	let s = 90, w = 180, n = -90, e = -180;
	for (const [la, lo] of points) {
		s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo);
	}
	map.fitBounds([[w, s], [e, n]], { padding: 50, maxZoom, duration: reducedMotion() ? 0 : 600 });
}

// A real position: stops some operators publish without one come as 0,0 (or were -1,-1), which is off Africa.
const located = (x) => Number.isFinite(x?.Lat) && Number.isFinite(x?.Lon) && !(x.Lat === 0 && x.Lon === 0) && Math.abs(x.Lat) > 1;
const realPoint = (p) => Array.isArray(p) && located({ Lat: p[0], Lon: p[1] });
const cleanShape = (shape) => (shape ?? []).filter(realPoint);

export function setStops(list) {
	data.stops = list.filter(located);
	push();
}

let trafficHot = new Set();

// Where the police give only a point, the road it lies on is taken from the map tiles already on screen
// and a stretch of it is drawn: as long as the kilometers in the text say, otherwise a short piece.
const guessedRoads = new Map();
const ROAD_KINDS = { D: ['motorway'], R: ['motorway', 'trunk'], I: ['trunk', 'primary'], II: ['secondary'], III: ['tertiary'] };

function roadOf(e) {
	const m = `${e.Title} ${e.Text}`.match(/\b(D\d+|R\d+|I{1,3}\/\d+)\b/);
	return m ? ROAD_KINDS[/^[DR]/.test(m[1]) ? m[1][0] : m[1].split('/')[0]] ?? null : null;
}

function stretchOf(e) {
	const km = `${e.Title} ${e.Text}`.match(/km\s*(\d+)[,.](\d+)\s*(?:-|–|po|do)\s*(?:km\s*)?(\d+)[,.](\d+)/);
	if (km) {
		const len = Math.abs(+`${km[3]}.${km[4]}` - +`${km[1]}.${km[2]}`) * 1000;
		if (len >= 50 && len <= 3000) return len;
	}
	return CLOSED.includes(e.Type) ? 250 : 200;
}

const meters = (a, b) => Math.hypot((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 111320;

function piece(line, at, len) {
	const cum = [0];
	for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + meters(line[i - 1], line[i]));
	const from = Math.max(0, at - len / 2), to = Math.min(cum.at(-1), at + len / 2);
	const point = (d) => {
		const i = Math.max(1, cum.findIndex((c) => c >= d));
		const k = cum[i] === cum[i - 1] ? 0 : (d - cum[i - 1]) / (cum[i] - cum[i - 1]);
		return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * k, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * k];
	};
	return [point(from), ...line.filter((_, i) => cum[i] > from && cum[i] < to), point(to)];
}

function guessRoads() {
	if (!map || map.getZoom() < 12 || !data.traffic.length) return;
	const size = [map.getCanvas().clientWidth, map.getCanvas().clientHeight];
	let changed = false;
	for (const e of data.traffic) {
		const key = `${e.Id}@${e.Changed}`;
		if (guessedRoads.has(key) || e.Lines.length || e.Areas.length || e.Points.length !== 1) continue;
		const p = map.project(e.Points[0]);
		if (p.x < 0 || p.y < 0 || p.x > size[0] || p.y > size[1]) continue;
		const kinds = roadOf(e);
		let best = null;
		for (const f of map.queryRenderedFeatures([[p.x - 24, p.y - 24], [p.x + 24, p.y + 24]])) {
			if (!['transportation', 'streets'].includes(f.sourceLayer) || !/LineString/.test(f.geometry.type)) continue;
			const kind = f.properties.class ?? f.properties.kind;
			if (!['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'residential', 'unclassified'].includes(kind)) continue;
			for (const line of f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates) {
				const px = line.map((c) => map.project(c));
				for (let i = 1; i < px.length; i++) {
					const a = px[i - 1], b = px[i], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
					const k = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
					const d = Math.hypot(a.x + k * dx - p.x, a.y + k * dy - p.y) + (kinds && !kinds.includes(kind) ? 30 : 0);
					if (!best || d < best.d) best = { d, line, i, k };
				}
			}
		}
		const hit = best && best.d <= 14 ? best : null;
		let way = null;
		if (hit) {
			let at = 0;
			for (let i = 1; i < hit.i; i++) at += meters(hit.line[i - 1], hit.line[i]);
			at += meters(hit.line[hit.i - 1], hit.line[hit.i]) * hit.k;
			way = piece(hit.line, at, stretchOf(e));
			if (way.length < 2 || meters(way[0], way.at(-1)) < 20) way = null;
		}
		guessedRoads.set(key, way);
		changed = true;
	}
	if (changed) push();
}

// Events on the way someone plans get a red ring.
export function setTrafficFocus(ids) {
	trafficHot = new Set(ids);
	push();
}

export function setTraffic(list) {
	data.traffic = list;
	push();
	placeEffects();
}

const asked = new Set();
const effects = new Map();
let fxBox = null;

// Effects an administrator set on an event: a warning pulse like on late buses, a glow or a blink.
// They are plain elements over the map that follow it, so they never make the map draw again.
function placeEffects() {
	if (!map) return;
	const want = map.getZoom() >= 7 ? data.traffic.filter((e) => e.Effect && (e.Points[0] ?? e.Lines[0]?.[0])) : [];
	if (!fxBox && want.length) {
		fxBox = document.createElement('div');
		fxBox.className = 'fx';
		map.getCanvasContainer().insertBefore(fxBox, map.getCanvas().nextSibling);
	}
	const keep = new Set(want.map((e) => e.Id));
	for (const [id, el] of effects) if (!keep.has(id)) {
		el.remove();
		effects.delete(id);
	}
	const z = map.getZoom();
	const k = z < 12 ? .55 + (z - 7) * .06 : z < 16 ? .85 + (z - 12) * .06 : 1.1;
	for (const e of want) {
		let el = effects.get(e.Id);
		if (!el || el.dataset.kind !== e.Effect) {
			el?.remove();
			el = document.createElement('div');
			el.dataset.kind = e.Effect;
			el.className = `fx-${e.Effect}`;
			el.append(document.createElement('i'), document.createElement('u'));
			effects.set(e.Id, el);
			fxBox.append(el);
		}
		el.style.setProperty('--c', e.Color || '#d8001c');
		const p = map.project(e.Points[0] ?? e.Lines[0][0]);
		el.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) scale(${(k * (e.Size ?? 1)).toFixed(3)})`;
	}
}

const TRAFFIC_LAYERS = ['traffic', 'traffic-line', 'traffic-slow', 'traffic-area'];

function trafficCard(e, lat, lon) {
	const when = (ms) => new Date(ms).toLocaleString(lang(), { day: 'numeric', month: 'numeric', year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : 'numeric', hour: '2-digit', minute: '2-digit' });
	const el = document.createElement('div');
	el.className = 'mpop-in tpop';
	const line = (cls, text) => {
		if (!text) return;
		const d = document.createElement('div');
		d.className = cls;
		d.textContent = text;
		el.append(d);
	};
	const head = document.createElement('div');
	head.className = 'tpop-h';
	const sign = new Image(28, 28);
	sign.src = signUrl(signOf(e));
	sign.alt = '';
	const name = document.createElement('div');
	name.className = 'mpop-t';
	name.textContent = e.Title || t(`Tr_${e.Type}`);
	head.append(sign, name);
	el.append(head);
	line('mpop-s', [e.Title ? t(`Tr_${e.Type}`) : '', e.Place].filter(Boolean).join(' · '));
	line('tpop-x', e.Text);
	line('mpop-s', e.Delay ? t('Tr_delay', { n: e.Delay }) : '');
	line('mpop-s', e.Detour ? `${t('Tr_detour')}: ${e.Detour}` : '');
	line('mpop-s', guessedRoads.get(`${e.Id}@${e.Changed}`) ? t('Tr_approx') : '');
	line('mpop-s', [e.To ? t('Tr_until', { t: when(e.To) }) : '', t(`Tr_${e.By}`) || '', 'Polícia SR'].filter(Boolean).join(' · '));
	popup(lat, lon, el);
}

export function setAlerts(list) {
	data.alerts = list.filter(located);
	push();
}

export function setMajor(list, all = list) {
	data.major = list.filter(located);
	if (all.length) mainStops = new Set(all.flatMap((m) => [...m.Ids, m.Name]));
	const favs = data.major.filter((m) => m.Fav);
	favIds = new Set(favs.flatMap((m) => m.Ids));
	favNames = new Set(favs.map((m) => m.Name));
	favWhole = new Set(favs.filter((m) => m.Whole).map((m) => m.Name));
	push();
}

function bandFeatures(lines) {
	const step = 0.00018;
	const reach = 15;
	const tight = 8;
	const lat0 = lines[0]?.Shape[0]?.[0] ?? 49;
	const sx = Math.cos(lat0 * Math.PI / 180);
	const m = 111320;
	const groups = new Map();
	const gid = lines.map((l, i) => {
		const key = l.Group ?? `#${i}`;
		if (!groups.has(key)) groups.set(key, groups.size);
		return groups.get(key);
	});
	const heading = (pts) => pts.map((_, i) => {
		const [a0, b0] = pts[Math.max(0, i - 2)];
		const [a1, b1] = pts[Math.min(pts.length - 1, i + 2)];
		const dx = (b1 - b0) * sx, dy = a1 - a0;
		const n = Math.hypot(dx, dy) || 1;
		return [dx / n, dy / n];
	});
	const dense = lines.map((l) => {
		const pts = [];
		const s = l.Shape;
		for (let i = 0; i < s.length; i++) {
			const [a, b] = s[i];
			if (i) {
				const [pa, pb] = s[i - 1];
				const n = Math.min(400, Math.floor(Math.hypot(a - pa, (b - pb) * sx) / (step * .6)));
				for (let j = 1; j < n; j++) pts.push([pa + (a - pa) * j / n, pb + (b - pb) * j / n]);
			}
			pts.push([a, b]);
		}
		return pts;
	});
	const median = (arr, r) => arr.map((_, i) => {
		const w = arr.slice(Math.max(0, i - r), i + r + 1).sort((p, q) => p - q);
		return w[w.length >> 1];
	});
	const average = (arr, r) => arr.map((_, i) => {
		const w = arr.slice(Math.max(0, i - r), i + r + 1);
		return w.reduce((p, q) => p + q, 0) / w.length;
	});
	const index = (r) => {
		const cell = r / m;
		const grid = new Map();
		const add = (li, i, pt, d) => {
			const k = Math.round(pt[0] / cell) * 1048576 + Math.round(pt[1] * sx / cell);
			let c = grid.get(k);
			if (!c) grid.set(k, (c = []));
			c.push({ li, g: gid[li], i, pt, d });
		};
		const around = (pt, d, fn) => {
			const ra = Math.round(pt[0] / cell), rb = Math.round(pt[1] * sx / cell);
			for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) {
				const c = grid.get((ra + x) * 1048576 + rb + y);
				if (!c) continue;
				for (const e of c) {
					const da = (e.pt[0] - pt[0]) * m, db = (e.pt[1] - pt[1]) * m * sx;
					const dist2 = da * da + db * db;
					if (dist2 > r * r || Math.abs(e.d[0] * d[0] + e.d[1] * d[1]) < .7) continue;
					fn(e, dist2);
				}
			}
		};
		return { add, around };
	};
	const placed = [];
	const pathIndex = index(reach);
	dense.forEach((pts, li) => {
		const d = heading(pts);
		const target = [], hit = [];
		pts.forEach((pt, i) => {
			let best = null, bd = Infinity;
			pathIndex.around(pt, d[i], (e, dist) => {
				if (dist < bd) {
					bd = dist;
					best = e;
				}
			});
			if (!best) {
				target.push(pt);
				hit.push(0);
				return;
			}
			const path = placed[best.li];
			let q = best.pt, qd = Infinity;
			for (let j = Math.max(0, best.i - 1); j < Math.min(path.length - 1, best.i + 1); j++) {
				const [a0, b0] = path[j], [a1, b1] = path[j + 1];
				const vx = (b1 - b0) * sx, vy = a1 - a0, wx = (pt[1] - b0) * sx, wy = pt[0] - a0;
				const len = vx * vx + vy * vy;
				const t = len ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / len)) : 0;
				const c = [a0 + (a1 - a0) * t, b0 + (b1 - b0) * t];
				const cd = Math.hypot(c[0] - pt[0], (c[1] - pt[1]) * sx);
				if (cd < qd) {
					qd = cd;
					q = c;
				}
			}
			target.push(q);
			hit.push(1);
		});
		const w = average(median(hit, 2), 3);
		const pos = pts.map(([a, b], i) => [a + (target[i][0] - a) * w[i], b + (target[i][1] - b) * w[i]]);
		placed.push(pos);
		const pd = heading(pos);
		pos.forEach((pt, i) => pathIndex.add(li, i, pt, pd[i]));
	});
	const dirs = placed.map(heading);
	const shareIndex = index(tight);
	placed.forEach((pos, li) => pos.forEach((pt, i) => shareIndex.add(li, i, pt, dirs[li][i])));
	const out = [];
	placed.forEach((pos, li) => {
		const g = gid[li];
		const raw = [], cover = [];
		pos.forEach((pt, i) => {
			const d = dirs[li][i];
			const found = new Map();
			shareIndex.around(pt, d, (e) => {
				const f = found.get(e.g);
				if (!f || e.li < f.li) found.set(e.g, e);
			});
			if (!found.has(g) || found.get(g).li > li) found.set(g, { li, g, i, pt, d });
			const ids = [...found.keys()].sort((p, q) => p - q);
			const ref = found.get(ids[0]).d;
			const side = ref[0] * d[0] + ref[1] * d[1] >= 0 ? 1 : -1;
			raw.push(side * (ids.indexOf(g) - (ids.length - 1) / 2));
			cover.push(found.get(g).li < li ? 1 : 0);
		});
		const ks = average(median(raw, 2), 2).map((k) => Math.round(k * 8) / 8);
		const hidden = median(cover, 3);
		const show = hidden.map((_, i) => {
			for (let j = Math.max(0, i - 2); j <= Math.min(hidden.length - 1, i + 2); j++) if (!hidden[j]) return true;
			return false;
		});
		let start = -1;
		for (let i = 0; i <= pos.length; i++) {
			const cut = i === pos.length || !show[i] || (start >= 0 && ks[i] !== ks[start]);
			if (cut && start >= 0) {
				const seg = pos.slice(start, Math.min(i + 1, pos.length));
				if (i < pos.length && !show[i]) seg.pop();
				if (seg.length > 1) out.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: seg.map(([a, b]) => [b, a]) }, properties: { color: lines[li].Color, k: ks[start] } });
				start = -1;
			}
			if (i < pos.length && show[i] && start < 0) start = i;
		}
	});
	return fc(out);
}

export function setLines(list) {
	data.lines = list.map((l) => ({ ...l, Shape: cleanShape(l.Shape) })).filter((l) => l.Shape.length > 1).sort((a, b) => (a.K ?? 0) - (b.K ?? 0));
	data.linesFc = bandFeatures(data.lines);
	push();
}

export function setRoute(route, stops = []) {
	data.route = route?.Parts ? { Parts: route.Parts.map((p) => ({ ...p, Shape: cleanShape(p.Shape) })).filter((p) => p.Shape.length > 1) } : route ? { ...route, Shape: cleanShape(route.Shape), At: realPoint(route.At) ? route.At : null } : route;
	data.routeStops = stops.filter(located);
	push();
}

export function setMe(p) {
	data.me = p;
	push();
}

export function setVehicles(list) {
	cancelAnimationFrame(anim);
	const prev = new Map(data.vehicles.map((v) => [v.Key, v]));
	const next = list.filter(located).map((v) => ({ ...v }));
	const now = Date.now();
	for (const v of next) {
		if (motionOn()) observe(v);
		const q = place(v.Key, now);
		if (q) Object.assign(v, q);
	}
	const reduce = reducedMotion();
	const start = performance.now();
	startMotion();
	if (!reduce && document.visibilityState === 'visible' && next.length <= 1500) {
		const keys = new Set(next.map((v) => v.Key));
		for (const v of next) if (!prev.has(v.Key)) fadeIn.set(v.Key, start);
		ghosts = ghosts.filter((g) => !keys.has(g.v.Key));
		for (const p of prev.values()) if (!keys.has(p.Key)) ghosts.push({ v: p, start });
	} else {
		fadeIn.clear();
		ghosts = [];
	}
	// Only buses on screen glide; the others are simply put where they are now.
	const view = map ? map.getBounds() : null;
	const moving = !reduce && view && next.length <= 400 && document.visibilityState === 'visible' ? next.filter((v) => {
		const p = prev.get(v.Key);
		return v.Kind === 'live' && !predicted(v.Key) && p && (p.Lat !== v.Lat || p.Lon !== v.Lon) && Math.abs(p.Lat - v.Lat) + Math.abs(p.Lon - v.Lon) < .02 && (onScreen(v, view) || onScreen(p, view));
	}) : [];
	if (!moving.length && !fadeIn.size && !ghosts.length) {
		data.vehicles = next;
		push();
		return;
	}
	const from = new Map(moving.map((v) => [v.Key, [prev.get(v.Key).Lat, prev.get(v.Key).Lon, v.Lat, v.Lon]]));
	for (const v of next) {
		const f = from.get(v.Key);
		if (f) [v.Lat, v.Lon] = [f[0], f[1]];
	}
	data.vehicles = next;
	push();
	let drawn = 0;
	const step = (now) => {
		const k = Math.min(1, (now - start) / GLIDE_MS);
		if (k < 1 && now - drawn < GLIDE_STEP) {
			anim = requestAnimationFrame(step);
			return;
		}
		drawn = now;
		const e = 1 - (1 - k) ** 3;
		for (const v of next) {
			const f = from.get(v.Key);
			if (!f) continue;
			v.Lat = f[0] + (f[2] - f[0]) * e;
			v.Lon = f[1] + (f[3] - f[1]) * e;
		}
		data.vehicles = next;
		if (map?.getSource('vehicles')) map.getSource('vehicles').setData(vehicleFeatures(next));
		dodge();
		for (const [key, s] of fadeIn) if (now - s >= FADE) fadeIn.delete(key);
		if ((from.size && k < 1) || fadeIn.size || ghosts.length) anim = requestAnimationFrame(step);
	};
	anim = requestAnimationFrame(step);
}

let selAnim = 0;

export function setSelected(v) {
	cancelAnimationFrame(selAnim);
	const prev = data.selected;
	if (!v || !located(v)) {
		data.selected = null;
		push();
		return;
	}
	const same = prev && prev.Key === v.Key;
	const updated = !same || prev.Ts !== v.Ts;
	if (motionOn()) observe(v);
	const q = place(v.Key);
	if (q) {
		data.selected = { ...v, ...q };
		push();
		if (updated) ping();
		startMotion();
		return;
	}
	const jump = !same || reducedMotion() || Math.abs(prev.Lat - v.Lat) + Math.abs(prev.Lon - v.Lon) > .02;
	if (jump) {
		data.selected = { ...v };
		push();
		if (updated) ping();
		return;
	}
	if (updated) ping();
	const [la0, lo0] = [prev.Lat, prev.Lon];
	const start = performance.now();
	const step = (now) => {
		const k = Math.min(1, (now - start) / 1200);
		const e = 1 - (1 - k) ** 3;
		data.selected = { ...v, Lat: la0 + (v.Lat - la0) * e, Lon: lo0 + (v.Lon - lo0) * e };
		syncMarker();
		if (k < 1) selAnim = requestAnimationFrame(step);
	};
	data.selected = { ...prev, ...v, Lat: la0, Lon: lo0 };
	push();
	selAnim = requestAnimationFrame(step);
}

export function clearLayers() {
	cancelAnimationFrame(anim);
	cancelAnimationFrame(selAnim);
	fadeIn.clear();
	ghosts = [];
	data.vehicles = [];
	data.stops = [];
	data.route = null;
	data.routeStops = [];
	data.selected = null;
	data.lines = [];
	data.alerts = [];
	push();
}

let popupRef = null;

export function popup(lat, lon, element) {
	closePopup();
	if (!map || !lib) return;
	popupRef = new lib.Popup({ closeButton: false, closeOnClick: true, offset: 12, className: 'mpop', maxWidth: '280px' }).setLngLat([lon, lat]).setDOMContent(element).addTo(map);
	hideTip(0);
	// Moves the map just enough that the list and the buttons do not cover the box.
	const box = popupRef.getElement().getBoundingClientRect();
	const view = map.getContainer().getBoundingClientRect();
	const pad = map.getPadding();
	const buttons = document.querySelector('.mapctl')?.getBoundingClientRect();
	const right = buttons && buttons.left > view.left + view.width / 2 && box.top < buttons.bottom ? buttons.left : view.right;
	const sheet = document.getElementById('sheet')?.getBoundingClientRect();
	const low = sheet && sheet.left <= box.left && sheet.right >= box.right ? Math.min(view.bottom, sheet.top) : view.bottom - pad.bottom;
	const dx = Math.max(0, box.right + 10 - right) - Math.max(0, view.left + 10 - box.left);
	const dy = Math.max(0, box.bottom + 10 - low) - Math.max(0, view.top + 10 - box.top);
	if (dx || dy) map.panBy([dx, dy], { duration: reducedMotion() ? 0 : 250 });
}

export function closePopup() {
	popupRef?.remove();
	popupRef = null;
}

const pins = {};

export function setPin(kind, p) {
	if (!lib || !map) return;
	if (!located(p)) {
		pins[kind]?.remove();
		delete pins[kind];
		return;
	}
	if (!pins[kind]) {
		const el = document.createElement('div');
		el.className = `pin-${kind}`;
		pins[kind] = new lib.Marker({ element: el }).setLngLat([p.Lon, p.Lat]).addTo(map);
	} else {
		pins[kind].setLngLat([p.Lon, p.Lat]);
	}
}

export function setCursor(c) {
	if (map) map.getCanvas().style.cursor = c;
}

export function whenMap() {
	return ready ?? Promise.resolve(null);
}

export function hasMap() {
	return !!map;
}

addEventListener('remote-glide', () => {
	applyRemoteLayers();
	sizeMarker();
	dodge();
});
onRemote(() => {
	applyRemoteLayers();
	if (!map?.getLayer('vehicles')) return;
	push();
});
