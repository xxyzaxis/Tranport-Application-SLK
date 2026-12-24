import { t, lang, locale } from './i18n.js';
import { store } from './store.js';
import { nowSec } from './clock.js';
import { remainingSec } from './arrival.js';

export { nowSec };

export function countdown(sec) {
	const r = remainingSec(sec);
	return r >= 60 ? `${Math.floor(r / 60)} ${t('Min')}` : `<1 ${t('Min')}`;
}

export function hm(sec) {
	if (!sec) return '';
	const h12 = store.Get('settings').Clock === '12';
	return new Date(sec * 1000).toLocaleTimeString(h12 ? 'en-US' : locale(), { hour: h12 ? 'numeric' : '2-digit', minute: '2-digit', hourCycle: h12 ? 'h12' : 'h23', timeZone: 'Europe/Bratislava' });
}

export function hourLabel(hr) {
	if (store.Get('settings').Clock !== '12') return String(hr);
	return `${hr % 12 || 12} ${hr < 12 ? 'AM' : 'PM'}`;
}

export function dayLabel(sec) {
	const d = new Date(sec * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' });
	const today = new Date(nowSec() * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' });
	const tomorrow = new Date((nowSec() + 86400) * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' });
	if (d === today) return '';
	if (d === tomorrow) return t('Tomorrow');
	return new Date(sec * 1000).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'Europe/Bratislava' });
}

export function until(sec) {
	if (store.Get('settings').TimeFormat === 'clock' || remainingSec(sec) >= 3600) return hm(sec);
	return countdown(sec);
}

export function duration(sec) {
	const m = Math.round(sec / 60);
	if (m < 1) return `<1 ${t('Min')}`;
	if (m < 60) return `${m} ${t('Min')}`;
	return `${Math.floor(m / 60)} ${t('Hour')} ${String(m % 60).padStart(2, '0')} ${t('Min')}`;
}

export function dist(m) {
	const [M, KM] = ['uk', 'ru'].includes(lang()) ? ['м', 'км'] : ['m', 'km'];
	if (m < 950) return `${Math.round(m / 10) * 10} ${M}`;
	return `${(m / 1000).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${KM}`;
}

export function ago(sec) {
	const s = Math.max(0, nowSec() - sec);
	if (s < 60) return `${s} s`;
	if (s < 3600) return `${Math.floor(s / 60)} ${t('Min')}`;
	return `${Math.floor(s / 3600)} ${t('Hour')}`;
}

export function delayText(sec) {
	if (sec === null || sec === undefined) return '';
	const m = Math.round(sec / 60);
	if (m === 0) return t('OnTime');
	return m > 0 ? t('DelayMin', { n: m }) : t('EarlyMin', { n: -m });
}

export function dateLabel(key) {
	const s = String(key);
	return new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), 12)).toLocaleDateString(locale(), { day: 'numeric', month: 'numeric', year: 'numeric' });
}

export function walkMin(m) {
	return Math.max(1, Math.round(m / 1.3 / 60));
}
