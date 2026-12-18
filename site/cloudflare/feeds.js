const HOSTS = {
	jbb: 'https://jbb.ghsq.de',
	mybus: 'https://www.mybus.dpmz.sk',
	zilina: 'https://opendata.zilina.sk',
};

// Allowed upstream paths, how long answers are shared, and the only query parameters each accepts
// (anything else is dropped, so the proxy cannot be used to send arbitrary requests upstream).
const RULES = [
	[/^\/up\/jbb\/gtfs\/zsr\/(VehiclePositions|TripUpdates|Alerts)$/, 10, {}],
	[/^\/up\/mybus\/Home\/CNR_GetVehicles$/, 8, { r: /^[\w-]{0,8}$/, d: /^[\w-]{0,8}$/, nb: /^[\w-]{0,8}$/, krs: /^[\w-]{0,8}$/ }],
	[/^\/up\/mybus\/Home\/GetNextDepartues$/, 5, { busStopId: /^\d{1,6}$/ }],
	[/^\/up\/mybus\/Home\/CNR_GetVehicleTimeTable$/, 5, { n: /^\d{1,6}$/ }],
	[/^\/up\/mybus\/Home\/GetRouteList$/, 3600, { ttId: /^\d{1,6}$/ }],
	[/^\/up\/mybus\/Home\/GetDispatcherMessages$/, 120, {}],
	[/^\/up\/zilina\/api\/datasets\/v1\/public-transport\/stops\/list$/, 5, { stopId: /^\d{1,6}$/, extras: /^\{"departures":true\}$/ }],
	[/^\/up\/mybus\/AllVehicles$/, 8, {}],
	[/^\/up\/traffic$/, 300, {}],
];

export const ALL = '/up/mybus/AllVehicles';
export const TRAFFIC = '/up/traffic';

// Everything the site serves under /up/: answers from elsewhere as they are, and the two it puts together itself.
export async function fetchKey(key, accept = '*/*', wait = 15000) {
	if (key === ALL) {
		const all = await allBuses();
		return all ? { Ok: true, Status: 200, Type: 'text/xml; charset=utf-8', Body: new TextEncoder().encode(all.Text) } : null;
	}
	if (key === TRAFFIC) {
		const list = await traffic();
		return list ? { Ok: true, Status: 200, Type: 'application/json', Body: new TextEncoder().encode(JSON.stringify({ At: Date.now(), Events: list })) } : null;
	}
	return upstream(key, accept, wait);
}

// What a requested address stands for, or null when it is not allowed.
export function pick(u) {
	const rule = RULES.find(([re]) => re.test(u.pathname));
	if (!rule) return null;
	const params = new URLSearchParams();
	for (const [name, re] of Object.entries(rule[2])) {
		const v = u.searchParams.get(name);
		if (v === null) continue;
		if (!re.test(v)) return null;
		params.set(name, v);
	}
	return { Key: u.pathname + (params.size ? `?${params}` : ''), Ttl: rule[1] };
}

export async function upstream(key, accept = '*/*', wait = 15000) {
	const [, , host, ...rest] = key.split('/');
	const r = await fetch(`${HOSTS[host]}/${rest.join('/')}`, { headers: { 'x-requested-with': 'XMLHttpRequest', accept, 'user-agent': 'spoje-web (+https://slovaktransit.xyz)' }, signal: AbortSignal.timeout(wait) });
	return { Status: r.status, Ok: r.ok, Type: r.headers.get('content-type') ?? 'application/octet-stream', Body: await r.arrayBuffer() };
}

let lines = { At: 0, List: [] };

async function lineList() {
	if (Date.now() - lines.At < 3600000) return lines.List;
	try {
		const r = await upstream('/up/mybus/Home/GetRouteList?ttId=0', '*/*', 8000);
		const list = JSON.parse(new TextDecoder().decode(r.Body)).flatMap(([, g]) => g.filter((x, i) => i % 4 === 1)).map((x) => String(x).trim()).filter((x) => /^[\w-]{1,8}$/.test(x));
		if (list.length) lines = { At: Date.now(), List: [...new Set(list)] };
	} catch {}
	return lines.List;
}

const kept = new Map();
const KEEP = 20000;

// MyBus answers for one line at a time. All of them are read here once and shared as one answer.
// A line that fails one time keeps its previous answer, so its buses do not blink.
export async function allBuses() {
	const at = Date.now();
	const list = await lineList();
	if (!list.length) return null;
	let fine = 0;
	const parts = new Array(list.length).fill('');
	const todo = list.map((line, i) => [line, i]);
	const work = async () => {
		for (let x = todo.shift(); x; x = todo.shift()) {
			const [line, i] = x;
			try {
				const r = await upstream(`/up/mybus/Home/CNR_GetVehicles?r=${line}&d=&nb=&krs=`, '*/*', 6000);
				const text = new TextDecoder().decode(r.Body);
				if (!r.Ok || !text.includes('<VL')) throw new Error('bad answer');
				kept.set(line, { At: at, Text: (text.match(/<p>[\s\S]*?<\/p>/g) ?? []).join('') });
				fine++;
			} catch {}
			const k = kept.get(line);
			if (k && at - k.At < KEEP) parts[i] = k.Text;
		}
	};
	await Promise.all(Array.from({ length: 6 }, work));
	return fine ? { At: at, Text: `<VL>${parts.join('')}</VL>` } : null;
}

// Traffic events the Slovak police publish on their public map (accidents, closures, slow traffic, floods).
// The map asks its own portal for them; the address of that question is read from the map page.
const POLICE_PAGE = 'https://portal.minv.sk/wps/portal/domov/sluzby_pz/dopravne_krizove_situacie';
const CATEGORIES = { ZD6: 'accident', ZD7: 'situation', ZD8: 'other', ZD9: 'emergency', ZD1: 'closed', ZD2: 'oneway', ZD3: 'slow', ZD5: 'area', ZE0: 'flood' };
const AUTHORS = { E0010: 'police', E0008: 'citizen', E0011: 'ministry' };
let policeUrl = { At: 0, Url: '' };

async function policeAddress(fresh) {
	if (!fresh && policeUrl.Url && Date.now() - policeUrl.At < 86400000) return policeUrl.Url;
	const page = await (await fetch(POLICE_PAGE, { headers: { 'user-agent': 'spoje-web (+https://slovaktransit.xyz)' }, signal: AbortSignal.timeout(15000) })).text();
	const path = page.match(/situationsAjaxUrl\s*=\s*'([^']+)'/)?.[1];
	if (!path) throw new Error('no address');
	const q = new URLSearchParams({ regionId: '0', categories: Object.keys(CATEGORIES).join(';'), showPlanned: 'false' });
	policeUrl = { At: Date.now(), Url: `https://portal.minv.sk${path}?${q}` };
	return policeUrl.Url;
}

const ZONE = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Bratislava', timeZoneName: 'longOffset' });

// The portal gives Slovak local times without a zone.
function localTime(s) {
	if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(s)) return null;
	const guess = Date.parse(`${s.slice(0, 19)}Z`);
	if (!Number.isFinite(guess)) return null;
	const m = ZONE.formatToParts(new Date(guess)).find((p) => p.type === 'timeZoneName')?.value.match(/([+-])(\d\d):(\d\d)/);
	return m ? guess - (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) * 60000 : guess;
}

const pt = (g) => (Number.isFinite(g?.x) && Number.isFinite(g?.y) && Math.abs(g.x) <= 180 && Math.abs(g.y) <= 90 ? [Math.round(g.x * 1e5) / 1e5, Math.round(g.y * 1e5) / 1e5] : null);
const run = (list) => (Array.isArray(list) ? list.map((p) => pt({ x: p?.[0], y: p?.[1] })).filter(Boolean) : []);
const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export function policeEvents(raw, now = Date.now()) {
	const out = [];
	for (const s of raw?.situations ?? []) {
		let where = {};
		try {
			where = JSON.parse(s.location || '{}');
		} catch {}
		const Points = (where.points ?? []).map((p) => pt(p.geometry)).filter(Boolean);
		const Lines = (where.lines ?? []).flatMap((l) => l.geometry?.paths ?? []).map(run).filter((l) => l.length > 1);
		const Areas = (where.polygons ?? []).flatMap((p) => p.geometry?.rings ?? []).map(run).filter((l) => l.length > 2);
		if (!Points.length && !Lines.length && !Areas.length) continue;
		const To = localTime(s.validTo);
		if (To && To < now) continue;
		out.push({
			Id: `police:${s.id}`,
			Type: CATEGORIES[s.category?.code] ?? 'other',
			By: AUTHORS[s.status?.code] ?? 'other',
			Title: text(s.title, 160),
			Text: text(s.description, 1200),
			Place: text([s.city, s.street].filter(Boolean).join(', ') || s.district?.name || s.region?.name, 120),
			Delay: Number.isFinite(s.delayMinutes) && s.delayMinutes > 0 ? s.delayMinutes : 0,
			Detour: text(s.alternateRouteDesc, 600),
			From: localTime(s.validFrom),
			To,
			Changed: localTime(s.changedAt ?? s.dbUpdate),
			Points,
			Lines,
			Areas,
		});
	}
	return out;
}

let shared = null;

// One reading at a time, whoever asks. A failed reading tries the map page again for a new address.
export function traffic() {
	shared ??= (async () => {
		for (const fresh of [false, true]) {
			try {
				const r = await fetch(await policeAddress(fresh), { headers: { accept: 'application/json', 'user-agent': 'spoje-web (+https://slovaktransit.xyz)' }, signal: AbortSignal.timeout(15000) });
				const raw = r.ok ? JSON.parse(await r.text()) : null;
				if (Array.isArray(raw?.situations)) return policeEvents(raw);
			} catch {}
		}
		return null;
	})().finally(() => (shared = null));
	return shared;
}
