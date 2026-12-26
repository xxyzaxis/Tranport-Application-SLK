import { store } from './store.js';
import { onClock } from './clock.js';
import { cfg } from './remote.js';

const tasks = new Set();
const SOON = 15;
const GRACE = 2500;
let pushedAt = 0;

function factor() {
	const r = store.Get('settings').Refresh;
	return (r === 'saver' ? cfg('SaverScale') : r === 'fast' ? cfg('FastScale') : 1) * cfg('PollScale');
}

export class LiveTask {
	constructor(run, { interval = 30, min = 5, immediate = true } = {}) {
		this.Run = run;
		this.Interval = interval;
		this.Min = min;
		this.Timer = 0;
		this.Controller = null;
		this.Stopped = false;
		this.Failures = 0;
		this.LastRun = 0;
		this.LastWall = 0;
		tasks.add(this);
		if (immediate) this.Tick();
		else this.Schedule();
	}

	async Tick() {
		if (this.Stopped) return;
		clearTimeout(this.Timer);
		if (document.visibilityState === 'hidden') return;
		this.Controller?.abort();
		const c = this.Controller = new AbortController();
		this.LastRun = performance.now();
		this.LastWall = Date.now();
		try {
			const next = await this.Run(c.signal);
			if (typeof next === 'number' && next > 0) this.Interval = next;
			this.Failures = 0;
		} catch (e) {
			if (e?.name === 'AbortError') return;
			this.Failures++;
		}
		if (c === this.Controller) this.Controller = null;
		this.Schedule();
	}

	Schedule() {
		if (this.Stopped) return;
		clearTimeout(this.Timer);
		const backoff = Math.min(8, 2 ** this.Failures);
		const ms = Math.max(this.Min, this.Interval * factor() * (this.Failures ? backoff : 1)) * 1000;
		// While buses are pushed, the next push comes about now and brings newer ones than asking first.
		const wait = this.Interval <= SOON && Date.now() - pushedAt < 12000 ? GRACE : 0;
		this.Timer = setTimeout(() => this.Tick(), ms + wait);
	}

	Now() {
		this.Tick();
	}

	Age() {
		return Math.max(performance.now() - this.LastRun, Math.abs(Date.now() - this.LastWall));
	}

	Stop() {
		this.Stopped = true;
		clearTimeout(this.Timer);
		this.Controller?.abort();
		tasks.delete(this);
	}
}

document.addEventListener('visibilitychange', () => {
	for (const t of tasks) {
		if (document.visibilityState === 'hidden') {
			clearTimeout(t.Timer);
			t.Controller?.abort();
		} else if (t.Age() > t.Interval * 1000 * factor() * .8) {
			t.Tick();
		} else {
			t.Schedule();
		}
	}
});

// New positions are on the device: everything that shows them is drawn now, not at its next turn.
addEventListener('live-push', () => {
	pushedAt = Date.now();
	if (document.visibilityState === 'hidden') return;
	for (const t of tasks) if (t.Interval <= SOON && !t.Controller && t.Age() > Math.min(t.Interval * factor(), SOON) * 700) t.Tick();
});

onClock((reason) => {
	if (document.visibilityState === 'hidden') return;
	for (const t of tasks) {
		if (reason === 'clock' || t.Age() > Math.min(t.Interval * 1000 * factor() * .8, 20000)) t.Tick();
	}
});

export function activeTaskCount() {
	return tasks.size;
}
