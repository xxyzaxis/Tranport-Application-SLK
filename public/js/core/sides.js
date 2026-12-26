import { api } from './api.js';
import { nowSec } from './clock.js';

const DAYS = 7;
const KEEP = 600000;
const cache = new Map();

const dayKey = (offset) => Number(new Date((nowSec() + offset * 86400) * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' }).replaceAll('-', ''));

// A week of departures of a station. The next hours are not enough to know its sides: in the evening or
// on a weekend one of them may have no bus for a long time.
export function weekItems(ids) {
	const key = `${dayKey(0)}|${ids.join(',')}`;
	const hit = cache.get(key);
	if (hit && Date.now() - hit.At < KEEP) return hit.Items;
	const Items = Promise.allSettled(Array.from({ length: DAYS }, (_, i) => api('/api/timetable', { params: { stops: ids, date: dayKey(i) } }))).then((all) => {
		const good = all.filter((x) => x.status === 'fulfilled').map((x) => x.value);
		if (!good.length) throw new Error('offline');
		return good.flatMap((x) => x.Items).sort((a, b) => a.Time - b.Time);
	});
	Items.catch(() => cache.delete(key));
	if (cache.size > 3) cache.delete(cache.keys().next().value);
	cache.set(key, { At: Date.now(), Items });
	return Items;
}

// Every side of a station with its departures of the week, in an order that stays the same.
export async function stationSides(ids) {
	const sides = new Map();
	for (const d of await weekItems(ids)) {
		if (!d.Stop?.Id) continue;
		if (!sides.has(d.Stop.Id)) sides.set(d.Stop.Id, []);
		sides.get(d.Stop.Id).push(d);
	}
	return new Map([...sides.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])));
}

export const planned = (d) => ({ ...d, Id: `${d.Trip}:${d.Seq}`, Scheduled: d.Time, Predicted: null, Delay: null, Status: 'scheduled' });
