import { nowMs, nowSec } from './clock.js';
import { cfg } from './remote.js';

export const LIVE_MAX_AGE = 150;

export function remainingSec(at) {
	return Math.max(0, Math.ceil((at * 1000 - nowMs()) / 1000));
}

export function liveFresh(status, predicted, liveAt, now = nowSec()) {
	return status === 'live' && !!predicted && (!liveAt || now - liveAt <= LIVE_MAX_AGE);
}

export function resolve(d, now = nowSec()) {
	const cancelled = d.Status === 'cancelled' || d.Status === 'skipped';
	const live = !cancelled && liveFresh(d.Status, d.Predicted, d.LiveAt, now);
	return {
		At: live ? d.Predicted : d.Scheduled,
		Scheduled: d.Scheduled,
		Live: live,
		Status: cancelled ? d.Status : live ? 'live' : 'scheduled',
		Delay: live ? d.Delay ?? d.Predicted - d.Scheduled : null,
		LiveUntil: live && d.LiveAt ? d.LiveAt + LIVE_MAX_AGE : null,
	};
}

export function goneAt(d) {
	const r = resolve(d);
	const late = cfg('GraceScheduled');
	if (r.Live) return Math.max(r.At + cfg('GraceLive'), d.Scheduled + late);
	return r.At + late;
}

export function expired(d, now = nowSec()) {
	return now > goneAt(d);
}

export function stopTimes(s, now = nowSec()) {
	const live = s.Status === 'live' && (!s.LiveAt || now - s.LiveAt <= LIVE_MAX_AGE);
	return { Arr: live ? s.PredArr ?? s.Arr : s.Arr, Dep: live ? s.PredDep ?? s.Dep : s.Dep, Live: live, Delay: live ? s.Delay : null };
}

export function current(items, now = nowSec()) {
	return items.filter((d) => !expired(d, now)).map((d) => {
		const r = resolve(d, now);
		return r.Live || d.Status !== 'live' ? d : { ...d, Predicted: null, Delay: null, Status: 'scheduled', LiveAt: null };
	});
}
