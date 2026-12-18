// Ways on foot along real streets and paths, worked out on this device from the street data the map is
// drawn with. Nothing about the person leaves the device, only map tiles are loaded.
import { fold, snapTo } from './stopspots.js';

const SOURCE = 'https://tiles.openfreemap.org/planet';
const ZOOM = 14;
const UNIT = 4096;
const CELL = 128;
const WORLD = 2 ** ZOOM * UNIT;
const MOST_TILES = 36;
const FAR = 400;
// A shorter net of paths that touches nothing else is a fragment, not a way out.
const ISLAND = 2000;
// How much longer a meter feels: quiet streets and paths before busy roads. Service roads often lead
// through yards with gates, which the street data does not know, so they are only for the first and last
// meters or when there is nothing else.
const COST = { path: 1, pedestrian: 1, track: 1.5, minor: 1.05, service: 3.5, tertiary: 1.15, secondary: 1.4, primary: 3, busway: 2 };
// What nobody can cross between a door and the street, unless a street or path does.
const WALLS = { rail: 'rail', motorway: 'road', motorway_link: 'road', trunk: 'road' };

let template = null;
const tiles = new Map();
const graphs = new Map();
const routes = new Map();

function reader(buf) {
	let i = 0;
	const varint = () => {
		let r = 0, m = 1, b;
		do {
			b = buf[i++];
			r += (b & 127) * m;
			m *= 128;
		} while (b > 127);
		return r;
	};
	return {
		get More() { return i < buf.length; },
		varint,
		field: () => {
			const k = varint();
			return [Math.floor(k / 8), k & 7];
		},
		bytes: () => {
			const n = varint();
			i += n;
			return buf.subarray(i - n, i);
		},
		skip: (type) => { i += type === 1 ? 8 : type === 5 ? 4 : 0; if (type === 0) varint(); else if (type === 2) { const n = varint(); i += n; } },
	};
}

const text = new TextDecoder();

function packed(buf) {
	const r = reader(buf), out = [];
	while (r.More) out.push(r.varint());
	return out;
}

// Streets, barriers and bus stop signs of one vector tile, in units of the whole world at this zoom.
function parse(buf, tx, ty) {
	const out = [], walls = [], signs = [];
	const t = reader(buf);
	while (t.More) {
		const [f, ty0] = t.field();
		if (f !== 3 || ty0 !== 2) {
			t.skip(ty0);
			continue;
		}
		const layer = t.bytes();
		const l = reader(layer);
		const keys = [], values = [], features = [];
		let name = '', extent = UNIT;
		while (l.More) {
			const [k, w] = l.field();
			if (k === 1) name = text.decode(l.bytes());
			else if (k === 2) features.push(l.bytes());
			else if (k === 3) keys.push(text.decode(l.bytes()));
			else if (k === 4) {
				const v = reader(l.bytes());
				let val = null;
				while (v.More) {
					const [vf, vw] = v.field();
					if (vf === 1) val = text.decode(v.bytes());
					else if (vw === 0) {
						const n = v.varint();
						val = vf === 6 ? (n % 2 ? -(n + 1) / 2 : n / 2) : n;
					}
					else v.skip(vw);
				}
				values.push(val);
			} else if (k === 5) extent = l.varint();
			else l.skip(w);
		}
		if (!['transportation', 'poi', 'water', 'waterway'].includes(name)) continue;
		const scale = UNIT / extent;
		for (const fb of features) {
			const r = reader(fb);
			let tags = [], geo = [], type = 0;
			while (r.More) {
				const [k, w] = r.field();
				if (k === 2) tags = packed(r.bytes());
				else if (k === 3) type = r.varint();
				else if (k === 4) geo = packed(r.bytes());
				else r.skip(w);
			}
			const p = {};
			for (let i = 0; i < tags.length; i += 2) p[keys[tags[i]]] = values[tags[i + 1]];
			if (name === 'poi' && (type !== 1 || !(p.class === 'bus' || p.subclass === 'bus_stop'))) continue;
			const tunnel = p.brunnel === 'tunnel', bridge = p.brunnel === 'bridge';
			const wall = name === 'water' ? type === 3 && !tunnel && !bridge && 'water' : name === 'waterway' ? ['river', 'canal'].includes(p.class) && !tunnel && 'water' : name === 'transportation' && !tunnel && !bridge && WALLS[p.class];
			const open = name === 'transportation' && type === 2 && COST[p.class] && p.access !== 'no' && !['no', 'private', 'customers', 'use_sidepath'].includes(p.foot) && p.subclass !== 'bridleway' && p.brunnel !== 'ford' && !p.expressway;
			if (name !== 'poi' && !wall && !open) continue;
			const cost = p.subclass === 'steps' ? 1.25 : (p.service === 'alley' ? 1.2 : COST[p.class] ?? 1) * (p.mtb_scale ? 1.6 : 1);
			let x = 0, y = 0, line = null;
			for (let i = 0; i < geo.length;) {
				const cmd = geo[i] & 7, n = geo[i] >> 3;
				i++;
				if (cmd === 7) {
					if (line?.Pts.length) line.Pts.push(line.Pts[0]);
					continue;
				}
				for (let k = 0; k < n; k++) {
					x += (geo[i] >>> 1) ^ -(geo[i] & 1);
					y += (geo[i + 1] >>> 1) ^ -(geo[i + 1] & 1);
					i += 2;
					if (cmd === 1) {
						line = { Cost: cost, Level: bridge || tunnel ? null : p.layer ?? 0, Wall: wall || '', Pts: [] };
						if (name === 'poi') signs.push({ Name: fold(p.name ?? p['name:latin'] ?? p.name_int), Line: line });
						if (open) out.push(line);
						if (wall) walls.push(line);
					}
					line.Pts.push([tx * UNIT + Math.round(x * scale), ty * UNIT + Math.round(y * scale)]);
				}
			}
		}
	}
	return {
		Lines: out.filter((l) => l.Pts.length > 1),
		Walls: walls.filter((l) => l.Pts.length > 1),
		Signs: signs.map((s) => ({ Name: s.Name, Lat: toLat(s.Line.Pts[0][1]), Lon: toLon(s.Line.Pts[0][0]), Key: s.Line.Pts[0].join() })),
	};
}

function tile(x, y) {
	const key = `${x}/${y}`;
	if (!tiles.has(key)) {
		const job = (async () => {
			template ??= fetch(SOURCE).then((r) => r.json()).then((j) => j.tiles[0]);
			const url = (await template).replace('{z}', ZOOM).replace('{x}', x).replace('{y}', y);
			const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
			if (!r.ok) throw new Error('tile');
			return parse(new Uint8Array(await r.arrayBuffer()), x, y);
		})();
		job.catch(() => {
			tiles.delete(key);
			template = null;
		});
		if (tiles.size > 10) tiles.delete(tiles.keys().next().value);
		tiles.set(key, job);
	}
	return tiles.get(key);
}

const toX = (lon) => (lon + 180) / 360 * WORLD;
const toY = (lat) => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * WORLD;
const toLon = (x) => x / WORLD * 360 - 180;
const toLat = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / WORLD))) * 180 / Math.PI;

function nearest(p, a, b) {
	const dx = b[0] - a[0], dy = b[1] - a[1];
	const l = dx * dx + dy * dy;
	const k = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
	const q = [a[0] + dx * k, a[1] + dy * k];
	return { K: k, At: q, D: Math.hypot(p[0] - q[0], p[1] - q[1]) };
}

// Streets joined into one net. The tiles drop points in the middle of straight streets and cut lines at
// their edges, so a line that ends on another one, or crosses it on the same level, is joined to it here.
function build(parts, unit) {
	const lines = parts.flatMap((t) => t.Lines);
	const segs = [];
	for (const l of lines) for (let i = 1; i < l.Pts.length; i++) {
		const a = l.Pts[i - 1], b = l.Pts[i];
		if (a[0] !== b[0] || a[1] !== b[1]) segs.push({ A: a, B: b, Cost: l.Cost, Level: l.Level, Cuts: [] });
	}
	const grid = new Map();
	const cells = (a, b, pad, fn) => {
		for (let x = Math.floor((Math.min(a[0], b[0]) - pad) / CELL); x <= Math.floor((Math.max(a[0], b[0]) + pad) / CELL); x++)
			for (let y = Math.floor((Math.min(a[1], b[1]) - pad) / CELL); y <= Math.floor((Math.max(a[1], b[1]) + pad) / CELL); y++) fn(x * 67108864 + y);
	};
	segs.forEach((s, i) => cells(s.A, s.B, 0, (k) => {
		if (!grid.has(k)) grid.set(k, []);
		grid.get(k).push(i);
	}));
	const ends = new Set(lines.flatMap((l) => [l.Pts[0], l.Pts.at(-1)]));
	for (const p of ends) cells(p, p, 3, (k) => {
		for (const i of grid.get(k) ?? []) {
			const s = segs[i];
			const n = nearest(p, s.A, s.B);
			if (n.D <= 3 && p !== s.A && p !== s.B) s.Cuts.push([n.K, p]);
		}
	});
	for (const list of grid.values()) for (let u = 0; u < list.length; u++) for (let v = u + 1; v < list.length; v++) {
		const s = segs[list[u]], t = segs[list[v]];
		if (s.Level === null || t.Level === null || s.Level !== t.Level) continue;
		const ax = s.B[0] - s.A[0], ay = s.B[1] - s.A[1], bx = t.B[0] - t.A[0], by = t.B[1] - t.A[1];
		const d = ax * by - ay * bx;
		if (!d) continue;
		const k = ((t.A[0] - s.A[0]) * by - (t.A[1] - s.A[1]) * bx) / d, m = ((t.A[0] - s.A[0]) * ay - (t.A[1] - s.A[1]) * ax) / d;
		if (k < 0 || k > 1 || m < 0 || m > 1) continue;
		const p = [Math.round(s.A[0] + ax * k), Math.round(s.A[1] + ay * k)];
		s.Cuts.push([k, p]);
		t.Cuts.push([m, p]);
	}
	const ids = new Map(), pts = [], next = [];
	const node = (p) => {
		const k = p[0] * 134217728 + p[1];
		if (!ids.has(k)) {
			ids.set(k, pts.length);
			pts.push(p);
			next.push([]);
		}
		return ids.get(k);
	};
	const link = (a, b, cost) => {
		if (a === b) return;
		const d = Math.hypot(pts[a][0] - pts[b][0], pts[a][1] - pts[b][1]);
		next[a].push([b, d * cost, d]);
		next[b].push([a, d * cost, d]);
	};
	for (const s of segs) {
		let at = node(s.A);
		s.Id = at;
		for (const [, p] of s.Cuts.sort((a, b) => a[0] - b[0])) {
			const n = node(p);
			link(at, n, s.Cost);
			at = n;
		}
		link(at, node(s.B), s.Cost);
	}
	// Which streets hang together, and how long each such net is.
	const net = new Int32Array(pts.length).fill(-1), size = [];
	for (let i = 0; i < pts.length; i++) {
		if (net[i] >= 0) continue;
		const todo = [i];
		let sum = 0;
		net[i] = size.length;
		while (todo.length) {
			const k = todo.pop();
			for (const [j, , l] of next[k]) {
				sum += l;
				if (net[j] < 0) {
					net[j] = size.length;
					todo.push(j);
				}
			}
		}
		size.push(sum / 2 * unit);
	}
	const most = Math.max(0, ...size);
	for (const s of segs) s.Open = size[net[s.Id]] >= Math.min(ISLAND, most);
	const walls = new Map();
	for (const w of parts.flatMap((t) => t.Walls)) for (let i = 1; i < w.Pts.length; i++) cells(w.Pts[i - 1], w.Pts[i], 0, (k) => {
		if (!walls.has(k)) walls.set(k, []);
		walls.get(k).push([w.Pts[i - 1], w.Pts[i], w.Wall]);
	});
	const signs = [...new Map(parts.flatMap((t) => t.Signs).map((s) => [s.Key, s])).values()];
	return { Segs: segs, Grid: grid, Cells: cells, Pts: pts, Next: next, Node: node, Walls: walls, Signs: signs };
}

function heap() {
	const list = [];
	return {
		get Size() { return list.length; },
		put(c, i) {
			let k = list.length;
			list.push([c, i]);
			while (k) {
				const u = (k - 1) >> 1;
				if (list[u][0] <= list[k][0]) break;
				[list[u], list[k]] = [list[k], list[u]];
				k = u;
			}
		},
		take() {
			const top = list[0], end = list.pop();
			if (list.length) {
				list[0] = end;
				for (let k = 0;;) {
					let m = 2 * k + 1;
					if (m >= list.length) break;
					if (m + 1 < list.length && list[m + 1][0] < list[m][0]) m++;
					if (list[k][0] <= list[m][0]) break;
					[list[m], list[k]] = [list[k], list[m]];
					k = m;
				}
			}
			return top;
		},
	};
}

function crosses(a, b, c, d) {
	const ax = b[0] - a[0], ay = b[1] - a[1], bx = d[0] - c[0], by = d[1] - c[1];
	const n = ax * by - ay * bx;
	if (!n) return false;
	const k = ((c[0] - a[0]) * by - (c[1] - a[1]) * bx) / n, m = ((c[0] - a[0]) * ay - (c[1] - a[1]) * ax) / n;
	return k > 0.001 && k < 0.999 && m >= 0 && m <= 1;
}

function blocked(g, a, b, railToo) {
	let hit = false;
	g.Cells(a, b, 0, (k) => {
		if (!hit) hit = (g.Walls.get(k) ?? []).some(([c, d, kind]) => (railToo || kind !== 'rail') && crosses(a, b, c, d));
	});
	return hit;
}

// The nearest few streets around a place, so a fenced yard next to the door cannot be a dead end.
function doors(g, p, unit) {
	const seen = new Set(), out = [];
	for (const pad of [60 / unit, FAR / unit]) {
		g.Cells(p, p, pad, (k) => {
			for (const i of g.Grid.get(k) ?? []) {
				if (seen.has(i)) continue;
				seen.add(i);
				if (!g.Segs[i].Open) continue;
				const n = nearest(p, g.Segs[i].A, g.Segs[i].B);
				if (n.D * unit <= FAR) out.push({ ...n, Seg: g.Segs[i] });
			}
		});
		const near = out.sort((a, b) => a.D - b.D);
		// Never straight over water or a motorway. Over rails only where nothing else is near: a train stops there.
		let free = [];
		for (const rail of [true, false]) {
			for (const d of near) {
				if (free.length >= 8) break;
				if (free.length && d.D > free[0].D * 1.5 + 25 / unit) break;
				if (!blocked(g, p, d.At, rail)) free.push(d);
			}
			if (free.length) return free;
		}
		// A finger on the map easily lands on the water next to a path.
		if (near[0]?.D * unit <= 40) return [near[0]];
	}
	return [];
}

// A door lies inside a street: both ways along it, up to the next joint. Gives [joint, cost, length].
function steps(g, d) {
	const joints = [[0, d.Seg.A], ...d.Seg.Cuts, [1, d.Seg.B]];
	const after = joints.findIndex((x) => x[0] >= d.K);
	return [joints[Math.max(0, after - 1)], joints[after < 0 ? joints.length - 1 : after]].map(([, p]) => {
		const along = Math.hypot(p[0] - d.At[0], p[1] - d.At[1]);
		return [g.Node(p), d.D * 2.5 + along * d.Seg.Cost, d.D + along];
	});
}

// The length of the way on foot from one place to many, in meters. Infinity: no way within max.
function spread(g, from, targets, unit, max) {
	const n = g.Pts.length;
	const cost = new Float64Array(n).fill(Infinity), len = new Float64Array(n);
	const open = heap();
	const A = doors(g, from, unit);
	for (const d of A) for (const [i, c, l] of steps(g, d)) if (c < cost[i]) {
		cost[i] = c;
		len[i] = l;
		open.put(c, i);
	}
	const limit = max / unit * 3.5;
	while (open.Size) {
		const [c, i] = open.take();
		if (c > limit) break;
		if (c > cost[i]) continue;
		for (const [j, w, l] of g.Next[i]) if (c + w < cost[j]) {
			cost[j] = c + w;
			len[j] = len[i] + l;
			open.put(c + w, j);
		}
	}
	return targets.map((t) => {
		let best = Infinity, meters = Infinity;
		for (const d of doors(g, t, unit)) {
			for (const [i, c, l] of steps(g, d)) if (cost[i] + c < best) {
				best = cost[i] + c;
				meters = len[i] + l;
			}
			for (const a of A) if (a.Seg === d.Seg) {
				const along = Math.hypot(a.At[0] - d.At[0], a.At[1] - d.At[1]);
				const c = (a.D + d.D) * 2.5 + along * a.Seg.Cost;
				if (c < best) {
					best = c;
					meters = a.D + d.D + along;
				}
			}
		}
		return meters * unit <= max ? meters * unit : Infinity;
	});
}

function search(g, from, to, unit) {
	const n = g.Pts.length;
	const A = doors(g, from, unit), B = doors(g, to, unit);
	if (!A.length || !B.length) return null;
	const dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1);
	const via = new Map(), goal = new Map();
	const open = heap();
	const ahead = (i) => Math.hypot(g.Pts[i][0] - to[0], g.Pts[i][1] - to[1]);
	for (const d of A) for (const [i, c] of steps(g, d)) if (c < dist[i]) {
		dist[i] = c;
		via.set(i, d);
		open.put(c + ahead(i), i);
	}
	for (const d of B) for (const [i, c] of steps(g, d)) if (c < (goal.get(i)?.C ?? Infinity)) goal.set(i, { C: c, D: d });
	let best = Infinity, end = -1;
	while (open.Size) {
		const [c, i] = open.take();
		if (c >= best) break;
		if (c > dist[i] + ahead(i) + 1e-6) continue;
		const out = goal.get(i);
		if (out && dist[i] + out.C < best) {
			best = dist[i] + out.C;
			end = i;
		}
		for (const [j, w] of g.Next[i]) if (dist[i] + w < dist[j]) {
			dist[j] = dist[i] + w;
			prev[j] = i;
			open.put(dist[j] + ahead(j), j);
		}
	}
	// Both ends on the same stretch of one street need no joint at all.
	for (const a of A) for (const b of B) {
		if (a.Seg !== b.Seg) continue;
		const c = (a.D + b.D) * 2.5 + Math.hypot(a.At[0] - b.At[0], a.At[1] - b.At[1]) * a.Seg.Cost;
		if (c < best) {
			best = c;
			end = -2;
			goal.set(-2, { A: a, B: b });
		}
	}
	if (end === -1) return null;
	if (end === -2) return [goal.get(-2).A.At, goal.get(-2).B.At];
	const path = [goal.get(end).D.At];
	let i = end;
	for (; i >= 0; i = prev[i]) {
		path.push(g.Pts[i]);
		if (prev[i] < 0) break;
	}
	path.push(via.get(i).At);
	return path.reverse();
}

const meterOf = (lat) => 40075016.7 * Math.cos(lat * Math.PI / 180) / WORLD;

// The net of streets that covers these places, or null when they are too far apart.
async function around(points, unit, margin = 250) {
	const pad = margin / unit;
	const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
	const x0 = Math.floor((Math.min(...xs) - pad) / UNIT), x1 = Math.floor((Math.max(...xs) + pad) / UNIT);
	const y0 = Math.floor((Math.min(...ys) - pad) / UNIT), y1 = Math.floor((Math.max(...ys) + pad) / UNIT);
	if ((x1 - x0 + 1) * (y1 - y0 + 1) > MOST_TILES) return null;
	const area = `${x0}/${y0}/${x1}/${y1}`;
	if (!graphs.has(area)) {
		const wanted = [];
		for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) wanted.push(tile(x, y));
		const made = Promise.all(wanted).then((list) => build(list, unit));
		made.catch(() => graphs.delete(area));
		if (graphs.size > 2) graphs.delete(graphs.keys().next().value);
		graphs.set(area, made);
	}
	return graphs.get(area);
}

// The real places of stops, from the signs on the map. Gives a Map of id to [lat, lon].
export async function stopPlaces(stops) {
	const out = new Map(stops.map((s) => [s.Id, [s.Lat, s.Lon]]));
	const buses = stops.filter((s) => Math.abs(s.Lat) > 1 && !s.Rail);
	if (!buses.length) return out;
	try {
		const g = await around(buses.map((s) => [toX(s.Lon), toY(s.Lat)]), meterOf(buses[0].Lat));
		for (const s of g ? snapTo(buses, g.Signs) : []) out.set(s.Id, [s.Lat, s.Lon]);
	} catch {}
	return out;
}

// How far a place is from the nearest street, for checks. Infinity: none in reach.
export async function toStreet(p) {
	const unit = meterOf(p[0]);
	const a = [toX(p[1]), toY(p[0])];
	const g = await around([a], unit);
	return g ? (doors(g, a, unit)[0]?.D ?? Infinity) * unit : null;
}

// Meters on foot from one place to each of many, all [lat, lon]. Null when the streets are not known.
export async function walkMeters(from, targets, max) {
	if (!targets.length) return [];
	try {
		const unit = meterOf(from[0]);
		const a = [toX(from[1]), toY(from[0])], list = targets.map((p) => [toX(p[1]), toY(p[0])]);
		const g = await around([a, ...list], unit);
		return g ? spread(g, a, list, unit, max) : null;
	} catch {
		return null;
	}
}

// From and To are [lat, lon]. Gives { Path, Distance } in meters, { None: true } when there is no way on
// foot, or null when the streets are not known (no network).
export function walkRoute(from, to) {
	const key = [...from, ...to].map((x) => x.toFixed(5)).join();
	if (!routes.has(key)) {
		const job = (async () => {
			const a = [toX(from[1]), toY(from[0])], b = [toX(to[1]), toY(to[0])];
			const unit = meterOf(from[0]);
			let g = await around([a, b], unit);
			if (!g) return null;
			let found = search(g, a, b, unit);
			const long = (way) => [a, ...way, b].reduce((n, p, i, l) => (i ? n + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0);
			if (!found || long(found) > 1.5 * Math.hypot(a[0] - b[0], a[1] - b[1]) + 100 / unit) {
				// The only bridge, or a much better way, may lie further away.
				const wide = await around([a, b], unit, 1200).catch(() => null);
				const other = wide && search(wide, a, b, unit);
				if (wide) g = wide;
				if (other && (!found || long(other) < long(found))) found = other;
			}
			if (!found) return g.Segs.length ? { None: true } : null;
			const all = [a, ...found, b];
			const Distance = all.slice(1).reduce((n, p, i) => n + Math.hypot(p[0] - all[i][0], p[1] - all[i][1]), 0) * unit;
			return { Path: all.map(([x, y]) => [toLat(y), toLon(x)]), Distance };
		})();
		job.catch(() => routes.delete(key));
		if (routes.size > 40) routes.delete(routes.keys().next().value);
		routes.set(key, job);
	}
	return routes.get(key).catch(() => null);
}

// Street tiles and nets are large. They are let go a few minutes after the planner closes and loaded again
// when it is next used.
let letGo = 0;
export function releaseStreets(later = 180000) {
	clearTimeout(letGo);
	letGo = setTimeout(() => {
		tiles.clear();
		graphs.clear();
		routes.clear();
	}, later);
}

export function keepStreets() {
	clearTimeout(letGo);
}
