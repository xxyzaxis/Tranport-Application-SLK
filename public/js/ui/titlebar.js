import { h, icon, patch } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { store } from '../core/store.js';
import { api } from '../core/api.js';
import { provider, usableIds } from '../core/catalog.js';
import { nowSec, hm } from '../core/format.js';
import { THEMES } from '../core/design.js';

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

	// Search from anywhere: it opens the city tab and fills its search field.
	const input = h('input', { type: 'search', placeholder: t('W_Search'), 'aria-label': t('W_Search'), autocomplete: 'off', spellcheck: 'false' });
	const find = h('label', { class: 'wf' }, icon('search', 's'), input, h('kbd', null, 'Ctrl K'));
	const feed = (text) => {
		const field = document.querySelector('#view .searchbar input');
		if (!field) return false;
		field.value = text;
		field.dispatchEvent(new Event('input', { bubbles: true }));
		return true;
	};
	let typing = 0;
	input.addEventListener('input', () => {
		clearTimeout(typing);
		typing = setTimeout(async () => {
			if (!/^#?(city|trains|sad)?$/.test(location.hash)) go('city', { root: true });
			for (let i = 0; i < 20 && !feed(input.value); i++) await new Promise((r) => setTimeout(r, 50));
		}, 120);
	});
	input.addEventListener('keydown', (e) => {
		if (e.key === 'Enter') document.querySelector('#view .row')?.click();
		if (e.key !== 'Escape' && e.key !== 'Enter') return;
		input.value = '';
		if (e.key === 'Escape') feed('');
		input.blur();
	});
	addEventListener('keydown', (e) => {
		if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return;
		e.preventDefault();
		input.focus();
		input.select();
	});

	// Whether the app reaches its data, with the time timetables are read in.
	const dot = h('i');
	const word = h('span');
	const clock = h('b');
	const state = h('div', { class: 'ws' }, dot, word, clock);
	let trouble = '';
	const status = () => {
		const off = !navigator.onLine || trouble === 'offline';
		state.className = `ws ${off ? 'off' : trouble ? 'bad' : ''}`.trim();
		word.textContent = t(off ? 'Offline' : trouble ? `Net_${trouble}` : 'W_Online');
		clock.textContent = hm(Math.floor(nowSec()));
	};
	addEventListener('net', (e) => {
		trouble = e.detail ?? '';
		status();
	});
	addEventListener('online', status);
	addEventListener('offline', status);
	const tick = () => {
		status();
		setTimeout(tick, 60000 - (Date.now() % 60000) + 50);
	};
	tick();

	const count = h('em');
	const warn = button('wb wn', t('Disruptions'), [icon('alert'), count], () => go('disruptions/city'));
	const alerts = async () => {
		if (document.hidden) return;
		const ids = usableIds('city').filter((id) => provider(id)?.Capabilities.Alerts);
		const r = ids.length ? await api('/api/disruptions', { ttl: 120000, params: { providers: ids } }).catch(() => null) : null;
		const n = r?.Items?.length ?? 0;
		count.textContent = n > 99 ? '99+' : n || '';
		warn.classList.toggle('on', n > 0);
	};
	setTimeout(alerts, 6000);
	setInterval(alerts, 300000);

	const isDark = () => THEMES.find((x) => x.Id === document.documentElement.dataset.theme)?.Dark ?? matchMedia('(prefers-color-scheme: dark)').matches;
	const shade = button('wb', t('Theme'), icon('sun'), () => store.Update('settings', (x) => { x.Theme = isDark() ? 'light' : 'dark'; }));
	const drawShade = () => patch(shade, icon(isDark() ? 'sun' : 'moon'));
	store.On('settings', () => setTimeout(drawShade));
	drawShade();

	const bar = h('header', { id: 'winbar' },
		h('div', { class: 'wl' }, back, forward, title),
		find,
		h('div', { class: 'wr' }, state, warn, shade,
			button('wb', t('W_Reload'), icon('sync'), reload),
			h('span', { class: 'wd' }),
			button('wc', t('W_Minimize'), glyph(MIN), () => invoke('min')),
			max,
			button('wc x', t('W_Close'), glyph(CLOSE), () => invoke('close'))));
	bar.addEventListener('mousedown', (e) => {
		if (e.button || e.target.closest('button,label')) return;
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
