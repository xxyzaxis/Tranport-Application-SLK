// The app's own pictures. An administrator can replace any of them; the replacement reaches every app
// with the traffic data and is kept on the device for the next start.
export const ICON_NAMES = ['Bus2D', 'Train2D', 'Tram2D', 'Tram2DPantograph', 'BusIcon3D', 'TrolleybusIcon3D', 'TramIcon3D', 'TrainIcon3D', 'SmallBusCityStop', 'SmallSADStop', 'ZSSKStopSmall', 'BusStopCity', 'SADMainStation', 'TrainStation', 'TrafficCone', 'TrafficJam'];

const KEY = 'sp.iconset';
let own = null;

function mine() {
	if (own) return own;
	try {
		own = JSON.parse(localStorage.getItem(KEY)) ?? {};
	} catch {
		own = {};
	}
	return own;
}

export const replaced = (name) => !!mine()[name];

export function iconSrc(name, set = 'light') {
	const id = mine()[name];
	return id ? `/up/icon/${id}` : `/icons/set/${set}/${name}.png`;
}

export function setIconSet(map) {
	const next = Object.fromEntries(Object.entries(map ?? {}).filter(([k, v]) => ICON_NAMES.includes(k) && /^[a-f0-9]{18}$/.test(v)));
	const json = JSON.stringify(next);
	if (json === JSON.stringify(mine())) return;
	own = next;
	localStorage.setItem(KEY, json);
	dispatchEvent(new CustomEvent('icon-set'));
}
