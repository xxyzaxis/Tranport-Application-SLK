import { confirmDialog } from '/js/ui/dialog.js';
import { iconPath } from '/js/core/dom.js';

const SVG = new Set(['svg', 'g', 'path']);
const MORE = {
	chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M8 17v-5"/><path d="M13 17V7"/><path d="M18 17v-8"/>',
	flask: '<path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2"/><path d="M6.453 15h11.094"/><path d="M8.5 2h7"/>',
	horn: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
	menu: '<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>',
	people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
};

export function h(tag, props, ...kids) {
	const el = SVG.has(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
	for (const [k, v] of Object.entries(props ?? {})) {
		if (v === null || v === undefined || v === false) continue;
		if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
		else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'maxLength') el[k] = v;
		else el.setAttribute(k, v === true ? '' : v);
	}
	el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false).map((x) => (x instanceof Node ? x : String(x))));
	return el;
}

export function icon(name) {
	const el = h('svg', { viewBox: '0 0 24 24', class: 'i', 'aria-hidden': 'true' });
	el.innerHTML = MORE[name] ?? iconPath(name);
	return el;
}

export const n0 = new Intl.NumberFormat('en-US');
export const num = (n) => (n === null || n === undefined ? '–' : n0.format(n));
export const when = (ms) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export function ago(ms) {
	const m = Math.round((Date.now() - ms) / 60000);
	if (m < 1) return 'just now';
	if (m < 60) return `${m} min ago`;
	if (m < 1440) return `${Math.round(m / 60)} h ago`;
	const d = Math.round(m / 1440);
	return d === 1 ? 'yesterday' : `${d} days ago`;
}

export const calm = () => document.documentElement.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;

export function appear(el) {
	if (!calm()) el.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
	return el;
}

export function ask(host, opts) {
	return confirmDialog({ cancel: 'Cancel', host, ...opts });
}

export function seg(options, current, pick, label) {
	const el = h('div', { class: 'seg', role: 'group', 'aria-label': label });
	const mark = h('i');
	const buttons = options.map(([id, text]) => h('button', { type: 'button', 'aria-pressed': id === current ? 'true' : 'false', onclick: () => {
		if (id === current) return;
		current = id;
		for (const b of buttons) b.setAttribute('aria-pressed', b.dataset.id === String(id) ? 'true' : 'false');
		slide();
		pick(id);
	} }, text));
	options.forEach(([id], i) => { buttons[i].dataset.id = id; });
	const slide = () => {
		const b = buttons.find((x) => x.getAttribute('aria-pressed') === 'true');
		if (!b?.offsetWidth) return;
		mark.style.transform = `translateX(${b.offsetLeft}px)`;
		mark.style.width = `${b.offsetWidth}px`;
		mark.style.opacity = 1;
	};
	el.append(mark, ...buttons);
	new ResizeObserver(slide).observe(el);
	return el;
}

export function panel(title, ...kids) {
	return h('section', { class: 'panel' }, title ? h('h2', null, title) : null, kids);
}

export function state(ok, good, bad) {
	return h('span', { class: ok ? 'ok' : 'no' }, ok ? `✓ ${good}` : `✕ ${bad}`);
}

export function rows(list, none) {
	return list.length ? h('div', { class: 'rows' }, list) : h('p', { class: 'muted' }, none);
}

export function skeleton(n = 3) {
	return h('div', { class: 'skels', 'aria-label': 'Loading' }, Array.from({ length: n }, () => h('div', { class: 'skel' })));
}

const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];

export function chart() {
	const grid = h('div', { class: 'grid' });
	const cols = h('div', { class: 'cols' });
	const ticks = h('div', { class: 'ticks' });
	const tip = h('div', { class: 'tip', role: 'status' });
	const table = h('tbody');
	const plot = h('div', { class: 'plot', role: 'img' }, grid, cols, tip);
	const el = h('div', { class: 'chart' }, plot, ticks, h('details', null, h('summary', null, 'Show as table'), h('div', { class: 'scroll' }, h('table', null, table))));
	let points = [];
	let unit = '';
	const show = (i) => {
		const p = points[i];
		if (!p) return;
		const c = cols.children[i];
		tip.textContent = `${p.name}: ${n0.format(p.v)} ${unit}`;
		const x = c.offsetLeft + c.offsetWidth / 2;
		const half = tip.offsetWidth / 2;
		tip.style.transform = `translate(${Math.max(0, Math.min(plot.clientWidth - half * 2, x - half))}px, ${Math.max(0, c.firstChild.offsetTop - 34)}px)`;
		tip.classList.add('on');
	};
	const hide = () => tip.classList.remove('on');
	cols.addEventListener('pointerover', (e) => show([...cols.children].indexOf(e.target.closest('.col'))));
	cols.addEventListener('pointerdown', (e) => show([...cols.children].indexOf(e.target.closest('.col'))));
	cols.addEventListener('pointerleave', hide);
	const update = (list, what) => {
		points = list;
		unit = what;
		hide();
		const peak = Math.max(1, ...list.map((p) => p.v));
		const step = STEPS.find((x) => peak / x <= 4) ?? Math.ceil(peak / 4);
		const top = Math.ceil(peak / step) * step;
		plot.setAttribute('aria-label', `Chart of ${what}. The values are in the table below.`);
		grid.replaceChildren(...Array.from({ length: top / step + 1 }, (_, i) => h('span', { style: `bottom:${i * step / top * 100}%` }, n0.format(i * step))));
		const fresh = cols.children.length !== list.length;
		if (fresh) cols.replaceChildren(...list.map(() => h('div', { class: 'col' }, h('b'))));
		const draw = () => list.forEach((p, i) => {
			const bar = cols.children[i]?.firstChild;
			if (!bar) return;
			bar.style.height = `${p.v / top * 100}%`;
			bar.classList.toggle('zero', !p.v);
		});
		if (fresh && !calm()) {
			void cols.offsetWidth;
			requestAnimationFrame(draw);
		} else draw();
		const every = Math.max(1, Math.ceil(list.length / Math.max(3, Math.floor((plot.clientWidth || 600) / 86))));
		ticks.replaceChildren(...list.map((p, i) => h('span', null, (list.length - 1 - i) % every === 0 ? p.tick : '')));
		table.replaceChildren(...list.toReversed().map((p) => h('tr', null, h('td', null, p.name), h('td', null, n0.format(p.v)))));
	};
	return { el, update };
}

export function bars() {
	const el = h('div', { class: 'bars' });
	const update = (list, none = 'Nothing counted yet.') => {
		if (!list.length) return el.replaceChildren(h('p', { class: 'muted' }, none));
		const max = Math.max(...list.map((x) => x[1]), 1);
		const sum = list.reduce((a, x) => a + x[1], 0);
		const old = new Map([...el.querySelectorAll('[data-k]')].map((x) => [x.dataset.k, x]));
		const next = list.map(([name, v]) => {
			const row = old.get(name) ?? h('div', { 'data-k': name }, h('span', null, name), h('i', null, h('u', { style: 'transform:scaleX(0)' })), h('b'), h('small'));
			row.children[2].textContent = n0.format(v);
			row.children[3].textContent = `${Math.round(v / sum * 100)}%`;
			return row;
		});
		el.replaceChildren(...next);
		void el.offsetWidth;
		next.forEach((row, i) => { row.querySelector('u').style.transform = `scaleX(${list[i][1] / max})`; });
	};
	return { el, update };
}

export function control(item, draft, onChange) {
	const now = () => draft()[item.key] ?? item.def;
	const id = `f-${item.key}`;
	const undo = h('button', { class: 'undo', type: 'button', title: 'Back to default', 'aria-label': `${item.label}: back to default` }, icon('history'));
	const inputs = [];
	const paint = (from) => {
		const v = now();
		for (const i of inputs) if (i !== from) i.type === 'checkbox' ? (i.checked = v) : (i.value = v);
		undo.classList.toggle('on', v !== item.def);
		undo.disabled = v === item.def;
		const range = inputs.find((i) => i.type === 'range');
		range?.style.setProperty('--p', `${(v - item.min) / (item.max - item.min) * 100}%`);
	};
	const set = (v, from) => {
		onChange(item.key, v);
		paint(from);
	};
	undo.addEventListener('click', () => set(item.def));
	const text = h('div', { class: 'txt' }, h('label', { for: id }, item.label), item.hint ? h('small', null, item.hint) : null);
	let el;
	if (item.type === 'bool') {
		inputs.push(h('input', { type: 'checkbox', class: 'tg', id, role: 'switch', onchange: (e) => set(e.target.checked, e.target) }));
		el = h('div', { class: 'item' }, text, undo, inputs[0]);
	} else if (item.type === 'choice') {
		inputs.push(h('select', { id, onchange: (e) => set(e.target.value, e.target) }, item.options.map(([v, label]) => h('option', { value: v }, label))));
		el = h('div', { class: 'item' }, text, undo, inputs[0]);
	} else if (item.type === 'text') {
		inputs.push(h('input', { id, type: 'text', maxLength: item.max, oninput: (e) => set(e.target.value, e.target) }));
		el = h('div', { class: 'item wide' }, text, undo, inputs[0]);
	} else {
		const limit = (v) => Math.max(item.min, Math.min(item.max, v));
		const range = h('input', { type: 'range', min: item.min, max: item.max, step: item.step, 'aria-label': item.label, oninput: (e) => set(+e.target.value, e.target) });
		const box = h('input', { type: 'number', id, min: item.min, max: item.max, step: 'any', oninput: (e) => e.target.value !== '' && Number.isFinite(+e.target.value) && set(limit(+e.target.value), e.target), onblur: () => paint() });
		inputs.push(range, box);
		el = h('div', { class: 'item num' }, text, undo, h('div', { class: 'n' }, box, item.unit ? h('span', null, item.unit) : null), range);
	}
	paint();
	return { el, key: item.key, paint };
}
