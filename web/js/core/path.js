const STEP = 25;
const FAR = 250;
// A longer straight piece is a hole in the operator's data, not a road. It stays empty on the map.
const HOLE = 1200;

// The part of a trip's road between two of its stops. A road can pass the same place twice (loops, the
// same street back), so all stops are laid on it in their order, not each on its nearest point.
export function legPath(trip, fromSeq, toSeq) {
	const stops = trip.Stops ?? [];
	const a = stops.findIndex((s) => s.Seq === fromSeq), b = stops.findIndex((s) => s.Seq === toSeq);
	if (a < 0 || b <= a) return { Path: null, Between: [] };
	const Between = stops.slice(a + 1, b);
	// Some operators put points without a position (0,0) in the middle of a road.
	const road = (trip.Shape ?? []).filter(([la, lo]) => Math.abs(la) > 1 && Math.abs(lo) > 1);
	if (!trip.ShapeExact || road.length < 2) return { Path: null, Between };
	const kx = 111320 * Math.cos(stops[a].Lat * Math.PI / 180), ky = 110540;
	const pts = [road[0]];
	const holes = new Set();
	for (let i = 1; i < road.length; i++) {
		const [p, q] = [road[i - 1], road[i]];
		const long = Math.hypot((q[0] - p[0]) * ky, (q[1] - p[1]) * kx);
		const n = Math.min(400, Math.max(1, Math.ceil(long / STEP)));
		for (let k = 1; k <= n; k++) if (long > HOLE) holes.add(pts.length + k - 1);
		for (let k = 1; k <= n; k++) pts.push([p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]);
	}
	const m = pts.length;
	const used = stops.filter((s) => Math.abs(s.Lat) > 1);
	const dist = (s, p) => Math.hypot((s.Lat - p[0]) * ky, (s.Lon - p[1]) * kx);
	let cost = new Float64Array(m);
	const back = [];
	used.forEach((s, i) => {
		const next = new Float64Array(m), from = new Int32Array(m);
		let best = Infinity, at = 0;
		for (let j = 0; j < m; j++) {
			if (i && cost[j] < best) {
				best = cost[j];
				at = j;
			}
			next[j] = Math.min(FAR * 4, dist(s, pts[j])) ** 2 + (i ? best : 0);
			from[j] = at;
		}
		cost = next;
		back.push(from);
	});
	let j = cost.indexOf(Math.min(...cost));
	const place = new Map();
	for (let i = used.length - 1; i >= 0; i--) {
		place.set(used[i], j);
		j = back[i][j];
	}
	const i0 = place.get(stops[a]), i1 = place.get(stops[b]);
	if (i0 === undefined || i1 === undefined || i1 <= i0 || dist(stops[a], pts[i0]) > FAR || dist(stops[b], pts[i1]) > FAR) return { Path: null, Between };
	const Path = [[pts[i0]]];
	for (let k = i0 + 1; k <= i1; k++) holes.has(k) ? Path.push([pts[k]]) : Path.at(-1).push(pts[k]);
	return { Path: Path.filter((x) => x.length > 1), Between };
}
