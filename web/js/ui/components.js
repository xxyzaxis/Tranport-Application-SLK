import { cfg } from '../core/remote.js';
import { leave } from './dialog.js';
import { h, icon, patch, motionOk } from '../core/dom.js';
import { modern, THEMES } from '../core/design.js';
import { t, locale } from '../core/i18n.js';
import { hm, until, delayText, dist, dayLabel, nowSec, ago, dateLabel } from '../core/format.js';
import { getCatalog } from '../core/catalog.js';
import { colorOfLine } from './map.js';
import { resolve, goneAt } from '../core/arrival.js';
import { onClock } from '../core/clock.js';
import { pref } from '../core/prefs.js';
import { signUrl } from '../core/signs.js';

let tipEl = null;
let tipTimer = 0;

function hideTip() {
	clearTimeout(tipTimer);
	if (tipEl) tipEl.hidden = true;
}

function showTip(el) {
	const text = el.dataset.tip;
	if (!text) return;
	if (!tipEl) {
		tipEl = h('div', { class: 'tip', role: 'tooltip' });
		document.body.append(tipEl);
	}
	tipEl.textContent = text;
	tipEl.hidden = false;
	const r = el.getBoundingClientRect();
	const w = tipEl.offsetWidth, ht = tipEl.offsetHeight;
	const left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2));
	const above = r.top - ht - 8;
	tipEl.style.left = `${left}px`;
	tipEl.style.top = `${above >= 8 ? above : r.bottom + 8}px`;
}

document.addEventListener('pointerover', (e) => {
	const el = e.target.closest?.('[data-tip]');
	if (el && e.pointerType === 'mouse') showTip(el);
});
document.addEventListener('pointerout', (e) => {
	if (e.pointerType === 'mouse' && e.target.closest?.('[data-tip]')) hideTip();
});
document.addEventListener('pointerdown', (e) => {
	const el = e.target.closest?.('[data-tip]');
	if (el && e.pointerType !== 'mouse') {
		showTip(el);
		clearTimeout(tipTimer);
		tipTimer = setTimeout(hideTip, 2600);
	} else if (!el) {
		hideTip();
	}
}, true);
document.addEventListener('focusin', (e) => {
	const el = e.target.closest?.('[data-tip]');
	if (el) showTip(el);
	else hideTip();
});
addEventListener('scroll', hideTip, true);

document.addEventListener('wheel', (e) => {
	const row = e.target.closest?.('.chips');
	if (!row || row.scrollWidth <= row.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
	const before = row.scrollLeft;
	row.scrollLeft += e.deltaY;
	if (row.scrollLeft !== before) e.preventDefault();
}, { passive: false });

// A row of directions that does not fit moves slowly from side to side, like a departure sign,
// until someone points at it, touches it or scrolls it.
export function ticker(row) {
	if (!modern || !motionOk()) return row;
	const mouse = matchMedia('(hover: hover)').matches;
	let pos = row.scrollLeft;
	let dir = 1;
	let last = 0;
	let seen = false;
	let tries = 0;
	let until = performance.now() + 1500;
	const wait = (ms) => { until = performance.now() + ms; };
	for (const ev of ['pointerdown', 'touchstart', 'touchmove', 'wheel', 'keydown']) row.addEventListener(ev, () => wait(4000), { passive: true });
	const later = (ms) => setTimeout(() => requestAnimationFrame(step), ms);
	function step(now) {
		if (!row.isConnected) return seen || ++tries > 20 ? null : later(100);
		seen = true;
		if (document.hidden || document.documentElement.classList.contains('idle')) return later(1000);
		if (Math.abs(row.scrollLeft - pos) > 3) {
			pos = row.scrollLeft;
			wait(4000);
		}
		const max = row.scrollWidth - row.clientWidth;
		if (max < 4) return later(1500);
		if ((mouse && row.matches(':hover')) || row.querySelector(':focus-visible')) wait(1200);
		if (now < until) {
			last = 0;
			if (row.matches(':hover')) for (const c of row.children) c.style.translate = '';
			return later(Math.min(500, until - now));
		}
		pos += dir * 26 * (last ? Math.min(60, now - last) / 1000 : 0);
		last = now;
		if (dir > 0 ? pos >= max : pos <= 0) {
			pos = Math.max(0, Math.min(max, pos));
			// Once there and back, then it rests: a row that never stops would keep the processor busy.
			wait(dir > 0 ? 1200 : 30000);
			dir = -dir;
		}
		const whole = Math.floor(pos);
		row.scrollLeft = whole;
		for (const c of row.children) c.style.translate = `${whole - pos}px 0`;
		later(25);
	}
	later(0);
	return row;
}

let drag = null;
document.addEventListener('pointerdown', (e) => {
	const row = e.target.closest?.('.chips');
	if (!row || e.pointerType !== 'mouse' || e.button !== 0 || row.scrollWidth <= row.clientWidth) return;
	drag = { row, x: e.clientX, left: row.scrollLeft, moved: false };
});
document.addEventListener('pointermove', (e) => {
	if (!drag) return;
	const dx = e.clientX - drag.x;
	if (!drag.moved && Math.abs(dx) > 5) {
		drag.moved = true;
		drag.row.classList.add('dragging');
	}
	if (drag.moved) drag.row.scrollLeft = drag.left - dx;
});
document.addEventListener('pointerup', () => {
	if (!drag) return;
	const d = drag;
	drag = null;
	if (d.moved) {
		d.row.classList.remove('dragging');
		const stop = (ev) => {
			ev.stopPropagation();
			ev.preventDefault();
		};
		d.row.addEventListener('click', stop, { capture: true, once: true });
		setTimeout(() => d.row.removeEventListener('click', stop, { capture: true }), 50);
	}
});

export function tip(text) {
	return { 'data-tip': text, 'aria-label': text };
}

export function lineTip(line) {
	const mode = t(`Mode_${line.Mode ?? 'bus'}`);
	return line.Mode === 'train' ? `${line.Name} · ${mode}` : `${t('Line')} ${line.Name} · ${mode}`;
}

export function lineColor(line) {
	const generic = (getCatalog()?.Providers ?? []).some((p) => p.Color && p.Color.toLowerCase() === String(line.Color ?? '').toLowerCase());
	return colorOfLine(line.Mode, generic ? null : line.Color, null, line.Name);
}

function light(hex) {
	const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
	if (!m) return null;
	const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16) / 255).map((x) => (x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4));
	return .2126 * r + .7152 * g + .0722 * b;
}

// How well two colors can be told apart, 1 to 21. A color that is not plain hex counts as fine.
function contrast(a, b) {
	const [x, y] = [light(a), light(b)];
	return x === null || y === null ? 21 : (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}

export function badge(line, cls = '') {
	if (!line) return null;
	const generic = (getCatalog()?.Providers ?? []).some((p) => p.Color && p.Color.toLowerCase() === String(line.Color ?? '').toLowerCase());
	const color = lineColor(line);
	const own = generic || !line.TextColor ? '#ffffff' : line.TextColor;
	return h('span', { class: `badge ${cls}`.trim(), 'data-tip': lineTip(line), style: { '--c': color, '--tc': contrast(color, own) < 3.2 ? (contrast(color, '#ffffff') > contrast(color, '#14161b') ? '#ffffff' : '#14161b') : own } }, line.Name);
}

export function modeIcons(modes, cls = 's') {
	return (modes ?? []).slice(0, 3).map((m) => icon(m, cls));
}

export function countdownEl(d, cls = 'min') {
	scheduleTimes();
	if (d.Status === 'cancelled' || d.Status === 'skipped') return h('span', { class: `${cls} cancel` }, hm(d.Scheduled));
	const r = resolve(d);
	return h('span', { class: `${cls} ${r.Live ? 'live' : ''}`.trim(), 'data-due': r.At, 'data-sched': d.Scheduled, 'data-live-until': r.LiveUntil ?? null }, until(r.At));
}

export function depTime(d) {
	return countdownEl(d);
}

export function depSub(d) {
	const r = resolve(d);
	const late = r.Live && r.Delay !== null && Math.abs(r.Delay) >= 60;
	return h('span', { class: 'tm' },
		late ? h('s', null, hm(d.Scheduled)) : null,
		hm(r.At),
		dayLabel(r.At) ? ` ${dayLabel(r.At)}` : '',
	);
}

export function delayTag(d) {
	if (d.Status === 'cancelled') return h('span', { class: 'tag cancel' }, t('Cancelled'));
	if (d.Status === 'skipped') return h('span', { class: 'tag cancel' }, t('Skipped'));
	const r = resolve(d);
	if (!r.Live || r.Delay === null || r.Delay === undefined || !pref('Dep.ShowDelay')) return null;
	const m = Math.round(r.Delay / 60);
	if (m === 0) return null;
	return h('span', { class: `dl ${m < 0 ? 'ok' : m >= 5 ? 'bad' : ''}` }, icon('timer', 's'), delayText(r.Delay));
}

function operatorName(d) {
	return (getCatalog()?.Providers ?? []).find((p) => p.Id === d.Provider)?.Short ?? '';
}

export function departureRow(d, onClick, { showStop = false, showOperator = false, fav = null } = {}) {
	const star = fav ? h('span', { class: 'favbtn', role: 'button', tabindex: '0', title: t('Removed'), 'aria-label': t('Favorites'), onclick: (e) => { e.stopPropagation(); fav(); }, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); fav(); } } }, icon('star', 's')) : null;
	const live = resolve(d).Live;
	if (!pref('Dep.HighlightFav')) fav = null;
	const showVia = pref('Dep.ShowVia');
	const showPlatform = pref('Dep.ShowPlatform');
	return h('button', { class: `row dep ${fav ? 'isfav' : ''}`.trim(), onclick: onClick, 'data-gone': goneAt(d), 'data-gone-sched': d.Scheduled + cfg('GraceScheduled') },
		star,
		badge(d.Line, 'big'),
		h('div', { class: 'main' },
			h('span', { class: 't1' }, d.Headsign || ''),
			h('span', { class: 't2' },
				live ? h('span', { class: 'livedot', title: t('Live'), 'aria-label': t('Live'), role: 'img' }) : null,
				d.Line?.Mode === 'train' && d.Number && !String(d.Line.Name).includes(d.Number) ? h('span', null, `${t('TrainNo')} ${d.Number}`) : null,
				d.Via && showVia ? h('span', { class: 'via' }, t('Via', { name: d.Via })) : null,
				d.Stop?.Platform && showPlatform ? h('span', null, `${t('Platform')} ${d.Stop.Platform}`) : null,
				showStop && d.Stop?.Name ? h('span', null, d.Stop.Name) : null,
				showOperator ? h('span', null, operatorName(d)) : null,
			),
		),
		h('span', { class: `end ${d.Risk ? 'risk' : ''}`.trim() }, d.Risk ? h('span', { class: 'risk-time' }, h('img', { class: 'risk-sign', src: signUrl('warn'), alt: '', title: t('Tr_risk', { name: d.Risk }) }), depTime(d)) : depTime(d), depSub(d), delayTag(d)),
	);
}

export function highlight(text, query) {
	const q = String(query ?? '').trim();
	if (!q) return text;
	const fold = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
	const i = fold(text).indexOf(fold(q));
	if (i < 0) return text;
	return [text.slice(0, i), h('mark', null, text.slice(i, i + q.length)), text.slice(i + q.length)];
}

export function placeIcon(modes = []) {
	const m = modes.includes('train') ? 'train' : modes.includes('tram') ? 'tram' : modes.includes('trolleybus') ? 'trolleybus' : modes.includes('metro') ? 'metro' : 'bus';
	return h('span', { class: `ico ${m === 'train' ? 'train' : ''}`.trim() }, icon(m));
}

export function searchField({ placeholder, label, onInput, value = '' }) {
	const input = h('input', { type: 'search', placeholder, enterkeyhint: 'search', 'aria-label': label ?? placeholder, autocomplete: 'off', value });
	const clr = h('button', { type: 'button', class: 'clr', 'aria-label': t('Remove'), hidden: !value ? true : null, onclick: () => {
		input.value = '';
		clr.hidden = true;
		onInput?.('');
		input.focus();
	} }, icon('clear', 's'));
	input.addEventListener('input', () => {
		clr.hidden = !input.value;
		onInput?.(input.value);
	});
	const el = h('label', { class: 'search' }, icon('search'), input, clr);
	return { el, input };
}

export function favCard(p, onClick) {
	const deps = (p.Departures ?? []).slice(0, Math.max(1, cfg('FavDepartures') - 1));
	return h('button', { class: 'fcard', onclick: onClick },
		h('span', { class: 'fn' }, icon('star', 's'), h('span', null, p.Name)),
		deps.length ? deps.map((d) => h('span', { class: 'fd', 'data-gone': goneAt(d), 'data-gone-sched': d.Scheduled + cfg('GraceScheduled') }, badge(d.Line), h('span', { class: 'h' }, d.Headsign), d.Status === 'cancelled' ? h('span', { class: 'm' }, '×') : countdownEl(d, 'm'))) : h('span', { class: 'fe' }, t('NoDepartures')),
	);
}

// A favorite stop with its next departures, one per line.
export function favStop(p, onClick) {
	const deps = (p.Departures ?? []).slice(0, cfg('FavDepartures'));
	return h('button', { class: 'row favstop', onclick: onClick },
		h('span', { class: 'ico' }, icon('star')),
		h('div', { class: 'main' },
			h('span', { class: 't1' }, p.Name),
			p.Dir ? h('span', { class: 't2' }, p.Dir) : null,
			deps.length ? deps.map((d) => h('span', { class: 'fdep', 'data-gone': goneAt(d), 'data-gone-sched': d.Scheduled + cfg('GraceScheduled') }, badge(d.Line), h('span', { class: 'fto' }, d.Headsign), d.Status === 'cancelled' ? h('span', { class: 'm cancel' }, t('Cancelled')) : countdownEl(d, 'm'))) : h('span', { class: 't2' }, t('NoDepartures')),
		),
	);
}

export function alertCard(count, lines, onClick) {
	return h('button', { class: 'alertcard', onclick: onClick },
		h('span', { class: 'ai' }, icon('alert')),
		h('span', { class: 'main' }, h('b', null, `${t('Disruptions')} · ${count}`), lines ? h('span', null, lines) : null),
		icon('chev', 's'),
	);
}

export function placeRow(p, onClick, { departures = true, query = '', fav = false } = {}) {
	return h('button', { class: `row ${fav ? 'favrow' : ''}`.trim(), onclick: onClick },
		fav ? h('span', { class: 'ico' }, icon('star')) : placeIcon(p.Modes),
		h('div', { class: 'main' },
			h('span', { class: 't1' }, highlight(p.Name, query)),
			h('span', { class: 't2' },
				p.Dist !== undefined && p.Dist !== null ? dist(p.Dist) : null,
				departures && p.Departures?.length ? null : h('span', { class: 'lines' }, (p.Lines ?? []).slice(0, 8).map((l) => badge(l))),
			),
			departures && p.Departures?.length ? h('span', { class: 't2 nd' }, p.Departures.slice(0, cfg('NearbyDepartures')).map((d) => h('span', { class: 'ndep', 'data-gone': goneAt(d), 'data-gone-sched': d.Scheduled + cfg('GraceScheduled') }, badge(d.Line), d.Headsign ? h('span', { class: 'hs' }, d.Headsign) : null, d.Status === 'cancelled' ? h('span', { class: 'dl bad' }, '×') : countdownEl(d, resolve(d).Live ? 'dl ok' : '')))) : null,
		),
		icon('chev', 's'),
	);
}

export function section(title, content, more) {
	return h('section', { class: 'sec fade' }, h('h2', null, title, more ? h('button', { class: 'more', onclick: more.onClick }, more.Label) : null), content);
}

export function skeleton(n = 4) {
	return h('div', null, Array.from({ length: n }, () => h('div', { class: 'skel' })));
}

export function empty(text, ic = null) {
	return h('div', { class: 'empty' }, ic ? icon(ic, 'l') : null, h('span', null, text));
}

// Says which operators' timetables have holes, wherever departures or trips of theirs are shown.
export function partialNote(data) {
	const short = (id) => (getCatalog()?.Providers ?? []).find((p) => p.Id === id)?.Short ?? id;
	const names = (data?.Incomplete ?? []).map(short);
	return [
		...(data?.NotYet ?? []).map((x) => note(`${short(x.Id)}: ${t('TimetableStarts', { date: dateLabel(x.From) })}`, null, 'warn')),
		names.length ? note(t('PL_Partial', { name: names.join(', ') }), null, 'warn') : null,
	];
}

export function staleNote(data) {
	if (!data?.$Stale) return null;
	return h('div', { class: 'stale' }, icon('offline', 's'), `${t('Offline')} · ${t('OutdatedFrom', { time: hm(Math.floor(data.$Stale / 1000)) })}`);
}

export function note(text, sub, kind = '') {
	return h('div', { class: `note ${kind}`.trim() }, icon(kind === 'warn' ? 'alert' : 'info'), h('div', null, h('b', null, text), sub ? h('div', null, sub) : null));
}

export function topBar({ title, sub, back, actions = [] }) {
	return h('div', { class: 'top' },
		back ? h('button', { class: 'ib', 'aria-label': 'Back', onclick: back }, icon('back')) : null,
		h('h1', null, title, sub ? h('div', { class: 'sub' }, sub) : null),
		...actions,
	);
}

export function iconButton(name, label, onClick, on = false, cls = '') {
	return h('button', { class: `ib ${cls} ${on ? 'on' : ''}`.trim(), 'aria-label': label, 'aria-pressed': on ? 'true' : 'false', title: label, onclick: onClick }, icon(name));
}

let openMenu = null;

// The press that closes a menu must not also press what is under it.
export function swallowClick() {
	const stop = (e) => {
		e.stopPropagation();
		e.preventDefault();
		end();
	};
	const end = () => {
		clearTimeout(timer);
		removeEventListener('click', stop, true);
	};
	const timer = setTimeout(end, 600);
	addEventListener('click', stop, true);
}

function closeMenu(focusBack = false) {
	if (!openMenu) return;
	const { menu, button, cleanup } = openMenu;
	openMenu = null;
	cleanup();
	leave(menu);
	button.setAttribute('aria-expanded', 'false');
	if (focusBack) button.focus();
}

// With multi, value is a list: every row is a check mark, the menu stays open, and the row '' picks all.
export function dropdown({ label, value, options, onChange, multi = null }) {
	const current = () => options.find((o) => o[0] === value) ?? options[0];
	const text = h('span', null, multi ? multi(value) : current()?.[1] ?? '');
	const button = h('button', { class: 'dd', type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': label }, text, icon('down', 's'));
	button.addEventListener('click', (e) => {
		e.stopPropagation();
		if (openMenu?.button === button) return closeMenu();
		closeMenu();
		const keys = options.map((o) => o[0]).filter(Boolean);
		const on = (v) => (v ? value.includes(v) : keys.every((k) => value.includes(k)));
		const mark = () => items.forEach((b, i) => b.setAttribute('aria-selected', on(options[i][0]) ? 'true' : 'false'));
		const toggle = (v) => {
			const next = !v ? keys : on(v) ? value.filter((x) => x !== v) : keys.filter((k) => k === v || value.includes(k));
			if (!next.length) return;
			value = next;
			mark();
			text.textContent = multi(value);
			onChange(value);
		};
		const items = multi ? options.map(([v, l, ic, sub], i) => h('button', { type: 'button', role: 'option', 'aria-selected': on(v) ? 'true' : 'false', 'data-i': i, onclick: () => toggle(v) }, icon(ic), h('span', { class: 'dd-two' }, h('span', null, l), sub ? h('small', null, sub) : null), icon('check', 's ck'))) : options.map(([v, l], i) => h('button', { type: 'button', role: 'option', 'aria-selected': v === value ? 'true' : 'false', 'data-i': i, onclick: () => {
			closeMenu(true);
			if (v === value) return;
			value = v;
			text.textContent = l;
			onChange(v);
		} }, h('span', null, l), v === value ? icon('check', 's ck') : null));
		const menu = h('div', { class: `dd-menu${multi ? ' many' : ''}`, role: 'listbox', 'aria-label': label, 'aria-multiselectable': multi ? 'true' : null }, items);
		const r = button.getBoundingClientRect();
		menu.style.minWidth = `${Math.max(180, r.width)}px`;
		menu.style.maxWidth = `${innerWidth - 16}px`;
		document.body.append(menu);
		const mh = menu.offsetHeight, mw = menu.offsetWidth;
		const below = innerHeight - r.bottom - 8 >= mh || r.top < mh;
		menu.style.left = `${Math.max(8, Math.min(innerWidth - mw - 8, r.right - mw))}px`;
		menu.style.top = below ? `${Math.min(r.bottom + 6, innerHeight - mh - 8)}px` : `${Math.max(8, r.top - mh - 6)}px`;
		menu.style.transformOrigin = below ? 'top right' : 'bottom right';
		button.setAttribute('aria-expanded', 'true');
		let act = multi ? 0 : Math.max(0, options.findIndex((o) => o[0] === value));
		const focus = (i) => {
			act = (i + items.length) % items.length;
			items[act].focus();
		};
		const onKey = (e) => {
			if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); }
			else if (e.key === 'ArrowDown') { e.preventDefault(); focus(act + 1); }
			else if (e.key === 'ArrowUp') { e.preventDefault(); focus(act - 1); }
			else if (e.key === 'Tab') closeMenu();
		};
		const onDown = (e) => {
			if (menu.contains(e.target) || button.contains(e.target)) return;
			closeMenu();
			swallowClick();
		};
		const opened = performance.now();
		// Only scrolling that moves the button away closes the menu, not a row sliding by itself elsewhere.
		const onScroll = (e) => {
			if (performance.now() - opened < 350) return;
			if (e.type === 'scroll' && !(e.target === document || e.target.contains?.(button))) return;
			closeMenu();
		};
		document.addEventListener('keydown', onKey, true);
		document.addEventListener('pointerdown', onDown, true);
		document.addEventListener('scroll', onScroll, true);
		addEventListener('resize', onScroll);
		openMenu = { menu, button, cleanup: () => {
			document.removeEventListener('keydown', onKey, true);
			document.removeEventListener('pointerdown', onDown, true);
			document.removeEventListener('scroll', onScroll, true);
			removeEventListener('resize', onScroll);
		} };
		focus(act);
	});
	return button;
}

export function themeSwitch(value, onChange) {
	const wrap = h('div', { class: 'themes', role: 'radiogroup', 'aria-label': t('Theme') });
	const all = [{ Id: 'system', Label: 'System', Back: '#ffffff', Ink: '#171b24', Accent: '#1769e8' }, ...THEMES];
	const draw = () => patch(wrap, all.map((x) => h('button', { type: 'button', role: 'radio', 'aria-checked': x.Id === value ? 'true' : 'false', title: t(x.Label), onclick: () => {
		if (x.Id === value) return;
		value = x.Id;
		for (const b of wrap.children) b.setAttribute('aria-checked', 'false');
		wrap.children[all.indexOf(x)].setAttribute('aria-checked', 'true');
		onChange(value);
	} }, h('i', { class: x.Id === 'system' ? 'sys' : null, style: { '--a': x.Back, '--i': x.Ink, '--c': x.Accent } }), h('span', null, t(x.Label)))));
	draw();
	return wrap;
}

export function since(ts) {
	return h('span', { class: 'since', 'data-since': ts }, t('UpdatedAgo', { t: ago(ts) }));
}

function downgrade(el) {
	const sched = +el.dataset.sched;
	el.dataset.due = sched;
	delete el.dataset.liveUntil;
	el.classList.remove('live', 'ok');
	const row = el.closest('[data-gone]');
	if (!row) return;
	row.dataset.gone = row.dataset.goneSched ?? sched + cfg('GraceScheduled');
	row.querySelector('.livedot')?.remove();
	row.querySelector('.dl')?.remove();
	const tm = row.querySelector('.tm');
	if (tm) tm.textContent = `${hm(sched)}${dayLabel(sched) ? ` ${dayLabel(sched)}` : ''}`;
}

// Updates countdowns, hides departed rows and refreshes "updated … ago" labels. Returns the
// next time (epoch seconds) anything shown would change, so the page wakes up only then.
export function refreshTimes(root = document) {
	const now = nowSec();
	let next = now + 60;
	for (const el of root.querySelectorAll('[data-due]')) {
		const liveUntil = +el.dataset.liveUntil || 0;
		if (liveUntil && now > liveUntil) downgrade(el);
		else if (liveUntil) next = Math.min(next, liveUntil + 1);
		const due = +el.dataset.due;
		const text = until(due);
		if (el.textContent !== text) el.textContent = text;
		const left = due - now;
		if (left >= 60) next = Math.min(next, now + (left % 60) + 1);
	}
	for (const el of root.querySelectorAll('[data-gone]')) {
		const gone = +el.dataset.gone;
		const hide = now > gone;
		if (el.hidden !== hide) el.hidden = hide;
		if (!hide) next = Math.min(next, gone + 1);
	}
	const since = root.querySelectorAll('[data-since]');
	for (const el of since) {
		el.textContent = t('UpdatedAgo', { t: ago(+el.dataset.since) });
		next = Math.min(next, now + (now - +el.dataset.since < 60 ? 5 : 30));
	}
	return next;
}

// One timer for the whole page, set for the next moment a shown value changes (at most a minute
// away, at least a quarter second), instead of rewriting every row each second.
let timesTimer = 0;
let timesQueued = false;
function runTimes() {
	clearTimeout(timesTimer);
	if (document.visibilityState !== 'visible') return;
	const next = refreshTimes();
	timesTimer = setTimeout(runTimes, Math.max(250, Math.min(60000, (next - nowSec()) * 1000)));
}
export function scheduleTimes() {
	if (timesQueued) return;
	timesQueued = true;
	queueMicrotask(() => {
		timesQueued = false;
		requestAnimationFrame(runTimes);
	});
}
document.addEventListener('visibilitychange', runTimes);
onClock(() => runTimes());
runTimes();

function smsHref(number, body) {
	const sep = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) ? '&' : '?';
	return `sms:${number}${sep}body=${encodeURIComponent(body)}`;
}

export function ticketDialog(p) {
	const tk = p.Ticket;
	const price = new Intl.NumberFormat(locale(), { style: 'currency', currency: tk.Currency || 'EUR' }).format(tk.Price);
	const close = () => {
		removeEventListener('keydown', onKey);
		leave(wrap);
	};
	const onKey = (e) => e.key === 'Escape' && close();
	const wrap = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('TicketTitle', { name: p.Short }), onclick: (e) => e.target === wrap && close() },
		h('div', null,
			h('div', { style: { display: 'flex', alignItems: 'center' } }, h('h2', { style: { flex: 1 } }, t('TicketTitle', { name: p.Short })), iconButton('close', t('Done'), close)),
			h('div', { class: 'price' }, price),
			h('div', null, t('TicketPrice', { price, min: tk.Minutes })),
			h('ul', null, h('li', null, t('TicketWarn')), h('li', null, t('TicketBoard'))),
			h('a', { class: 'btn', href: smsHref(tk.Number, tk.Body), onclick: (e) => {
				const opener = window.__TAURI__?.opener;
				if (opener?.openUrl) {
					e.preventDefault();
					opener.openUrl(smsHref(tk.Number, tk.Body)).catch(() => {});
				}
				setTimeout(close, 400);
			} }, icon('ticket'), t('TicketSend', { number: tk.Number })),
			tk.Source ? h('a', { class: 'lnk', href: tk.Source, target: '_blank', rel: 'noopener' }, t('TicketSource')) : null,
		));
	addEventListener('keydown', onKey);
	document.body.append(wrap);
	wrap.querySelector('a.btn').focus();
}

export function ticketButtons(providers) {
	if (modern) return providers.filter((p) => p?.Ticket).map((p) => h('button', { class: 'tk', onclick: () => ticketDialog(p) },
		h('span', { class: 'tk-main' }, icon('ticket'), h('span', null, h('b', null, t('BuyTicket')), h('span', null, `${p.Short} · SMS ${p.Ticket.Number}`))),
		h('span', { class: 'tk-stub' }, h('b', null, new Intl.NumberFormat(locale(), { style: 'currency', currency: p.Ticket.Currency || 'EUR' }).format(p.Ticket.Price)), h('span', null, `${p.Ticket.Minutes} ${t('Min')}`))));
	return providers.filter((p) => p?.Ticket).map((p) => h('button', { class: 'ticket', onclick: () => ticketDialog(p) }, icon('ticket'), h('span', { style: { flex: 1 } }, `${t('BuyTicket')} · ${p.Short}`), h('span', { style: { color: 'var(--ink2)', fontWeight: 500 } }, `SMS ${p.Ticket.Number}`)));
}

export function newsItems(items, onOpen) {
	return items.filter((x) => x.Kind === 'alert').slice(0, 3).map((x) => h('button', { class: 'news', onclick: onOpen }, h('b', null, x.Header || x.Lines.join(', ')), x.Description && x.Description !== x.Header ? h('span', null, x.Description.length > 220 ? `${x.Description.slice(0, 220)}…` : x.Description) : null));
}

export function freshness(sec) {
	if (!sec) return '';
	const s = Math.max(0, nowSec() - sec);
	return s < 60 ? `${s} s` : `${Math.floor(s / 60)} ${t('Min')}`;
}
