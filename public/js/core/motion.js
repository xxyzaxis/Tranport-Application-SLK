const hist = new Map();
const R = 6371000;
const rad = (d) => d * Math.PI / 180;

export function meters(a, b) {
	const dLat = rad(b.Lat - a.Lat);
	const dLon = rad(b.Lon - a.Lon);
	const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.Lat)) * Math.cos(rad(b.Lat)) * Math.sin(dLon / 2) ** 2;
	return 2 * R * Math.asin(Math.sqrt(x));
}

export function bearing(a, b) {
	const y = Math.sin(rad(b.Lon - a.Lon)) * Math.cos(rad(b.Lat));
	const x = Math.cos(rad(a.Lat)) * Math.sin(rad(b.Lat)) - Math.sin(rad(a.Lat)) * Math.cos(rad(b.Lat)) * Math.cos(rad(b.Lon - a.Lon));
	return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

export function compass(deg) {
	return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
}

export function track(key, lat, lon, ts, extra = {}) {
	const at = ts ? ts * 1000 : Date.now();
	let h = hist.get(key);
	if (!h) {
		if (hist.size > 3000) hist.delete(hist.keys().next().value);
		hist.set(key, (h = []));
	}
	const last = h[h.length - 1];
	if (!last || at > last.At) h.push({ Lat: lat, Lon: lon, At: at, Delay: extra.Delay ?? null });
	while (h.length > 60 || (h.length > 1 && at - h[0].At > 900000)) h.shift();
}

export function motion(key) {
	const h = hist.get(key);
	if (!h?.length) return null;
	const end = h[h.length - 1];
	const recent = h.filter((p) => end.At - p.At <= 90000);
	let speed = null;
	if (recent.length >= 2) {
		const a = recent[0];
		const dt = (end.At - a.At) / 1000;
		if (dt >= 8) {
			let d = 0;
			for (let i = 1; i < recent.length; i++) d += meters(recent[i - 1], recent[i]);
			speed = d / dt * 3.6;
		}
	}
	let heading = null;
	for (let i = h.length - 2; i >= 0; i--) {
		if (meters(h[i], end) > 12) {
			heading = bearing(h[i], end);
			break;
		}
	}
	let distance = 0;
	let max = 0;
	let moving = 0;
	for (let i = 1; i < h.length; i++) {
		const d = meters(h[i - 1], h[i]);
		const dt = (h[i].At - h[i - 1].At) / 1000;
		distance += d;
		if (dt > 0) {
			const v = d / dt * 3.6;
			if (v < 130) max = Math.max(max, v);
			if (v > 3) moving += dt;
		}
	}
	const span = (end.At - h[0].At) / 1000;
	const delays = h.filter((p) => p.Delay !== null);
	const trend = delays.length >= 2 && end.At - delays[0].At >= 60000 ? delays[delays.length - 1].Delay - delays[0].Delay : null;
	const gaps = h.slice(1).map((p, i) => (p.At - h[i].At) / 1000).filter((x) => x > 0);
	return {
		Speed: speed,
		Heading: heading,
		Distance: distance,
		Max: max || null,
		Avg: span >= 20 ? distance / span * 3.6 : null,
		MovingShare: span >= 20 ? moving / span : null,
		Span: span,
		Samples: h.length,
		Interval: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null,
		DelayTrend: trend,
		Lat: end.Lat,
		Lon: end.Lon,
	};
}
