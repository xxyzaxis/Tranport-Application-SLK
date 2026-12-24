import { api } from './api.js';
import { city, getCatalog, provider } from './catalog.js';
import { SURE, fits, fold, landmark, latin, queries } from './names.js';

const far = (p, at) => (at ? Math.hypot((p.Lat - at.Lat) * 111, (p.Lon - at.Lon) * 73) : 0);

// Finds stops for what a person typed. When it names no stop, landmarks in any language ("train station",
// "Krankenhaus", "центр"), typing mistakes, other alphabets and other names of towns are tried as well.
// center: a town center with no stop of that name may be given as a point.
export async function findPlaces(q, { signal, providers, pos = null, center = false }) {
	const said = latin(q);
	// "Flughafen Bratislava" typed in Žilina: that town and its own transport count.
	const home = city();
	const other = (getCatalog()?.Cities ?? []).find((c) => c.Id !== home?.Id && said.includes(latin(c.Name)) && landmark(q, c.Name));
	const town = other ?? home;
	if (other) {
		pos = null;
		providers = [...new Set([...providers, ...other.Suggested])].filter((id) => provider(id)?.Capabilities.Schedule);
	}
	const ask = (text) => api('/api/stops/search', { signal, ttl: 60000, params: { q: text, providers, lat: pos?.Lat?.toFixed(3), lon: pos?.Lon?.toFixed(3) } });
	const at = pos ?? town, own = town?.Name;
	const names = landmark(q, own ?? '') ?? [];
	const [plain, ...marks] = await Promise.all([ask(said === fold(q) ? q : said), ...names.map((n) => ask(n))]);
	const out = new Map();
	const exact = plain.Places.filter((p) => fold(p.Name) === fold(q).trim());
	const add = (list) => list.forEach((p) => out.has(p.Stops.join()) || out.set(p.Stops.join(), p));
	const found = marks.flatMap((r, i) => r.Places.filter((p) => (names[i] === own ? p.Modes?.includes('train') && p.Name === own : fits(names[i], p.Name) >= SURE) && far(p, at) < (names.includes('Letisko') ? 16 : 7)).sort((a, b) => far(a, at) - far(b, at)).slice(0, 2));
	// The one in this town, not the one in the next village.
	const here = found.filter((p) => far(p, at) < 4);
	add(exact);
	add((here.length ? here : found).sort((a, b) => (b.Name === own) - (a.Name === own)));
	if (center && !out.size && names.includes('Centrum') && town) add([{ Name: `${own}, centrum`, Stops: [`${town.Lat},${town.Lon}`], Lat: town.Lat, Lon: town.Lon }]);
	// The airport people fly from, also when they ask for it in another town.
	const flight = names.includes('Letisko') && !providers.includes('dpb') && provider('dpb')?.Capabilities.Schedule;
	if (flight) add((await api('/api/stops/search', { signal, ttl: 600000, params: { q: 'Letisko / Airport', providers: ['dpb'] } }).catch(() => ({ Places: [] }))).Places.slice(0, 1).map((p) => ({ ...p, Name: `Bratislava, ${p.Name}` })));
	add(plain.Places);
	if (!out.size) for (const tier of queries(q)) {
		const got = (await Promise.all(tier.map(ask))).flatMap((r) => r.Places).map((p) => ({ p, Fit: Math.round(fits(q, p.Name) * 12) })).filter((x) => x.Fit >= SURE * 12);
		if (!got.length) continue;
		add(got.sort((a, b) => b.Fit - a.Fit || far(a.p, at) - far(b.p, at)).map((x) => x.p));
		break;
	}
	// Named like something every town has, but this town has no stop for it: the rest are elsewhere.
	return { ...plain, Places: [...out.values()], NotHere: names.length > 0 && !found.length };
}
