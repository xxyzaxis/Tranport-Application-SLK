const num = (key, label, def, min, max, step, unit = '', hint = '') => ({ key, label, type: 'number', def, min, max, step, unit, hint });
const flag = (key, label, def, hint = '') => ({ key, label, type: 'bool', def, hint });
const text = (key, label, hint = '', max = 300) => ({ key, label, type: 'text', def: '', max, hint });
const choice = (key, label, def, options, hint = '') => ({ key, label, type: 'choice', def, options, hint });

export const SCHEMA = [
	{ id: 'sizes', page: 'map', label: 'Map sizes', items: [
		num('VehicleScale', 'Bus size', 1, .3, 3, .05, '×', 'Every vehicle icon. Buses still grow as you zoom in.'),
		num('StopScale', 'Stop size', 1, .3, 3, .05, '×', 'The grey squares shown when zoomed in.'),
		num('MajorScale', 'Major station size', 1, .3, 3, .05, '×', 'The red signs shown when zoomed out.'),
		num('SelectedScale', 'Selected bus size', 1, .5, 2.5, .05, '×', 'The bus someone tapped.'),
		num('ArrowScale', 'Direction arrow size', 1, .3, 2.5, .05, '×'),
		num('LabelScale', 'Line number size', 1, .5, 2.5, .05, '×'),
		num('RouteScale', 'Route line width', 1, .3, 3, .05, '×'),
	] },
	{ id: 'map', page: 'map', label: 'Map behavior', items: [
		num('StopZoom', 'Show small stops from zoom', 13.5, 12, 17, .5, '', 'Lower shows them earlier when zooming in.'),
		flag('StopDodge', 'Stops move out of the way of buses', true),
		num('StopRoom', 'Space between bus and stop', 16, 4, 50, 1, 'px'),
		num('StopViewMin', 'Opening a stop: farthest zoom', 15.5, 12, 18, .5, '', 'Used when the platforms are far apart.'),
		num('StopViewMax', 'Opening a stop: closest zoom', 17, 13, 19, .5),
		num('CityZoom', 'City view zoom', 13.3, 10, 16, .1, '', 'When someone taps City. Phones show a bit more.'),
		num('FadeMs', 'Vehicle fade time', 450, 0, 2000, 50, 'ms'),
		num('PageMs', 'Screen change animation', 320, 0, 1200, 20, 'ms', 'How long it takes to switch between screens in the app.'),
	] },
	{ id: 'ring', page: 'map', label: 'Delay ring', items: [
		flag('RingOn', 'Red ring on delayed vehicles', true),
		num('RingCycle', 'Time between rings', 2, .5, 8, .1, 's'),
		num('RingReach', 'How far the ring travels', .6, 0, 3, .05, '×'),
	] },
	{ id: 'motion', page: 'behavior', label: 'Smooth vehicle motion', items: [
		flag('DefPredict', 'On for people who never changed the setting', false, 'People who switched it on or off themselves keep their choice.'),
		num('MotionMax', 'Top speed in town', 43, 15, 100, 1, 'km/h'),
		num('MotionDwell', 'Wait at each stop', 17, 0, 90, 1, 's'),
		num('MotionHold', 'Shortest wait when reported at a stop', 20, 0, 90, 1, 's'),
		num('MotionLight', 'Wait at a traffic light', 20, 0, 90, 1, 's'),
		num('MotionAccel', 'Braking and acceleration', .6, .2, 4, .1, 'm/s²', 'Higher means harder braking and quicker starts.'),
		num('MotionHorizon', 'Keep moving without new data for', 45, 5, 120, 5, 's'),
		num('MotionSettle', 'Glide to the real position', 900, 100, 5000, 100, 'ms'),
	] },
	{ id: 'lab', page: 'experiments', label: 'Available to people', items: [
		flag('ShowLab', 'Show Experiments in Settings', true, 'Hides the section. Features people already turned on keep working.'),
		flag('LabEstimated', 'Estimated positions', true, 'Off switches the feature off for everyone. Their own choice comes back when you turn it on again.'),
		flag('LabPredict', 'Smooth vehicle motion', true, 'Off switches the feature off for everyone. Their own choice comes back when you turn it on again.'),
	] },
	{ id: 'home', page: 'lists', label: 'City and SAD screens', items: [
		flag('HomeFavorites', 'Favorites', true),
		flag('HomeTickets', 'SMS ticket button', true),
		flag('HomeNews', 'Disruptions and news', true),
		flag('HomeNearby', 'Stops nearby', true),
		flag('HomeLines', 'All lines', true),
		num('FavDepartures', 'Departures under each favorite', 3, 1, 8, 1),
	] },
	{ id: 'search', page: 'lists', label: 'Search', items: [
		flag('SmartSearch', 'Smart search and voice (AI)', true, 'Helps when someone types a question or nothing is found, and turns speech into text. If it fails or the free daily limit is used up, the normal search works as before.'),
	] },
	{ id: 'nearby', page: 'lists', label: 'Stops nearby', items: [
		num('NearbyCity', 'How far to look in a city', 900, 200, 3000, 100, 'm'),
		num('NearbySad', 'How far to look for regional buses', 2000, 500, 3000, 100, 'm'),
		num('NearbyCount', 'How many stops', 8, 2, 20, 1),
		num('NearbyDepartures', 'Departures under each stop', 3, 1, 8, 1),
	] },
	{ id: 'stop', page: 'lists', label: 'Stop screen', items: [
		num('DepMax', 'Most departures in the list', 60, 10, 80, 5),
		num('DepHours', 'How far ahead, buses', 3, 1, 12, 1, 'h'),
		num('DepTrainHours', 'How far ahead, trains', 6, 1, 24, 1, 'h'),
		num('GraceLive', 'Keep a live departure after it left', 60, 0, 300, 10, 's', 'Based on live data.'),
		num('GraceScheduled', 'Keep a scheduled departure after its time', 30, 0, 300, 10, 's', 'When there is no live data.'),
		flag('StopTimetable', 'Full timetable button', true),
	] },
	{ id: 'planner', page: 'lists', label: 'Planner', items: [
		num('PlanCount', 'Journeys to offer', 8, 2, 12, 1),
	] },
	{ id: 'sync', page: 'sync', label: 'Syncing', items: [
		flag('SyncOpen', 'People can create new sync codes', true, 'Codes that already exist keep working.'),
		num('SyncDelay', 'Wait before sending a change', 400, 100, 5000, 100, 'ms', 'Several quick changes are sent together.'),
		num('SyncEvery', 'Check for missed changes every', 300, 15, 900, 15, 's', 'Changes arrive at once anyway. This is the safety net. Without a live connection it is at most a minute.'),
	] },
	{ id: 'mirror', page: 'sync', label: 'Mirroring', items: [
		flag('MirrorOn', 'Devices can mirror each other', true, 'Off stops it for everyone. Their own choice comes back when you turn it on again.'),
	] },
	{ id: 'accounts', page: 'sync', label: 'Accounts', items: [
		flag('SignupOpen', 'People can create new accounts', true, 'Accounts that already exist keep working.'),
	] },
	{ id: 'newlook', page: 'newcomers', label: 'Appearance', items: [
		choice('DefTheme', 'Theme', 'system', [['system', 'Same as the device'], ['light', 'Light'], ['white', 'White'], ['sepia', 'Sepia'], ['mint', 'Mint'], ['rose', 'Rose'], ['ice', 'Ice'], ['dim', 'Dim'], ['dark', 'Dark'], ['midnight', 'Midnight'], ['forest', 'Forest'], ['plum', 'Plum'], ['coffee', 'Coffee'], ['contrast', 'High contrast']]),
		choice('DefAccent', 'App color', 'blue', [['blue', 'Blue'], ['sky', 'Sky'], ['teal', 'Teal'], ['green', 'Green'], ['lime', 'Lime'], ['amber', 'Amber'], ['orange', 'Orange'], ['brown', 'Brown'], ['red', 'Red'], ['pink', 'Pink'], ['purple', 'Purple'], ['indigo', 'Indigo'], ['graphite', 'Graphite']]),
		choice('DefDensity', 'Spacing', 'comfortable', [['comfortable', 'Comfortable'], ['compact', 'Compact']]),
		choice('DefText', 'Text size', 'normal', [['normal', 'Normal'], ['large', 'Large']]),
	] },
	{ id: 'newuse', page: 'newcomers', label: 'Use', items: [
		choice('DefTab', 'First screen', 'city', [['city', 'City'], ['trains', 'Trains'], ['sad', 'SAD'], ['planner', 'Planner']]),
		choice('DefTime', 'Departure times', 'relative', [['relative', 'Minutes left'], ['clock', 'Clock time']]),
		choice('DefClock', 'Clock', '24', [['24', '24 hours'], ['12', '12 hours']]),
		choice('DefRefresh', 'Live updates', 'auto', [['saver', 'Battery saver'], ['auto', 'Automatic'], ['fast', 'Fast']]),
		flag('DefVibrate', 'Vibration', true),
		flag('DefMirror', 'Mirroring between devices', false),
	] },
	{ id: 'newmap', page: 'newcomers', label: 'Map', items: [
		choice('DefMapStyle', 'Map style', 'auto', [['auto', 'Automatic, follows the theme'], ['colorful', 'VersaTiles colorful'], ['colorful_dark', 'VersaTiles dark'], ['gray', 'VersaTiles gray'], ['positron', 'Light and simple'], ['bright', 'Colorful'], ['liberty', 'Detailed'], ['dark', 'Dark'], ['fiord', 'Dark blue'], ['voyager', 'Carto Voyager'], ['carto_light', 'Carto light'], ['carto_dark', 'Carto dark']]),
		choice('DefColors', 'Vehicle colors', 'line', [['line', 'By line'], ['mode', 'By type of vehicle'], ['mono', 'One color']]),
		choice('DefLate', 'Mark delays from', '5', [['0', 'Off'], ['3', '3 min'], ['5', '5 min'], ['10', '10 min'], ['15', '15 min']]),
		flag('DefLabels', 'Line numbers next to vehicles', true),
		flag('DefBuildings', '3D buildings', true),
		flag('DefRoutes', 'Route lines', true),
		flag('DefPlatforms', 'Separate platforms when zoomed in', true),
		flag('DefFavStars', 'Stars on favorite stops', true),
		flag('DefFollow', 'Map follows a tracked bus', true),
		flag('DefRotate', 'Map can be rotated', false),
	] },
	{ id: 'newlist', page: 'newcomers', label: 'Departures', items: [
		choice('DefSort', 'Sorting', 'time', [['time', 'By time'], ['fav', 'Favorites first'], ['line', 'By line']]),
		flag('DefHighlight', 'Highlight favorites', true),
		flag('DefShowCancelled', 'Show cancelled trips', true),
		flag('DefShowVia', 'Show the next important stop', true),
		flag('DefShowPlatform', 'Show the platform', true),
	] },
	{ id: 'live', page: 'app', label: 'Live data', items: [
		num('SaverScale', 'Battery saver waits', 2.5, 1, 6, .25, '×', 'Compared with the automatic setting.'),
		num('FastScale', 'Fast updates wait', .6, .3, 1, .05, '×', 'Compared with the automatic setting.'),
		num('PollScale', 'Time between live updates', 1, 1, 6, .25, '×', '1 is normal. 2 means buses update half as often and the servers get half the requests.'),
	] },
	{ id: 'tabs', page: 'app', label: 'Navigation', items: [
		flag('TabTrains', 'Show the Trains tab', true),
		flag('TabSad', 'Show the SAD tab', true),
		flag('TabPlanner', 'Show the Planner tab', true, 'City and Settings are always shown.'),
	] },
	{ id: 'legal', page: 'privacy', label: 'Privacy policy', items: [
		text('LegalName', 'Who runs this site (name)', 'GDPR requires this. Everyone can see it in the privacy policy.'),
		text('LegalContact', 'Contact for privacy requests (email or address)', 'Everyone can see this too.'),
	] },
];

export const ITEMS = new Map(SCHEMA.flatMap((g) => g.items.map((i) => [i.key, { ...i, page: g.page }])));
const CACHE = 'sp.remote';
const GLIDE = new Set(['VehicleScale', 'StopScale', 'MajorScale', 'SelectedScale', 'LabelScale', 'RouteScale', 'StopRoom', 'RingReach']);
const GLIDE_MS = 220;

function check(item, v) {
	if (item.type === 'number') return typeof v === 'number' && Number.isFinite(v) ? Math.max(item.min, Math.min(item.max, v)) : undefined;
	if (item.type === 'bool') return typeof v === 'boolean' ? v : undefined;
	if (item.type === 'choice') return item.options.some(([x]) => x === v) ? v : undefined;
	return typeof v === 'string' ? v.slice(0, item.max) : undefined;
}

export function clean(values) {
	const out = {};
	for (const [key, item] of ITEMS) {
		const v = check(item, values?.[key]);
		if (v !== undefined && v !== item.def) out[key] = v;
	}
	return out;
}

let values = {};
let gliding = {};
let frame = 0;
try {
	values = clean(JSON.parse(localStorage.getItem(CACHE) ?? '{}'));
} catch {}

export const preview = window.parent !== window && new URLSearchParams(location.search).has('preview');

const settled = (key) => values[key] ?? ITEMS.get(key).def;

export function cfg(key) {
	return gliding[key] ?? settled(key);
}

function glide(from) {
	cancelAnimationFrame(frame);
	gliding = { ...from };
	const start = performance.now();
	const step = (now) => {
		const k = Math.min(1, Math.max(0, (now - start) / GLIDE_MS));
		const e = 1 - (1 - k) ** 3;
		for (const key of Object.keys(from)) gliding[key] = from[key] + (settled(key) - from[key]) * e;
		if (k < 1) frame = requestAnimationFrame(step);
		else gliding = {};
		dispatchEvent(new CustomEvent('remote-glide'));
	};
	frame = requestAnimationFrame(step);
}

export function applyRemote(next, keep = true) {
	const v = clean(next);
	if (JSON.stringify(v) === JSON.stringify(values)) return;
	const before = Object.fromEntries([...GLIDE].map((k) => [k, cfg(k)]));
	values = v;
	gliding = {};
	if (keep) {
		try {
			localStorage.setItem(CACHE, JSON.stringify(v));
		} catch {}
	}
	const moved = Object.fromEntries(Object.entries(before).filter(([k, x]) => x !== settled(k)));
	const still = document.hidden || document.documentElement.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;
	if (Object.keys(moved).length && !still) glide(moved);
	else cancelAnimationFrame(frame);
	dispatchEvent(new CustomEvent('remote-config'));
}

export function onRemote(fn) {
	addEventListener('remote-config', fn);
	fn();
}

if (preview) {
	addEventListener('message', (e) => {
		if (e.origin === location.origin && e.source === window.parent && e.data?.spojePreview) applyRemote(e.data.spojePreview, false);
	});
	window.parent.postMessage({ spojeReady: 1 }, location.origin);
}
