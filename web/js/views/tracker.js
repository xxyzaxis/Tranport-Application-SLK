import { h, icon, patch } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { store } from '../core/store.js';
import { LiveTask } from '../core/live.js';
import { hm, nowSec, delayText } from '../core/format.js';
import { badge } from '../ui/components.js';
import { haptic } from '../core/haptic.js';

export function startTracker(go) {
	const el = document.getElementById('tracker');
	let task = null;

	function stop() {
		task?.Stop();
		task = null;
		el.hidden = true;
		patch(el);
	}

	const alerted = { Key: null, Arrive: false, Delay: 0, Ts: null };

	function start(tr, quiet = false) {
		stop();
		if (!tr) return;
		if (!quiet) haptic('select');
		el.hidden = false;
		task = new LiveTask(async (signal) => {
			const t0 = nowSec();
			let leg = null, trip = null, legIdx = 0;
			for (let i = 0; i < tr.Legs.length; i++) {
				const l = tr.Legs[i];
				const d = await api(`/api/trips/${encodeURIComponent(l.Provider)}/${encodeURIComponent(l.Trip)}`, { signal }).catch((e) => {
					// The timetable no longer has this trip.
					if (['trip', 'provider'].includes(e?.message)) store.Set('tracked', null);
					throw e;
				});
				const toStop = l.ToSeq !== null && l.ToSeq !== undefined ? d.Stops.find((s) => s.Seq === l.ToSeq) : d.Stops[d.Stops.length - 1];
				if ((toStop.PredArr ?? toStop.Arr) >= t0 - 60 || i === tr.Legs.length - 1) {
					leg = l; trip = d; legIdx = i;
					break;
				}
			}
			const stops = trip.Stops;
			const fromIdx = Math.max(0, leg.FromSeq !== null && leg.FromSeq !== undefined ? stops.findIndex((s) => s.Seq === leg.FromSeq) : 0);
			const toIdx = leg.ToSeq !== null && leg.ToSeq !== undefined ? stops.findIndex((s) => s.Seq === leg.ToSeq) : stops.length - 1;
			const target = stops[toIdx];
			const arr = target.PredArr ?? target.Arr;
			if (arr < t0 - 300 && legIdx === tr.Legs.length - 1) {
				store.Set('tracked', null);
				return 600;
			}
			let next = stops.findIndex((s, i) => i >= fromIdx && (s.PredArr ?? s.Arr) >= t0 - 15);
			if (next < 0) next = toIdx;
			const boarding = (stops[fromIdx].PredDep ?? stops[fromIdx].Dep) > t0;
			const total = (arr - (stops[fromIdx].PredDep ?? stops[fromIdx].Dep)) || 1;
			const progress = boarding ? 0 : Math.min(100, Math.max(0, (t0 - (stops[fromIdx].PredDep ?? stops[fromIdx].Dep)) / total * 100));
			const remaining = Math.max(0, toIdx - next);
			const delay = stops[next]?.Delay;
			const key = `${leg.Trip}|${toIdx}`;
			if (alerted.Key !== key) Object.assign(alerted, { Key: key, Arrive: false, Delay: delay ?? 0, Ts: null });
			if (!boarding && remaining <= 1 && !alerted.Arrive) {
				alerted.Arrive = true;
				haptic('arrive');
			} else if ((delay ?? 0) - alerted.Delay >= 180) {
				alerted.Delay = delay;
				haptic('important');
			} else if (trip.Vehicle?.Kind === 'live' && alerted.Ts && trip.Vehicle.Ts !== alerted.Ts) {
				haptic('tick');
			}
			alerted.Ts = trip.Vehicle?.Ts ?? alerted.Ts;
			const line1 = boarding
				? `${stops[fromIdx].Name} · ${hm(stops[fromIdx].PredDep ?? stops[fromIdx].Dep)}`
				: `${t('NextStop')}: ${stops[next].Name} · ${hm(stops[next].PredArr ?? stops[next].Arr)}`;
			const line2 = [`${target.Name} ${hm(arr)}`, `${t('StopsTitle')}: ${remaining}`, delay ? delayText(delay) : null, trip.Cancelled ? t('Cancelled') : null, tr.Legs.length > 1 ? `${legIdx + 1}/${tr.Legs.length}` : null].filter(Boolean).join(' · ');
			patch(el, h('button', { class: 'main', style: { textAlign: 'left' }, onclick: () => go(`trip/${leg.Provider}/${encodeURIComponent(leg.Trip)}${leg.FromSeq !== null && leg.FromSeq !== undefined ? '/' + leg.FromSeq : ''}`) },
				h('span', { class: 't1', style: { display: 'flex', gap: '8px', alignItems: 'center' } }, badge(trip.Line), line1),
				h('span', { class: 't2' }, line2),
				h('div', { class: 'bar' }, h('i', { style: { '--p': `${progress}%` } })),
			), h('button', { class: 'ib', 'aria-label': t('StopTracking'), onclick: () => store.Set('tracked', null) }, icon('close')));
			return trip.Refresh ?? 30;
		}, { interval: 30, min: 10 });
	}

	store.On('tracked', (v) => start(v));
	start(store.Get('tracked'), true);
}
