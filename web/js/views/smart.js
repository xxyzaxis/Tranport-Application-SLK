import { h, icon, patch } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { ask, worthAsking } from '../core/ask.js';
import { provider } from '../core/catalog.js';
import { lastPosition } from '../core/location.js';
import { dayLabel, hm } from '../core/format.js';
import { badge, placeRow, section } from '../ui/components.js';
import { byNote } from '../ui/voice.js';

const row = (ic, title, sub, run) => h('button', { class: 'row', type: 'button', onclick: run }, h('span', { class: 'ico' }, icon(ic)), h('div', { class: 'main' }, h('span', { class: 't1' }, title), sub ? h('span', { class: 't2' }, sub) : null), icon('chev', 's'));

// The box above the normal results. It stays empty unless AI found something that can be opened.
export function smartBox({ go, openPlace }) {
	const el = h('div', { class: 'smart' });
	let ctl = null;
	let timer = 0;

	function clear() {
		clearTimeout(timer);
		ctl?.abort();
		patch(el);
	}

	async function plan(route) {
		await import('./planner.js');
		const pos = route.From ? null : lastPosition();
		const From = route.From ?? (pos ? { Label: t('CurrentLocation'), Spec: `${pos.Lat.toFixed(5)},${pos.Lon.toFixed(5)}`, Lat: pos.Lat, Lon: pos.Lon } : null);
		dispatchEvent(new CustomEvent('mirror-plan', { detail: { From, To: route.To, Time: route.Time, Own: true } }));
		go('planner');
	}

	// shown: the stops the normal search already lists.
	function run(q, found, shown = []) {
		clear();
		if (!worthAsking(q, found)) return;
		timer = setTimeout(async () => {
			ctl = new AbortController();
			const { signal } = ctl;
			if (!found) patch(el, h('div', { class: 'muted smart-w', role: 'status' }, t('AI_Wait')));
			const { ITEMS, CATEGORIES } = await import('./settings-items.js');
			const r = await ask(q, { signal, settings: ITEMS.filter((i) => i.Kind !== 'note').map((i) => i.Id) });
			if (signal.aborted) return;
			if (!r) return patch(el);
			const places = r.Places.filter((p) => !shown.includes(p.Stops.join()));
			const item = ITEMS.find((i) => i.Id === r.Setting);
			const rows = [
				r.Route ? row('route', `${r.Route.From?.Label ?? t('CurrentLocation')} → ${r.Route.To.Label}`, [t(r.Route.Vague ? 'V_When' : r.Route.Sure ? 'AI_Plan' : 'V_Check'), r.Route.By ? byNote(r.Route.By) : r.Route.Time ? `${dayLabel(r.Route.Time)} ${hm(r.Route.Time)}`.trim() : ''].filter(Boolean).join(' · '), () => plan(r.Route)) : null,
				...r.Lines.map((l) => h('button', { class: 'row', type: 'button', onclick: () => go(`line/${l.Provider}/${encodeURIComponent(l.Id)}`) }, badge(l, 'big'), h('div', { class: 'main' }, h('span', { class: 't1' }, l.Destinations.join(' ↔ ') || l.Long), h('span', { class: 't2' }, provider(l.Provider)?.Short ?? '')), icon('chev', 's'))),
				...places.map((p) => placeRow(p, () => openPlace(p), { departures: false })),
				item ? row('gear', t(item.Label), t(CATEGORIES.find((c) => c.Id === item.Cat).Label), () => go(`settings/${item.Cat}/${item.Id}`)) : null,
			].filter(Boolean);
			patch(el, rows.length ? section(t('AI_Title'), h('div', null, rows)) : null);
		}, 500);
	}

	return { el, run, clear };
}
