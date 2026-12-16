const num = (key, label, def, min, max, step, unit = '', hint = '') => ({ key, label, type: 'number', def, min, max, step, unit, hint });
const flag = (key, label, def, hint = '') => ({ key, label, type: 'bool', def, hint });
const text = (key, label, hint = '', max = 300) => ({ key, label, type: 'text', def: '', max, hint });

export const SCHEMA = [
	{ id: 'sizes', page: 'map', label: 'Map sizes', items: [
		num('VehicleScale', 'Bus size', 1, .3, 3, .05, '×', 'Every vehicle icon. Buses still grow as you zoom in.'),
		num('StopScale', 'Stop size', 1, .3, 3, .05, '×', 'The small white stops.'),
		num('MajorScale', 'Major station size', 1, .3, 3, .05, '×', 'The blue stations shown when zoomed out.'),
		num('SelectedScale', 'Selected bus size', 1, .5, 2.5, .05, '×', 'The bus someone tapped.'),
		num('ArrowScale', 'Direction arrow size', 1, .3, 2.5, .05, '×'),
		num('LabelScale', 'Line number size', 1, .5, 2.5, .05, '×'),
		num('RouteScale', 'Route line width', 1, .3, 3, .05, '×'),
	] },
	{ id: 'map', page: 'map', label: 'Map behavior', items: [
		num('StopZoom', 'Show small stops from zoom', 13.5, 12, 17, .5, '', 'Lower shows them earlier when zooming in.'),
		flag('StopDodge', 'Stops move out of the way of buses', true),
		num('StopRoom', 'Space between bus and stop', 16, 4, 50, 1, 'px'),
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
	{ id: 'live', page: 'app', label: 'Live data', items: [
		num('PollScale', 'Time between live updates', 1, 1, 6, .25, '×', '1 is normal. 2 means buses update half as often and the servers get half the requests.'),
	] },
	{ id: 'tabs', page: 'app', label: 'Navigation', items: [
		flag('TabTrains', 'Show the Trains tab', true),
		flag('TabSad', 'Show the SAD tab', true),
		flag('TabPlanner', 'Show the Planner tab', true, 'City and Settings are always shown.'),
	] },
	{ id: 'notice', page: 'announcements', label: 'Announcement', items: [
		flag('NoticeOn', 'Show announcement', false),
		flag('NoticeWarn', 'Style as a warning', false),
		text('NoticeSk', 'Text for Slovak and Czech'),
		text('NoticeEn', 'Text for every other language', 'If one text is empty, everyone sees the other one.'),
		text('NoticeUrl', 'Link', 'Optional. Must start with https://'),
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
