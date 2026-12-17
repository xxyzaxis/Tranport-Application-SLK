import { h, icon, toast } from '../core/dom.js';
import { t, locale } from '../core/i18n.js';
import { store } from '../core/store.js';
import { pref, setPref } from '../core/prefs.js';
import { cfg } from '../core/remote.js';
import { section } from '../ui/components.js';
import { syncNow, syncStatus } from '../core/sync.js';

const WHAT = [['Favorites', 'Favorites'], ['Recent', 'SY_Recent'], ['Plan', 'PN_Plan'], ['Look', 'SY_Look'], ['Place', 'SY_Place'], ['Notify', 'Notifications'], ['Other', 'SY_Other']];
const MIRROR = [['Screens', 'SY_Screens', 'SY_ScreensSub'], ['Camera', 'SY_Camera'], ['Planner', 'Planner']];

function since(ms) {
	const s = Math.round((Date.now() - ms) / 1000);
	const f = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
	return s < 60 ? f.format(0, 'second') : s < 3600 ? f.format(-Math.floor(s / 60), 'minute') : f.format(-Math.floor(s / 3600), 'hour');
}

export function toggle(label, sub, on, set) {
	return h('label', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t(label)), sub ? h('span', { class: 't2' }, t(sub)) : null), h('input', { type: 'checkbox', class: 'tg', checked: on ? true : null, 'aria-label': t(label), onchange: (e) => set(e.target.checked) }));
}

// The state of syncing and what this device takes part in. Keeps itself up to date until stop() is called.
export function syncOptions() {
	const title = h('span', { class: 't1' });
	const sub = h('span', { class: 't2' });
	const button = h('button', { class: 'btn alt sm', type: 'button', onclick: () => syncNow().then(() => toast(t('SyncOn')), () => {}) }, t('SY_Now'));
	const mirrorBox = h('div');
	const status = () => {
		const s = syncStatus();
		const at = s.At || store.Get('sync')?.At;
		title.textContent = s.State === 'error' ? t(s.Error === 'too-large' ? 'SY_Big' : s.Error === 'offline' ? 'Offline' : 'SY_Err') : s.State === 'busy' && !at ? t('SY_Busy') : at ? t('SY_Last', { ago: since(at) }) : t('SyncOn');
		sub.textContent = s.Devices > 1 ? t('SY_Open', { n: s.Devices }) : t('SY_Alone');
		button.disabled = s.State === 'busy';
	};
	let mirrored;
	const mirror = () => {
		const on = !!pref('Mirror');
		if (on === mirrored) return;
		mirrored = on;
		mirrorBox.replaceChildren(...(cfg('MirrorOn') ? [section(t('Mirror'), h('div', null,
			toggle('Mirror', null, on, (v) => setPref('Mirror', v)),
			on ? MIRROR.map(([id, label, why]) => toggle(label, why, pref(`MirrorUse.${id}`), (v) => setPref(`MirrorUse.${id}`, v))) : null))] : []));
	};
	const el = h('div', null,
		h('div', { class: 'sw-row syncstate', role: 'status' }, icon('sync'), h('div', { class: 'main' }, title, sub), button),
		section(t('SY_What'), h('div', null, h('p', { class: 'muted acc-s' }, t('SY_WhatSub')), WHAT.map(([id, label]) => toggle(label, null, pref(`SyncUse.${id}`) !== false, (v) => setPref(`SyncUse.${id}`, v))))),
		mirrorBox);
	status();
	mirror();
	addEventListener('sync-status', status);
	const timer = setInterval(status, 15000);
	const off = store.On('settings', mirror);
	return { el, stop: () => {
		removeEventListener('sync-status', status);
		clearInterval(timer);
		off();
	} };
}
