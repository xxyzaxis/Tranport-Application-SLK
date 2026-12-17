import { store } from './store.js';
import { active } from './merge.js';
import { nowMs, nowSec } from './clock.js';

// The trip plan all devices of a person share: Now is the valid one, Or a second one made on another
// device at the same time, until the person says which of the two counts.

const phone = () => /Android|iPhone|iPad|Mobi/i.test(navigator.userAgent);
const id = () => crypto.getRandomValues(new Uint32Array(2)).join('-');
const device = (() => {
	let d = localStorage.getItem('sp.planby');
	if (!d) {
		d = id();
		try {
			localStorage.setItem('sp.planby', d);
		} catch {}
	}
	return d;
})();

const read = () => store.Get('plan') ?? {};
const good = (p) => (active(p, nowSec()) ? p : null);

export const currentPlan = () => good(read().Now) ?? good(read().Or);
export const isMine = (p) => p?.By?.D === device;

// Both plans when the person still has to choose, otherwise null.
export function rivals() {
	const { Now, Or } = read();
	return good(Now) && good(Or) ? [Now, Or] : null;
}

// How long a plan matters: until half an hour after its trip.
const endOf = (p) => (p.Trip ? p.Trip.Arrival + 1800 : (p.Time ?? nowSec()) + 7200);

// The trip without its drawn way, which every device works out by itself.
const light = (j) => (j ? { ...j, Legs: j.Legs.map(({ Way, ...l }) => l) } : null);

// The plans this one replaces on purpose. Only a plan that was not known when the new one was made
// can be its rival.
const before = (...list) => [...new Set(list.filter(Boolean).flatMap((p) => [p.Id, ...(p.Beat ?? [])]))].slice(0, 12);

// A new plan made here. It counts at once, also over an open question about two others.
export function newPlan(p) {
	const { Now, Or } = read();
	const plan = { ...p, Trip: light(p.Trip), Id: id(), Rev: nowMs(), By: { D: device, Phone: phone() }, Beat: before(Now, Or) };
	store.Set('plan', { Now: { ...plan, End: endOf(plan) }, Or: null });
	return plan.Id;
}

// The same plan, another trip of it opened.
export function pickTrip(planId, key, trip) {
	const { Now, Or } = read();
	if (Now?.Id !== planId || Or || (Now.Pick ?? '') === key) return;
	const plan = { ...Now, Pick: key, Trip: light(trip) ?? Now.Trip, Rev: nowMs() };
	store.Set('plan', { Now: { ...plan, End: endOf(plan) }, Or: null });
}

export function choosePlan(planId) {
	const { Now, Or } = read();
	const [win, lose] = Or?.Id === planId ? [Or, Now] : [Now, Or];
	if (win) store.Set('plan', { Now: { ...win, Rev: nowMs(), Beat: before(lose, win).filter((x) => x !== win.Id) }, Or: null });
}

export function dropPlan() {
	if (read().Now || read().Or) store.Set('plan', { Now: null, Or: null });
}
