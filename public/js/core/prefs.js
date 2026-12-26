import { store } from './store.js';
import { onRemote, cfg } from './remote.js';

export const DEFAULTS = {
	StartMode: 'screen',
	Design: 'modern',
	Density: 'comfortable',
	Motion: 'system',
	UseLocation: true,
	Vibrate: true,
	Stats: true,
	SmartSearch: true,
	Map: { Style: 'auto', Buildings: true, Colors: 'line', Labels: true, LateMin: 5, Rotate: false, Start: 'auto', StopSize: 'normal', FavStars: true, Platforms: true, Routes: true, Follow: true, Predict: false, Traffic: true },
	Notify: { Enabled: false, Delays: true, Disruptions: true, Threshold: 5, Lead: 5, Sound: true, Quiet: false, QuietFrom: '22:00', QuietTo: '07:00', Priority: 'normal' },
	Dep: { Sort: 'time', ShowPlatform: true, ShowVia: true, ShowDelay: true, ShowCancelled: true, HighlightFav: true },
	Planner: { From: 'location', To: '', MaxTransfers: 4, MaxWalk: 800, Pace: 'normal', Change: 120, Modes: [], Providers: [], Sort: 'time', Direct: false },
	Widget: { Style: 'standard', Theme: 'app', Opacity: 100, Time: 'both', MaxRows: 0, Refresh: 'auto', ShowInfo: true, ShowDelay: true },
	History: { Keep: true, Days: 0 },
	Layout: { Home: [], HomeOff: [], Tabs: [], TabsOff: [], FavSort: 'own' },
	// This device only: which groups it syncs and what it takes part in when mirroring.
	SyncUse: { Favorites: true, Recent: true, Plan: true, Look: true, Place: true, Notify: true, Other: true },
	MirrorUse: { Screens: true, Camera: true, Planner: true },
	Quick: ['Theme', 'TimeFormat', 'Refresh', 'ShowEstimated', 'Vibrate', 'Mirror'],
};

onRemote(() => {
	DEFAULTS.Map.Predict = cfg('DefPredict');
});

export const LOCAL_ONLY = ['Debug', 'LocationAsked', 'Design', 'Density', 'Motion', 'StartMode', 'UseLocation', 'Widget', 'Stats', 'SyncUse', 'MirrorUse'];

export function pref(path, s = store.Get('settings')) {
	const parts = path.split('.');
	let v = s;
	let d = DEFAULTS;
	for (const p of parts) {
		v = v?.[p];
		d = d?.[p];
	}
	return v === undefined || v === null ? (Array.isArray(d) ? [...d] : d) : v;
}

export function setPref(path, value) {
	store.Update('settings', (x) => {
		const parts = path.split('.');
		let o = x;
		let d = DEFAULTS;
		for (const p of parts.slice(0, -1)) {
			d = d?.[p];
			if (typeof o[p] !== 'object' || o[p] === null) o[p] = d && typeof d === 'object' ? (p === 'Planner' ? {} : structuredClone(d)) : {};
			o = o[p];
		}
		o[parts.at(-1)] = value;
		x.Preset = matchPreset(x);
	});
}

// Up to 4.18 changing one planner setting stored all of them, the old limits included. Those were nobody's
// choice, so they become the present ones, once on every device.
export function renewPlanner() {
	if (localStorage.getItem('sp.planner2')) return;
	localStorage.setItem('sp.planner2', '1');
	const p = store.Get('settings').Planner;
	if (p?.MaxWalk !== 1500 && p?.Change !== 60) return;
	store.Update('settings', (x) => {
		if (x.Planner.MaxWalk === 1500) x.Planner.MaxWalk = DEFAULTS.Planner.MaxWalk;
		if (x.Planner.Change === 60) x.Planner.Change = DEFAULTS.Planner.Change;
	});
}

export const PRESETS = {
	default: { Density: 'comfortable', Motion: 'system', TimeFormat: 'relative', Refresh: 'auto', ShowEstimated: false, Extra: false, 'Map.Predict': false, 'Map.Labels': true, 'Map.Buildings': true, 'Map.Platforms': true, 'Map.Routes': true, 'Dep.ShowPlatform': true, 'Dep.ShowVia': true, 'Dep.ShowDelay': true, 'Widget.Refresh': 'auto' },
	minimal: { Density: 'compact', Motion: 'system', TimeFormat: 'relative', Refresh: 'auto', ShowEstimated: false, Extra: false, 'Map.Predict': false, 'Map.Labels': false, 'Map.Buildings': false, 'Map.Platforms': false, 'Map.Routes': false, 'Dep.ShowPlatform': false, 'Dep.ShowVia': false, 'Dep.ShowDelay': true, 'Widget.Refresh': 'auto' },
	detailed: { Density: 'comfortable', Motion: 'system', TimeFormat: 'relative', Refresh: 'fast', ShowEstimated: true, Extra: true, 'Map.Predict': true, 'Map.Labels': true, 'Map.Buildings': true, 'Map.Platforms': true, 'Map.Routes': true, 'Dep.ShowPlatform': true, 'Dep.ShowVia': true, 'Dep.ShowDelay': true, 'Widget.Refresh': 'fast' },
	battery: { Density: 'comfortable', Motion: 'reduce', TimeFormat: 'relative', Refresh: 'saver', ShowEstimated: false, Extra: false, 'Map.Predict': false, 'Map.Labels': true, 'Map.Buildings': false, 'Map.Platforms': true, 'Map.Routes': true, 'Dep.ShowPlatform': true, 'Dep.ShowVia': true, 'Dep.ShowDelay': true, 'Widget.Refresh': 'saver' },
};

export function matchPreset(s) {
	for (const [name, values] of Object.entries(PRESETS)) {
		if (Object.entries(values).every(([k, v]) => pref(k, s) === v)) return name;
	}
	return 'custom';
}

export function applyPreset(name) {
	const values = PRESETS[name];
	if (!values) return;
	store.Update('settings', (x) => {
		for (const [path, v] of Object.entries(values)) {
			const parts = path.split('.');
			let o = x;
			let d = DEFAULTS;
			for (const p of parts.slice(0, -1)) {
				d = d?.[p];
				if (typeof o[p] !== 'object' || o[p] === null) o[p] = d && typeof d === 'object' ? structuredClone(d) : {};
				o = o[p];
			}
			o[parts.at(-1)] = v;
		}
		x.Preset = name;
	});
}

export function pruneHistory() {
	const days = pref('History.Days');
	if (!days) return;
	const cut = Date.now() - days * 86400000;
	const r = store.Get('recent');
	const keep = (x) => !x.At || x.At >= cut;
	if (r.Places.every(keep) && r.Plans.every(keep)) return;
	store.Update('recent', (x) => {
		x.Places = x.Places.filter(keep);
		x.Plans = x.Plans.filter(keep);
	});
}

export function keepHistory() {
	return pref('History.Keep') !== false;
}
