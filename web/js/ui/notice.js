import { h, icon } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { activeNotices, closeNotice, noticeText, onNotices } from '../core/notices.js';
import { preview } from '../core/remote.js';

const small = matchMedia('(max-width:899px)');
const shown = new Map();
let box = null;
let all = false;

function card(n) {
	const { code, text } = noticeText(n.Texts);
	const body = /^https:\/\//.test(n.Url) ? h('a', { href: n.Url, target: '_blank', rel: 'noopener', lang: code }, text) : h('span', { lang: code }, text);
	return h('div', { class: `notice${n.Warn ? ' warn' : ''}` }, icon(n.Warn ? 'alert' : 'info'), body, h('button', { type: 'button', 'aria-label': t('Close'), onclick: () => closeNotice(n.Key) }, icon('close', 's')));
}

function draw() {
	const list = activeNotices();
	if (!list.length) {
		box?.remove();
		box = null;
		all = false;
		shown.clear();
		return;
	}
	const max = all ? list.length : small.matches ? 2 : 3;
	const next = list.slice(0, max).map((n) => {
		const sign = JSON.stringify([n.Key, n.Warn, n.Url, noticeText(n.Texts)]);
		if (!shown.has(sign)) shown.set(sign, card(n));
		return [sign, shown.get(sign)];
	});
	for (const k of [...shown.keys()]) if (!next.some(([s]) => s === k)) shown.delete(k);
	const rest = list.length - next.length;
	const more = rest > 0 ? h('button', { type: 'button', class: 'notice-more', 'aria-label': `${t('N_More')}: ${rest}`, onclick: () => {
		all = true;
		draw();
	} }, `+${rest}`) : null;
	if (!box) {
		box = h('div', { class: 'notices', role: 'status' });
		document.body.append(box);
	}
	const want = [...next.map(([, el]) => el), more].filter(Boolean);
	for (const el of [...box.children]) if (!want.includes(el)) el.remove();
	want.forEach((el, i) => box.children[i] !== el && box.insertBefore(el, box.children[i] ?? null));
}

export function startNotice() {
	if (preview) return;
	onNotices(draw);
	small.addEventListener('change', draw);
}
