export const fold = (x) => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(',')[0].replace(/\s+/g, ' ').trim();

function meters(a, b) {
	const x = (b.Lon - a.Lon) * Math.cos((a.Lat * Math.PI) / 180) * 111320;
	const y = (b.Lat - a.Lat) * 110540;
	return Math.hypot(x, y);
}

// Operators place some stops tens of meters off. Signs on the map of the same name nearby are better,
// and each sign belongs to one stop only.
export function snapTo(list, osmStops) {
	if (!osmStops.length) return list.map((s) => ({ ...s, Osm: false }));
	const pairs = [];
	list.forEach((s, i) => {
		const name = fold(s.Name);
		osmStops.forEach((o, j) => {
			const d = meters(s, o);
			const same = name && o.Name && (o.Name.includes(name) || name.includes(o.Name));
			if (d < (same ? 90 : 25)) pairs.push({ i, j, score: d - (same ? 60 : 0) });
		});
	});
	pairs.sort((a, b) => a.score - b.score);
	const usedS = new Set();
	const usedO = new Set();
	const out = list.map((s) => ({ ...s, Osm: false }));
	for (const p of pairs) {
		if (usedS.has(p.i) || usedO.has(p.j)) continue;
		usedS.add(p.i);
		usedO.add(p.j);
		out[p.i] = { ...list[p.i], Lat: osmStops[p.j].Lat, Lon: osmStops[p.j].Lon, Osm: true };
	}
	return out;
}
