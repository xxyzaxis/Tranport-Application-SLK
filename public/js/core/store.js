const defaults = {
	settings: { City: null, Providers: [], Theme: 'system', Lang: null, Refresh: 'auto', Onboarded: false, LocationAsked: false, ShowEstimated: false, EstOff: true, Notify: { Enabled: false, Delays: true, Disruptions: true, Threshold: 5 }, Map: { Style: 'auto', Buildings: true, Colors: 'line', Labels: true, LateMin: 5 }, TimeFormat: 'relative', Clock: '24', StartTab: 'city', TextSize: 'normal' },
	favorites: { Stops: [], Lines: [], Journeys: [], Trips: [] },
	recent: { Places: [], Plans: [] },
	plan: { Now: null, Or: null },
	tracked: null,
	watches: [],
	position: null,
};

const listeners = new Map();
const mem = {};

function read(key) {
	if (key in mem) return mem[key];
	let v;
	try {
		const raw = localStorage.getItem('sp.' + key);
		v = raw ? JSON.parse(raw) : undefined;
	} catch {}
	const d = defaults[key];
	if (v === undefined) v = structuredClone(d);
	else if (d && typeof d === 'object' && !Array.isArray(d) && v && typeof v === 'object') v = { ...structuredClone(d), ...v };
	mem[key] = v;
	return v;
}

export const store = {
	Get(key) {
		return read(key);
	},

	Set(key, value) {
		mem[key] = value;
		try {
			localStorage.setItem('sp.' + key, JSON.stringify(value));
		} catch {}
		for (const fn of listeners.get(key) ?? []) fn(value);
	},

	Update(key, fn) {
		const v = structuredClone(read(key));
		const r = fn(v);
		this.Set(key, r === undefined ? v : r);
	},

	On(key, fn) {
		if (!listeners.has(key)) listeners.set(key, new Set());
		listeners.get(key).add(fn);
		return () => listeners.get(key).delete(fn);
	},
};

// Another tab of the same browser changed something: use it here too, so this tab cannot write the old value back.
addEventListener('storage', (e) => {
	const key = e.key?.startsWith('sp.') ? e.key.slice(3) : '';
	if (!(key in mem)) return;
	delete mem[key];
	const value = read(key);
	for (const fn of listeners.get(key) ?? []) fn(value);
});
