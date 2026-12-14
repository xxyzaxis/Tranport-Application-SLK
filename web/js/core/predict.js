import { api } from './api.js';

const M = 111320;
const HORIZON = 45000;
const SETTLE = 900;
const SETTLE_BACK = 3500;
const CFG = { window: 90, moving: 1.5, still: 2, atStop: 80, dwell: 20, dwellShare: 1, minHold: 16, light: 25, urban: 12, vmin: .5, wCruise: .2, wLast: 0, wTt: .4, wSegCruise: .5, damp: 0, status: 1, useGo: 0, useStill: 0, useAt: 1, holdStill: 40, holdAt: 20 };
const CELL = 60;
const LEARN = .3;
const TRUST = .9;
const MAX_SPEED = { bus: 22, trolleybus: 19, tram: 19, train: 45, metro: 25, ferry: 10, cable: 8 };
const trips = new Map();
const states = new Map();
const queue = [];
let running = 0;
let speeds = null;
let saveTimer = 0;

function speedMap() {
	if (speeds) return speeds;
	speeds = new Map();
	try {
		for (const [k, v, n] of JSON.parse(localStorage.getItem('sp.speeds') ?? '[]')) speeds.set(k, [v, n]);
	} catch {}
	return speeds;
}

function save() {
	if (saveTimer || typeof localStorage === 'undefined') return;
	saveTimer = setTimeout(() => {
		saveTimer = 0;
		const list = [...speeds].sort((a, b) => b[1][1] - a[1][1]).slice(0, 30000).map(([k, [v, n]]) => [k, Math.round(v * 10) / 10, Math.min(n, 99)]);
		try {
			localStorage.setItem('sp.speeds', JSON.stringify(list));
		} catch {}
	}, 30000);
}

function point(m, s) {
	let i = 0, lo = 0, hi = m.cum.length - 1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if (m.cum[mid] <= s) {
			i = mid;
			lo = mid + 1;
		} else hi = mid - 1;
	}
	i = Math.min(i, m.xy.length - 2);
	const [x0, y0] = m.xy[i], [x1, y1] = m.xy[i + 1];
	const seg = m.cum[i + 1] - m.cum[i];
	const f = seg ? Math.max(0, Math.min(1, (s - m.cum[i]) / seg)) : 0;
	return { x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f, heading: (Math.atan2(x1 - x0, y1 - y0) * 180 / Math.PI + 360) % 360 };
}

function cell(m, s) {
	const p = point(m, s);
	const lat = p.y / M, lon = p.x / m.kx;
	const k = Math.cos(Math.round(lat) * Math.PI / 180) * M;
	return `${Math.round(lat * M / CELL)}|${Math.round(lon * k / CELL)}|${Math.round(p.heading / 45) % 8}`;
}

function learn(m, a, b) {
	const dt = (b.t - a.t) / 1000;
	if (dt < 5 || dt > 60 || b.s < a.s - 5) return;
	const v = Math.max(0, b.s - a.s) / dt;
	if (v > (MAX_SPEED[m.mode] ?? 20) * 1.3) return;
	const map = speedMap();
	const seen = new Set();
	for (let s = a.s; s <= Math.max(a.s, b.s); s += 25) {
		const k = cell(m, s);
		if (seen.has(k)) continue;
		seen.add(k);
		const e = map.get(k);
		map.set(k, e ? [e[0] + (v - e[0]) * LEARN, e[1] + 1] : [v, 1]);
	}
	if (map.size > 40000) map.delete(map.keys().next().value);
	save();
}

function learned(m, s) {
	const e = speedMap().get(cell(m, s));
	return e && e[1] >= 2 ? e[0] : null;
}

function tripKey(provider, trip) {
	return `${provider}|${trip}`;
}

function snap(model, x, y, lo = 0, hi = Infinity) {
	const { xy, cum } = model;
	let best = null;
	for (let i = 0; i < xy.length - 1; i++) {
		if (cum[i + 1] < lo || cum[i] > hi) continue;
		const [x0, y0] = xy[i], [x1, y1] = xy[i + 1];
		const vx = x1 - x0, vy = y1 - y0;
		const len = vx * vx + vy * vy;
		const t = len ? Math.max(0, Math.min(1, ((x - x0) * vx + (y - y0) * vy) / len)) : 0;
		const px = x0 + vx * t, py = y0 + vy * t;
		const d = Math.hypot(x - px, y - py);
		if (!best || d < best.d) best = { s: cum[i] + Math.sqrt(len) * t, d, px, py };
	}
	return best;
}

function build(t) {
	const pts = t.Shape?.length > 1 ? t.Shape : (t.Stops ?? []).filter((s) => s.Lat || s.Lon).map((s) => [s.Lat, s.Lon]);
	if (pts.length < 2) return null;
	const kx = Math.cos(pts[0][0] * Math.PI / 180) * M;
	const xy = pts.map(([a, b]) => [b * kx, a * M]);
	const cum = [0];
	for (let i = 1; i < xy.length; i++) cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
	const model = { kx, xy, cum, len: cum[cum.length - 1], mode: t.Line?.Mode ?? 'bus', stops: [] };
	let from = 0;
	for (const st of t.Stops ?? []) {
		if (!st.Lat && !st.Lon) continue;
		const p = snap(model, st.Lon * kx, st.Lat * M, from, from + 8000);
		if (!p || p.d > 120) continue;
		from = p.s;
		model.stops.push({ s: p.s, seq: st.Seq, arr: st.Arr * 1000, dep: st.Dep * 1000 });
	}
	return model.stops.length >= 2 ? model : null;
}

function pump() {
	while (running < 2 && queue.length) {
		const [provider, trip] = queue.shift();
		const key = tripKey(provider, trip);
		running++;
		api(`/api/trips/${encodeURIComponent(provider)}/${encodeURIComponent(trip)}`, { params: { static: 1 }, ttl: 3600000, quiet: true })
			.then((t) => trips.set(key, { model: build(t), at: Date.now() }), () => trips.set(key, { model: null, at: Date.now(), failed: true }))
			.finally(() => {
				running--;
				pump();
			});
	}
}

function model(provider, trip) {
	const key = tripKey(provider, trip);
	const e = trips.get(key);
	if (e && !(e.failed && Date.now() - e.at > 300000)) return e.model ?? null;
	if (!e || e.failed) {
		trips.set(key, { model: null, at: Date.now(), loading: true });
		if (trips.size > 400) trips.delete(trips.keys().next().value);
		queue.push([provider, trip]);
		pump();
	}
	return null;
}

export function seedTrip(provider, trip, data) {
	if (!data) return;
	const key = tripKey(provider, trip);
	if (trips.get(key)?.model) return;
	trips.set(key, { model: build(data), at: Date.now() });
}

function nextStop(m, s) {
	return m.stops.findIndex((st) => st.s > s + 8);
}

function motionOf(hist, fix) {
	const recent = hist.filter((h) => fix.t - h.t <= CFG.window * 1000);
	let moving = 0, movingT = 0, last = null;
	for (let i = 1; i < recent.length; i++) {
		const ds = recent[i].s - recent[i - 1].s;
		const dt = (recent[i].t - recent[i - 1].t) / 1000;
		if (dt <= 0) continue;
		const v = Math.max(0, ds) / dt;
		if (i === recent.length - 1) last = { v, ds, dt };
		if (v >= CFG.moving) {
			moving += Math.max(0, ds);
			movingT += dt;
		}
	}
	let still = 0;
	for (let i = recent.length - 1; i > 0; i--) {
		if (recent[i].s - recent[i - 1].s >= CFG.still) break;
		still += (recent[i].t - recent[i - 1].t) / 1000;
	}
	return { cruise: movingT >= 5 ? moving / movingT : null, last, still };
}

function plan(st, m) {
	const fix = st.fix;
	const max = Math.min(MAX_SPEED[m.mode] ?? 20, m.mode === 'train' ? 45 : CFG.urban);
	const dwell = (m.mode === 'train' ? 40 : m.mode === 'tram' ? CFG.dwell + 4 : CFG.dwell) * 1000;
	const delay = (st.delay ?? 0) * 1000;
	const { cruise, last, still } = motionOf(st.hist, fix);
	const keys = [[fix.t, fix.s]];
	const end = fix.t + HORIZON;
	let j = nextStop(m, fix.s - CFG.atStop);
	if (j < 0) {
		keys.push([end, fix.s]);
		return keys;
	}
	const told = CFG.status && CFG.useAt && fix.atStop;
	const atStop = Math.abs(m.stops[j].s - fix.s) <= CFG.atStop || told;
	let t = fix.t, s = fix.s;
	let standing = !!(last && last.ds < CFG.still);
	let base = atStop ? dwell / 1000 : CFG.light;
	if (CFG.status && CFG.useGo && fix.moving === true) standing = false;
	if (CFG.status && CFG.useStill && fix.moving === false && !standing) {
		standing = true;
		base = atStop ? CFG.holdAt : CFG.holdStill;
	}
	if (told && !standing) {
		standing = true;
		base = CFG.holdAt;
	}
	if (standing) {
		const wait = Math.max(CFG.minHold, base - still);
		t += wait * 1000;
		keys.push([t, s]);
		if (atStop) {
			s = m.stops[j].s;
			j++;
		}
	} else if (atStop && fix.s < m.stops[j].s) {
		const go = t + (m.stops[j].s - s) / Math.max(2, cruise ?? 6) * 1000;
		keys.push([go, m.stops[j].s]);
		t = go + dwell * CFG.dwellShare;
		s = m.stops[j].s;
		keys.push([t, s]);
		j++;
	} else if (atStop) j++;
	if (j >= m.stops.length) {
		keys.push([end, s]);
		return keys;
	}
	const next = m.stops[j];
	const target = next.arr + delay;
	const left = (target - t) / 1000;
	const tt = left > 10 ? (next.s - s) / left : null;
	const w = [[cruise, CFG.wCruise], [last && last.v >= CFG.moving ? last.v : null, CFG.wLast], [tt, CFG.wTt]].filter(([x]) => x !== null);
	const sum = w.reduce((a, [, k]) => a + k, 0);
	let v = sum ? w.reduce((a, [x, k]) => a + x * k, 0) / sum : 7;
	v = Math.max(CFG.vmin, Math.min(max, v));
	const step = 15;
	while (t < end && s < m.len && j < m.stops.length) {
		const stop = m.stops[j];
		const to = Math.min(stop.s, s + step);
		const l = learned(m, s);
		const sp = l !== null ? Math.max(CFG.vmin, Math.min(max, l * TRUST + v * (1 - TRUST))) : v;
		t += (to - s) / sp * 1000;
		s = to;
		keys.push([t, s]);
		if (s >= stop.s - .01) {
			if (j === m.stops.length - 1) break;
			let leave = l === null ? t + dwell * CFG.dwellShare : t;
			if (m.mode === 'train') leave = Math.max(t + dwell, stop.dep + Math.max(0, delay));
			if (leave > t) {
				keys.push([leave, s]);
				t = leave;
			}
			const n = m.stops[j + 1];
			const seg = (n.s - stop.s) / Math.max(20, (n.arr - stop.dep) / 1000 - dwell / 1000 * CFG.dwellShare);
			v = Math.max(CFG.vmin, Math.min(max, cruise !== null ? cruise * CFG.wSegCruise + seg * (1 - CFG.wSegCruise) : seg));
			j++;
		}
	}
	return CFG.damp ? keys.map(([k, x]) => [fix.t + (k - fix.t) * (1 + CFG.damp * (k - fix.t) / 30000), x]) : keys;
}

function along(keys, t) {
	if (t <= keys[0][0]) return keys[0][1];
	for (let i = 1; i < keys.length; i++) {
		const [t1, s1] = keys[i];
		if (t <= t1) {
			const [t0, s0] = keys[i - 1];
			return t1 > t0 ? s0 + (s1 - s0) * (t - t0) / (t1 - t0) : s1;
		}
	}
	return keys[keys.length - 1][1];
}

function rawS(st, now) {
	return Math.min(along(st.keys, Math.min(now, st.fix.t + HORIZON)), st.model.len);
}

function shown(st, now) {
	if (!st.corr) return rawS(st, now);
	const k = Math.exp(-(now - st.corr.at) / (st.corr.e > 0 ? SETTLE_BACK : SETTLE));
	return rawS(st, now) + (k > .002 ? st.corr.e * k : 0);
}

export function observe(v) {
	if (v.Kind !== 'live' || !v.Provider || !v.Trip) {
		states.delete(v.Key);
		return;
	}
	const m = model(v.Provider, v.Trip);
	const t = v.Ts ? v.Ts * 1000 : Date.now();
	let st = states.get(v.Key);
	if (st && st.model !== m) st = null;
	if (st && st.fix && t <= st.fix.t) {
		st.seen = Date.now();
		return;
	}
	if (!m) {
		states.set(v.Key, { model: null, seen: Date.now() });
		return;
	}
	const x = v.Lon * m.kx, y = v.Lat * M;
	let p = null;
	if (st?.fix) p = snap(m, x, y, st.fix.s - 150, st.fix.s + 4000);
	if (!p || p.d > 70) {
		const j = Number.isFinite(v.StopSeq) ? m.stops.findIndex((s) => s.seq === v.StopSeq) : -1;
		if (j > 0) p = snap(m, x, y, m.stops[j - 1].s - 100, m.stops[j].s + 100);
		if (!p || p.d > 70) p = snap(m, x, y);
	}
	const now = Date.now();
	if (!p || p.d > 70) {
		states.set(v.Key, { model: m, seen: now, off: true });
		return;
	}
	const before = st?.keys && !st.off ? shown(st, now) : null;
	const prevFix = st?.fix && !st.off ? st.fix : null;
	if (prevFix) learn(m, prevFix, { t, s: p.s });
	const hist = [...(st?.hist ?? []), { t, s: p.s }].filter((h) => t - h.t <= 120000).slice(-8);
	const next = { model: m, seen: now, mode: v.Mode, delay: v.Delay, hist, fix: { t, s: p.s, ox: x - p.px, oy: y - p.py, atStop: v.AtStop === true, moving: typeof v.Moving === 'boolean' ? v.Moving : null } };
	next.keys = plan(next, m);
	if (before !== null) {
		const e = before - rawS(next, now);
		if (Math.abs(e) < 400) next.corr = { e, at: now };
	}
	states.set(v.Key, next);
	if (states.size > 2000) {
		for (const [k, s] of states) if (now - s.seen > 180000) states.delete(k);
	}
}

export function predicted(key) {
	const st = states.get(key);
	return !!(st?.keys && !st.off);
}

export function place(key, now = Date.now()) {
	const st = states.get(key);
	if (!st?.keys || st.off) return null;
	const m = st.model;
	const s = Math.max(0, Math.min(m.len, shown(st, now)));
	const p = point(m, s);
	const fade = Math.max(0, 1 - Math.abs(s - st.fix.s) / 40);
	const x = p.x + st.fix.ox * fade;
	const y = p.y + st.fix.oy * fade;
	const heading = p.heading;
	return { Lat: y / M, Lon: x / m.kx, Heading: heading };
}
