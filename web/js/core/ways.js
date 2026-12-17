import { city, getCatalog, provider, usableIds } from './catalog.js';
import { pref, setPref } from './prefs.js';

const ORDER = ['city', 'rail', 'regional'];

// Who can take someone from this city: the operators they use and the ones that serve it.
export function allWays() {
	const ids = [...new Set([...usableIds(null), ...(city()?.Suggested ?? [])])];
	const known = new Set((getCatalog()?.Providers ?? []).map((p) => p.Id));
	return ids.filter((id) => known.has(id) && provider(id).Capabilities.Schedule).sort((a, b) => ORDER.indexOf(provider(a).Category) - ORDER.indexOf(provider(b).Category));
}

export function chosenWays() {
	const all = allWays();
	const own = pref('Planner.Providers').filter((id) => all.includes(id));
	if (own.length) return own;
	const mine = usableIds(null);
	return mine.length ? all.filter((id) => mine.includes(id)) : all;
}

// An empty list means the operators chosen in Settings, so a later change there counts here too.
export function setWays(ids) {
	const mine = usableIds(null);
	const same = mine.length === ids.length && mine.every((id) => ids.includes(id));
	setPref('Planner.Providers', same ? [] : ids);
}
