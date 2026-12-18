import { nowMs, onClock } from './clock.js';
import { lang } from './i18n.js';
import { store } from './store.js';

const CACHE = 'sp.notices';
const CLOSED = 'sp.noticesclosed';
const KIN = { sk: ['cs'], cs: ['sk'] };

const load = (key) => {
	try {
		const v = JSON.parse(localStorage.getItem(key) ?? '[]');
		return Array.isArray(v) ? v : [];
	} catch {
		return [];
	}
};
const keep = (key, v) => {
	try {
		localStorage.setItem(key, JSON.stringify(v));
	} catch {}
};

let list = load(CACHE);
let closed = load(CLOSED);
let timer = 0;

const tell = () => dispatchEvent(new CustomEvent('notices'));

export function applyNotices(next) {
	if (!Array.isArray(next)) return;
	const good = next.filter((n) => n && typeof n.Key === 'string' && n.Texts && typeof n.Texts === 'object');
	if (JSON.stringify(good) === JSON.stringify(list)) return;
	list = good;
	keep(CACHE, list);
	const mine = closed.filter((k) => list.some((n) => n.Key === k));
	if (mine.length !== closed.length) keep(CLOSED, closed = mine);
	tell();
}

export function closeNotice(key) {
	closed = [...closed.filter((k) => k !== key), key];
	keep(CLOSED, closed);
	tell();
}

export function noticeText(texts, own = store.Get('settings').Lang ? lang() : '', device = navigator.languages ?? [navigator.language]) {
	const codes = (own ? [own] : device.map((l) => String(l).toLowerCase().split('-')[0])).map((l) => (l === 'no' ? 'nb' : l));
	const order = [...codes.flatMap((l) => [l, ...(KIN[l] ?? [])]), lang(), 'en', 'sk', ...Object.keys(texts)];
	const code = order.find((l) => texts[l]);
	return { code, text: texts[code] ?? '' };
}

export function activeNotices() {
	const now = nowMs();
	const live = list.filter((n) => !n.Until || n.Until > now);
	clearTimeout(timer);
	const ends = live.map((n) => n.Until).filter(Boolean);
	if (ends.length) timer = setTimeout(tell, Math.min(3600000, Math.min(...ends) - now + 50));
	return live.filter((n) => !closed.includes(n.Key)).sort((a, b) => b.Warn - a.Warn || b.From - a.From);
}

export function onNotices(fn) {
	addEventListener('notices', fn);
	store.On('settings', fn);
	onClock(fn);
	fn();
}
