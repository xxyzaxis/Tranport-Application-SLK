import { h, icon } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { dayLabel, hm } from '../core/format.js';
import { store } from '../core/store.js';
import { choosePlan, currentPlan, isMine, rivals } from '../core/plans.js';
import { leave } from './dialog.js';

let dialog = null;
let pill = null;
let pillTimer = 0;
let seen = '';
let later = '';

const who = (p) => (isMine(p) ? t('PN_Here') : t(p.By?.Phone ? 'PN_Phone' : 'PN_Computer'));
const way = (p) => `${p.From.Label} → ${p.To.Label}`;

function when(p) {
	const j = p.Trip;
	if (!j) return p.Time ? `${dayLabel(p.Time)} ${hm(p.Time)}`.trim() : t('LeaveNow');
	const lines = j.Legs.filter((l) => l.Kind === 'ride').map((l) => l.Line.Name).join(' → ');
	return [`${dayLabel(j.Departure)} ${hm(j.Departure)} – ${hm(j.Arrival)}`.trim(), lines].filter(Boolean).join(' · ');
}

function shut() {
	const d = dialog;
	dialog = null;
	if (d) leave(d);
}

// Two plans were made apart from each other. Every device asks; the first answer counts for all.
function ask(two) {
	const key = two.map((p) => p.Id).sort().join('|');
	if (dialog?.dataset.key === key || later === key) return;
	dialog?.remove();
	const card = (p) => h('button', { class: 'plancard', type: 'button', onclick: () => {
		shut();
		choosePlan(p.Id);
	} }, h('small', null, `${who(p)} · ${hm(Math.round(p.Rev / 1000))}`), h('b', null, way(p)), h('span', null, when(p)));
	const postpone = () => {
		later = key;
		shut();
	};
	const d = h('dialog', { class: 'dlg', 'data-key': key, 'aria-labelledby': 'plan-ask' }, h('div', { class: 'dlg-in' },
		h('h2', { id: 'plan-ask' }, t('PN_Which')), h('p', null, t('PN_WhichSub')),
		h('div', { class: 'plancards' }, two.map(card)), h('button', { class: 'lnk', type: 'button', onclick: postpone }, t('PN_Later'))));
	d.addEventListener('cancel', (e) => {
		e.preventDefault();
		postpone();
	});
	dialog = d;
	document.body.append(d);
	d.showModal();
}

function hidePill() {
	clearTimeout(pillTimer);
	pill?.remove();
	pill = null;
}

function offer(p, open) {
	hidePill();
	pill = h('div', { class: 'planpill', role: 'status' }, icon('route'),
		h('div', { class: 'main' }, h('b', null, t('PN_From', { device: who(p) })), h('span', null, way(p))),
		h('button', { class: 'btn sm', type: 'button', onclick: () => {
			hidePill();
			open();
		} }, t('PN_Open')),
		h('button', { class: 'ib', type: 'button', 'aria-label': t('Close'), onclick: hidePill }, icon('close', 's')));
	document.body.append(pill);
	pillTimer = setTimeout(hidePill, 15000);
}

// open: shows the planner. follow: whether this device mirrors the others and opens it by itself.
export function startPlans({ open, follow }) {
	const check = () => {
		const two = rivals();
		if (two) {
			hidePill();
			return ask(two);
		}
		shut();
		later = '';
		const p = currentPlan();
		if (!p) {
			seen = '';
			return hidePill();
		}
		if (p.Id === seen) return;
		seen = p.Id;
		if (isMine(p) || location.hash.startsWith('#planner')) return hidePill();
		if (follow()) open();
		else offer(p, open);
	};
	addEventListener('plan-ask', () => {
		later = '';
		check();
	});
	store.On('plan', check);
	// A plan this device already knew about is not news after a restart.
	seen = currentPlan()?.Id ?? '';
	check();
}
