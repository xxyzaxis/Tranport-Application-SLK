import { store } from './store.js';

const PATTERNS = {
	tick: 12,
	location: [18],
	select: 10,
	important: [40, 60, 40],
	arrive: [80, 80, 80, 80, 160],
};

let last = 0;

export function haptic(kind = 'tick') {
	if (!('vibrate' in navigator) || store.Get('settings').Vibrate === false) return;
	if (document.visibilityState !== 'visible') return;
	// Browsers refuse to vibrate before the person has touched the page; asking anyway only logs an error.
	if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
	const now = Date.now();
	if (kind === 'tick' && now - last < 2500) return;
	last = now;
	try {
		navigator.vibrate(PATTERNS[kind] ?? PATTERNS.tick);
	} catch {}
}
