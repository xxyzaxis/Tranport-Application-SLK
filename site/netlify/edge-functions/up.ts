const HOSTS: Record<string, string> = {
	jbb: 'https://jbb.ghsq.de',
	mybus: 'https://www.mybus.dpmz.sk',
};

const RULES: [RegExp, number][] = [
	[/^\/up\/jbb\/gtfs\/zsr\/(VehiclePositions|TripUpdates|Alerts)$/, 10],
	[/^\/up\/mybus\/Home\/CNR_GetVehicles$/, 5],
	[/^\/up\/mybus\/Home\/GetRouteList$/, 3600],
	[/^\/up\/mybus\/Home\/GetDispatcherMessages$/, 120],
];

const REPO = 'xxyzaxis/Tranport-Application-SLK';
const ASSET = /^(Spoje-Setup\.exe|Spoje-x64\.exe|Spoje-android-(light|dark|blue|indigo)\.apk)$/;

async function download(file: string): Promise<Response> {
	if (!ASSET.test(file)) return new Response('unknown file', { status: 404 });
	const r = await fetch(`https://github.com/${REPO}/releases/latest/download/${file}`);
	if (r.status === 404) return new Response('not published', { status: 404 });
	if (!r.ok || !r.body) return new Response('download unavailable', { status: 502 });
	const headers = new Headers({ 'content-type': file.endsWith('.apk') ? 'application/vnd.android.package-archive' : 'application/vnd.microsoft.portable-executable', 'content-disposition': `attachment; filename="${file}"`, 'cache-control': 'no-store' });
	const len = r.headers.get('content-length');
	if (len) headers.set('content-length', len);
	return new Response(r.body, { headers });
}

export default async (req: Request): Promise<Response> => {
	const u = new URL(req.url);
	if (u.pathname.startsWith('/download/')) return download(decodeURIComponent(u.pathname.slice(10)));
	const rule = RULES.find(([re]) => re.test(u.pathname));
	if (!rule || req.method !== 'GET') return new Response('not allowed', { status: 404 });
	const [, , host, ...rest] = u.pathname.split('/');
	const target = `${HOSTS[host]}/${rest.join('/')}${u.search}`;
	let r: Response;
	try {
		r = await fetch(target, { headers: { 'x-requested-with': 'XMLHttpRequest', accept: req.headers.get('accept') ?? '*/*', 'user-agent': 'spoje-web (+https://spoje-sk.netlify.app)' }, signal: AbortSignal.timeout(15000) });
	} catch {
		return new Response('upstream unreachable', { status: 502, headers: { 'cache-control': 'no-store' } });
	}
	const ttl = rule[1];
	const headers = new Headers({ 'content-type': r.headers.get('content-type') ?? 'application/octet-stream', 'cache-control': 'public, max-age=0, must-revalidate' });
	headers.set('netlify-vary', 'query');
	if (r.ok) headers.set('netlify-cdn-cache-control', ttl > 60 ? `public, s-maxage=${ttl}, stale-while-revalidate=${ttl}, durable` : `public, s-maxage=${ttl}, durable`);
	else headers.set('netlify-cdn-cache-control', 'no-store');
	return new Response(await r.arrayBuffer(), { status: r.status, headers });
};

export const config = { path: ['/up/*', '/download/*'], cache: 'manual' };
