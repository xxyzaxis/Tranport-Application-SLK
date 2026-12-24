import { setPadding } from './map.js';
import { modern } from '../core/design.js';
import { h } from '../core/dom.js';
import { t } from '../core/i18n.js';

const sheet = document.getElementById('sheet');
const grab = document.getElementById('grab');
const desktop = matchMedia('(min-width: 900px)');
let snap = 'half';

function heights() {
	const H = sheet.offsetHeight;
	return { peek: H - 168, half: H * .42, list: H * .27, full: 0 };
}

const dock = document.getElementById('dock');
const view = () => document.getElementById('view');

function apply() {
	document.documentElement.style.setProperty('--dock', `${dock.offsetHeight}px`);
	if (desktop.matches && modern) {
		setPadding({ left: 20, top: 20, right: 60, bottom: 20 });
		return;
	}
	if (desktop.matches) {
		setPadding({ left: Math.round(sheet.getBoundingClientRect().right) + 16, top: 20, right: 64, bottom: 20 });
		return;
	}
	const y = heights()[snap];
	sheet.style.setProperty('--y', `${Math.max(0, y)}px`);
	view().style.paddingBottom = `${Math.max(0, y) + 16}px`;
	const visible = sheet.offsetHeight - y + dock.offsetHeight;
	setPadding({ left: 10, right: 10, top: 40, bottom: Math.min(window.innerHeight * .7, visible) });
}

export function setSnap(s) {
	snap = s;
	apply();
}

export function getSnap() {
	return snap;
}

export function reapply() {
	apply();
}

const WIDTH = 'sp.panel';
const MIN = 340;
const MAP = 300;

// The edge between the panel and the map on a computer: drag it, use the arrow keys, or double-click
// to go back to the normal width. The width is remembered on this device.
function initSplitter() {
	const root = document.documentElement;
	const limit = () => Math.max(MIN, innerWidth - dock.offsetWidth - MAP);
	let width = Number(localStorage.getItem(WIDTH)) || 0;
	const bar = h('div', { id: 'splitter', role: 'separator', 'aria-orientation': 'vertical', tabindex: '0', 'aria-label': t('ResizePanel'), title: t('ResizePanel') });
	let mapAt = 0;
	const show = (live = false) => {
		const now = width ? Math.round(Math.min(limit(), Math.max(MIN, width))) : 0;
		if (now) root.style.setProperty('--panel-user', `${now}px`);
		else root.style.removeProperty('--panel-user');
		// While the edge moves over the map the map stays as it is; it only grows, and not on every frame.
		const old = parseInt(root.style.getPropertyValue('--panel-map'), 10) || 0;
		if (!live || (now < old && performance.now() - mapAt > 120)) {
			mapAt = performance.now();
			if (now) root.style.setProperty('--panel-map', `${now}px`);
			else root.style.removeProperty('--panel-map');
		}
		bar.setAttribute('aria-valuemin', MIN);
		bar.setAttribute('aria-valuemax', limit());
		bar.setAttribute('aria-valuenow', Math.round(sheet.getBoundingClientRect().width));
	};
	const save = () => (width ? localStorage.setItem(WIDTH, String(Math.round(width))) : localStorage.removeItem(WIDTH));
	let grip = 0;
	let frame = 0;
	const move = (e) => {
		width = Math.min(limit(), Math.max(MIN, e.clientX - grip - sheet.getBoundingClientRect().left));
		frame ||= requestAnimationFrame(() => {
			frame = 0;
			show(true);
		});
	};
	const end = () => {
		bar.removeEventListener('pointermove', move);
		root.classList.remove('resizing');
		cancelAnimationFrame(frame);
		frame = 0;
		show();
		save();
		apply();
	};
	bar.addEventListener('pointerdown', (e) => {
		if (e.button) return;
		e.preventDefault();
		grip = e.clientX - sheet.getBoundingClientRect().right;
		bar.setPointerCapture(e.pointerId);
		root.classList.add('resizing');
		bar.addEventListener('pointermove', move);
	});
	bar.addEventListener('pointerup', end);
	bar.addEventListener('pointercancel', end);
	bar.addEventListener('dblclick', () => {
		width = 0;
		show();
		save();
	});
	bar.addEventListener('keydown', (e) => {
		const step = { ArrowLeft: -40, ArrowRight: 40 }[e.key];
		if (!step && e.key !== 'Home') return;
		e.preventDefault();
		width = step ? Math.min(limit(), Math.max(MIN, sheet.getBoundingClientRect().width + step)) : 0;
		show();
		save();
	});
	sheet.after(bar);
	addEventListener('resize', () => show());
	show();
}

export function initSheet() {
	if (modern) initSplitter();
	let startY = 0, startT = 0, dragging = false, base = 0, moved = false;
	const view = document.getElementById('view');
	const down = (e) => {
		if (desktop.matches) return;
		dragging = true;
		moved = false;
		startY = e.clientY;
		startT = performance.now();
		base = heights()[snap];
		sheet.classList.add('drag');
		grab.setPointerCapture?.(e.pointerId);
	};
	const move = (e) => {
		if (!dragging) return;
		if (Math.abs(e.clientY - startY) > 4) moved = true;
		const y = Math.max(0, base + e.clientY - startY);
		sheet.style.setProperty('--y', `${y}px`);
	};
	const up = (e) => {
		if (!dragging) return;
		dragging = false;
		sheet.classList.remove('drag');
		const dy = e.clientY - startY;
		if (!moved) return;
		const v = dy / Math.max(1, performance.now() - startT);
		const y = base + dy;
		const hs = heights();
		const order = ['full', 'list', 'half', 'peek'];
		let target = order.reduce((a, b) => (Math.abs(hs[a] - y) < Math.abs(hs[b] - y) ? a : b));
		if (Math.abs(v) > .5) {
			// A flick goes at least one step on, and never back from where the finger already is.
			const i = order.indexOf(snap), k = order.indexOf(target), step = v > 0 ? 1 : -1;
			target = order[Math.max(0, Math.min(3, step > 0 ? Math.max(i + 1, k) : Math.min(i - 1, k)))];
		}
		setSnap(target);
	};
	grab.addEventListener('pointerdown', down);
	grab.addEventListener('pointermove', move);
	grab.addEventListener('pointerup', up);
	grab.addEventListener('pointercancel', up);
	grab.addEventListener('click', () => {
		if (!moved) setSnap(snap === 'full' ? 'half' : 'full');
	});
	view.addEventListener('focusin', (e) => {
		if (e.target.matches('input') && !desktop.matches && snap !== 'full') setSnap('full');
	});
	window.addEventListener('resize', apply);
	new ResizeObserver(apply).observe(dock);
	desktop.addEventListener('change', apply);
	apply();
}
