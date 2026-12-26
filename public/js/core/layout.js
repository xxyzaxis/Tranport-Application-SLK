import { cfg } from './remote.js';
import { pref, setPref } from './prefs.js';

// Parts of the city and SAD screens in their usual order, each with its switch in the admin panel.
const HOME = [
	{ Id: 'plan', Flag: 'TabPlanner', Icon: 'route', Label: 'PlanTrip' },
	{ Id: 'news', Flag: 'HomeNews', Icon: 'alert', Label: 'Disruptions' },
	{ Id: 'favorites', Flag: 'HomeFavorites', Icon: 'star', Label: 'Favorites' },
	{ Id: 'tickets', Flag: 'HomeTickets', Icon: 'ticket', Label: 'L_Tickets' },
	{ Id: 'nearby', Flag: 'HomeNearby', Icon: 'locate', Label: 'Nearby' },
	{ Id: 'lines', Flag: 'HomeLines', Icon: 'bus', Label: 'AllLines' },
];

// Screens that always have their place in the menu.
export const FIXED_TABS = ['city', 'settings', 'admin'];

// The saved order first. Anything it does not know yet goes after the one it usually follows.
export function ordered(list, saved, id = (x) => x.Id) {
	const out = saved.map((k) => list.find((x) => id(x) === k)).filter(Boolean);
	list.forEach((x, i) => {
		if (!out.includes(x)) out.splice(i ? out.indexOf(list[i - 1]) + 1 : 0, 0, x);
	});
	return out;
}

export const homeParts = () => ordered(HOME, pref('Layout.Home')).filter((x) => cfg(x.Flag)).map((x) => ({ ...x, On: !pref('Layout.HomeOff').includes(x.Id) }));

export const tabOn = (id) => FIXED_TABS.includes(id) || !pref('Layout.TabsOff').includes(id);

export function switchPart(path, id, on) {
	setPref(path, on ? pref(path).filter((x) => x !== id) : [...new Set([...pref(path), id])]);
}
