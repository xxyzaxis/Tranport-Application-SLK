import { store } from './store.js';
import { haptic } from './haptic.js';

let watchId = null;
let watchers = 0;
const subs = new Set();

const allowed = () => store.Get('settings').UseLocation !== false;

export function locationAllowed() {
	return allowed();
}

export function lastPosition() {
	if (!allowed()) return null;
	const p = store.Get('position');
	return p && Date.now() - p.At < 30 * 60000 ? p : null;
}

export async function permissionState() {
	try {
		const r = await navigator.permissions.query({ name: 'geolocation' });
		return r.state;
	} catch {
		return 'prompt';
	}
}

export function requestPosition({ timeout = 10000 } = {}) {
	return new Promise((resolve, reject) => {
		if (!allowed()) return reject(new Error('disabled'));
		if (!navigator.geolocation) return reject(new Error('unsupported'));
		navigator.geolocation.getCurrentPosition((pos) => {
			const p = { Lat: pos.coords.latitude, Lon: pos.coords.longitude, Acc: pos.coords.accuracy, At: Date.now() };
			store.Set('position', p);
			haptic('location');
			resolve(p);
		}, reject, { enableHighAccuracy: false, timeout, maximumAge: 60000 });
	});
}

export function watchPosition(fn) {
	subs.add(fn);
	watchers++;
	if (watchId === null && navigator.geolocation && allowed()) {
		watchId = navigator.geolocation.watchPosition((pos) => {
			const prev = store.Get('position');
			const p = { Lat: pos.coords.latitude, Lon: pos.coords.longitude, Acc: pos.coords.accuracy, At: Date.now() };
			store.Set('position', p);
			const moved = !prev || Math.abs(prev.Lat - p.Lat) + Math.abs(prev.Lon - p.Lon) > .0015;
			if (moved) haptic('location');
			for (const s of subs) s(p, moved);
		}, () => {}, { enableHighAccuracy: false, maximumAge: 30000, timeout: 20000 });
	}
	return () => {
		subs.delete(fn);
		watchers--;
		if (watchers <= 0 && watchId !== null) {
			navigator.geolocation.clearWatch(watchId);
			watchId = null;
			watchers = 0;
		}
	};
}
