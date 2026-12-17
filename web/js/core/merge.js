// Merges what this device has with what the other devices have. Both started from the same copy
// (the last one synced), so anything missing here but present there was removed here, and the other
// way round. Without that copy nothing can be told apart from "never had it", so nothing is removed.

export const favKey = (f) => `${[...f.Ids].sort().join(',')}${f.Dir ? '|dir' : ''}`;

export function equal(a, b) {
	if (a === b) return true;
	if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
	const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
	for (const k of keys) if (!equal(a[k], b[k])) return false;
	return true;
}

const LISTS = {
	favorites: {
		Stops: favKey,
		Lines: (x) => `${x.Provider}|${x.Id}`,
		Journeys: (x) => `${x.From?.Spec}|${x.To?.Spec}`,
		Trips: (x) => `${x.Provider}|${x.TripId}`,
	},
	recent: {
		Places: (x) => String(x.Key),
		Plans: (x) => `${x.From?.Spec}|${x.To?.Spec}`,
	},
};
const CAP = { Places: 8, Plans: 6 };

// What can be switched off for one device. Everything in settings that has no group of its own is 'Other'.
export const GROUPS = ['Favorites', 'Recent', 'Plan', 'Look', 'Place', 'Notify', 'Other'];
const LOOK = new Set(['Theme', 'Accent', 'TextSize', 'Map']);
const PLACE = new Set(['City', 'Providers', 'Scope']);
const NOTIFY = new Set(['Notify', 'Vibrate']);

export function groupOf(path) {
	const top = path.split('.')[0];
	return LOOK.has(top) ? 'Look' : PLACE.has(top) ? 'Place' : NOTIFY.has(top) ? 'Notify' : 'Other';
}

const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function flat(settings, skip) {
	const out = new Map();
	for (const [k, v] of Object.entries(settings ?? {})) {
		if (skip.includes(k) || v === undefined) continue;
		if (plain(v)) for (const [k2, v2] of Object.entries(v)) v2 !== undefined && out.set(`${k}.${k2}`, v2);
		else out.set(k, v);
	}
	return out;
}

function deep(map) {
	const out = {};
	for (const [path, v] of map) {
		const [a, b] = path.split('.');
		if (b === undefined) out[a] = v;
		else (plain(out[a]) ? out[a] : (out[a] = {}))[b] = v;
	}
	return out;
}

export function mergeList(base, local, remote, id) {
	local ??= [];
	remote ??= [];
	if (equal(local, remote)) return remote;
	const index = (list) => new Map((list ?? []).map((x) => [id(x), x]));
	const l = index(local), r = index(remote);
	if (!base) return [...remote, ...local.filter((x) => !r.has(id(x)))];
	if (equal(base, local)) return remote;
	if (equal(base, remote)) return local;
	const b = index(base);
	const fresh = remote.filter((x) => !l.has(id(x)) && !b.has(id(x)));
	const kept = local.flatMap((x) => {
		const k = id(x);
		const untouched = b.has(k) && equal(b.get(k), x);
		if (r.has(k)) return [untouched ? r.get(k) : x];
		return b.has(k) ? [] : [x];
	});
	return [...fresh, ...kept];
}

// The shared trip plan, see plans.js. A plan is over some time after its trip.
export const active = (p, now) => !!p?.Id && !!p.From && !!p.To && p.End > now;

const samePlan = (a, b) => a.From.Spec === b.From.Spec && a.To.Spec === b.To.Spec && Math.abs((a.Time ?? a.Rev / 1000) - (b.Time ?? b.Rev / 1000)) < 300;

export function mergePlan(base, local, remote, now = Date.now() / 1000) {
	const tidy = (v) => {
		const [Now, Or] = [v?.Now, v?.Or].map((p) => (active(p, now) ? p : null));
		return Now ? { Now, Or } : { Now: Or, Or: null };
	};
	const l = tidy(local), r = tidy(remote), b = tidy(base);
	// A version of the app that knows no plans leaves them out. That removes nothing.
	if (!remote || equal(l, r)) return l;
	if (base && equal(l, b)) return r;
	if (base && equal(r, b)) return l;
	// Removed on one side: that counts, unless the other side made a new plan in the meantime.
	if (!l.Now) return b.Now && r.Now?.Id === b.Now.Id ? l : r;
	if (!r.Now) return b.Now && l.Now.Id === b.Now.Id ? r : l;
	if (l.Now.Id === r.Now.Id) return l.Now.Rev > r.Now.Rev ? l : r;
	// One replaced the other knowing it, or the question was already answered.
	if (l.Now.Beat?.includes(r.Now.Id)) return l;
	if (r.Now.Beat?.includes(l.Now.Id)) return r;
	if (r.Or?.Id === l.Now.Id) return r;
	if (l.Or?.Id === r.Now.Id) return l;
	if (samePlan(l.Now, r.Now) || (l.Now.By?.D && l.Now.By.D === r.Now.By?.D)) return l.Now.Rev > r.Now.Rev ? { Now: l.Now, Or: null } : { Now: r.Now, Or: null };
	// Two plans made apart from each other: the person decides.
	return { Now: r.Now, Or: l.Now };
}

function mergeSettings(base, local, remote, on, skip) {
	const b = flat(base, skip), l = flat(local, skip), r = flat(remote, skip);
	const out = new Map();
	for (const path of new Set([...r.keys(), ...l.keys()])) {
		const mine = l.get(path), theirs = r.get(path);
		if (!on(groupOf(path))) {
			if (theirs !== undefined) out.set(path, theirs);
			continue;
		}
		const known = on.known(groupOf(path)) ? b.get(path) : undefined;
		if (theirs === undefined) out.set(path, mine);
		else if (mine === undefined || known === undefined || equal(mine, known)) out.set(path, theirs);
		else out.set(path, mine);
	}
	return deep(out);
}

// use: which groups this device syncs. was: which ones it synced when base was saved, so that a group
// switched back on is combined instead of being taken for a long list of removals.
export function merge({ base, local, remote, use = {}, was = use, skip = [] }) {
	const on = (g) => use[g] !== false;
	on.known = (g) => !!base && was[g] !== false;
	const out = { settings: mergeSettings(base?.settings, local.settings, remote?.settings, on, skip) };
	for (const [part, lists] of Object.entries(LISTS)) {
		const group = part === 'favorites' ? 'Favorites' : 'Recent';
		if (!on(group)) {
			if (remote?.[part]) out[part] = remote[part];
			continue;
		}
		out[part] = { ...remote?.[part] };
		for (const [name, id] of Object.entries(lists)) {
			let list = mergeList(on.known(group) ? base[part]?.[name] ?? [] : null, local[part]?.[name], remote?.[part]?.[name], id);
			if (CAP[name] && !equal(list, remote?.[part]?.[name])) list = [...list].sort((x, y) => (y.At ?? 0) - (x.At ?? 0)).slice(0, CAP[name]);
			out[part][name] = list;
		}
	}
	if (!on('Plan')) {
		if (remote?.plan) out.plan = remote.plan;
	} else {
		const plan = mergePlan(on.known('Plan') ? base.plan ?? {} : null, local.plan, remote?.plan);
		if (plan.Now || remote?.plan) out.plan = plan;
	}
	return out;
}

// What this device should show after a merge: the shared copy, except for the groups it keeps to itself.
export function project(doc, local, use = {}, skip = []) {
	const on = (g) => use[g] !== false;
	const out = { ...local };
	const mine = flat(local.settings, []);
	for (const [path, v] of flat(doc.settings, skip)) if (on(groupOf(path))) mine.set(path, v);
	const settings = { ...local.settings, ...deep(mine) };
	out.settings = settings;
	if (on('Favorites') && doc.favorites) out.favorites = { ...local.favorites, ...doc.favorites };
	if (on('Recent') && doc.recent) out.recent = { ...local.recent, ...doc.recent };
	if (on('Plan') && doc.plan) out.plan = doc.plan;
	return out;
}
