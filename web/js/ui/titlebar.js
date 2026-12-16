import { h, icon, patch } from '../core/dom.js';
import { t } from '../core/i18n.js';

const invoke = (action) => (window.__TAURI__?.core?.invoke ?? window.__TAURI_INTERNALS__?.invoke)?.('win_bar', { action });

const glyph = (path) => {
	const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	s.setAttribute('viewBox', '0 0 10 10');
	s.setAttribute('aria-hidden', 'true');
	s.innerHTML = path;
	return s;
};
const MIN = '<path d="M0 5.5h10"/>';
const MAX = '<rect x=".5" y=".5" width="9" height="9" rx="1"/>';
const RESTORE = '<rect x=".5" y="2.5" width="7" height="7" rx="1"/><path d="M2.5 2.5v-1a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1"/>';
const CLOSE = '<path d="m.5.5 9 9M9.5.5l-9 9"/>';

// The Windows app has no system title bar: this one has the page's title, back and forward, and the window buttons.
export async function startTitleBar({ go, reload }) {
	if (!window.__SPOJE_BAR__ || document.getElementById('winbar')) return;
	const button = (cls, label, content, run) => h('button', { type: 'button', class: cls, 'aria-label': label, title: label, tabindex: '-1', onclick: run }, content);
	const back = button('wb', t('Back'), icon('back'), () => history.back());
	const forward = button('wb flip', t('W_Forward'), icon('back'), () => history.forward());
	const title = h('div', { class: 'wt' });
	const max = button('wc', t('W_Maximize'), glyph(MAX), () => invoke('max'));
	const bar = h('header', { id: 'winbar' },
		h('div', { class: 'wl' }, back, forward),
		title,
		h('div', { class: 'wr' },
			button('wb', t('Disruptions'), icon('alert'), () => go('disruptions/city')),
			button('wb', t('W_Reload'), icon('sync'), reload),
			h('span', { class: 'wd' }),
			button('wc', t('W_Minimize'), glyph(MIN), () => invoke('min')),
			max,
			button('wc x', t('W_Close'), glyph(CLOSE), () => invoke('close'))));
	bar.addEventListener('mousedown', (e) => {
		if (e.button || e.target.closest('button')) return;
		e.preventDefault();
		invoke(e.detail === 2 ? 'max' : 'drag');
	});
	document.body.prepend(bar);
	document.documentElement.classList.add('winbar');

	const sync = async () => {
		const big = await invoke('state');
		patch(max, glyph(big ? RESTORE : MAX));
		max.title = t(big ? 'W_Restore' : 'W_Maximize');
		max.setAttribute('aria-label', max.title);
	};
	let timer = 0;
	addEventListener('resize', () => {
		clearTimeout(timer);
		timer = setTimeout(sync, 60);
	});
	addEventListener('depth', (e) => {
		back.disabled = !e.detail.Back;
		forward.disabled = !e.detail.Forward;
	});
	back.disabled = true;
	forward.disabled = true;

	let shown = '';
	const name = () => {
		const head = document.querySelector('#view .top h1');
		const text = [...(head?.childNodes ?? [])].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').trim() || 'Spoje';
		const tab = document.querySelector('#tabs [aria-selected=true] svg');
		const badge = document.querySelector('#view .top .badge');
		const key = `${text}|${badge?.textContent ?? ''}|${tab?.innerHTML ?? ''}`;
		if (key === shown) return;
		shown = key;
		patch(title, badge ? badge.cloneNode(true) : tab?.cloneNode(true) ?? null, h('span', null, text));
		document.title = text === 'Spoje' ? 'Spoje' : `${text} · Spoje`;
	};
	let queued = 0;
	new MutationObserver(() => {
		queued ||= requestAnimationFrame(() => {
			queued = 0;
			name();
		});
	}).observe(document.getElementById('view'), { childList: true, subtree: true, characterData: true });
	name();
	await invoke('on');
	sync();
}
