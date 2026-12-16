import { h, icon, patch } from '../core/dom.js';
import { lang, t } from '../core/i18n.js';
import { cfg, onRemote, preview } from '../core/remote.js';
import { store } from '../core/store.js';

let el = null;

function draw() {
	const sk = cfg('NoticeSk').trim(), en = cfg('NoticeEn').trim();
	const body = ['sk', 'cs'].includes(lang()) ? sk || en : en || sk;
	const url = /^https:\/\//.test(cfg('NoticeUrl')) ? cfg('NoticeUrl') : '';
	const id = `${body}|${url}`;
	if (!cfg('NoticeOn') || !body || (!preview && localStorage.getItem('sp.notice') === id)) {
		el?.remove();
		el = null;
		return;
	}
	if (!el) {
		el = h('div', { role: 'status' });
		document.body.append(el);
	}
	el.className = `notice${cfg('NoticeWarn') ? ' warn' : ''}`;
	const label = url ? h('a', { href: url, target: '_blank', rel: 'noopener' }, body) : h('span', null, body);
	patch(el, icon(cfg('NoticeWarn') ? 'alert' : 'info'), label, h('button', { type: 'button', 'aria-label': t('Close'), onclick: () => {
		if (!preview) localStorage.setItem('sp.notice', id);
		el?.remove();
		el = null;
	} }, icon('close', 's')));
}

export function startNotice() {
	onRemote(draw);
	store.On('settings', draw);
}
