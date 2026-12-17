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
];

export const ALL = '/up/mybus/AllVehicles';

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
