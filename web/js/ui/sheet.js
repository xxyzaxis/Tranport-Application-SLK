import { setPadding } from './map.js';
import { modern } from '../core/design.js';

const sheet = document.getElementById('sheet');
const grab = document.getElementById('grab');
const desktop = matchMedia('(min-width: 900px)');
let snap = 'half';

function heights() {
	const H = sheet.offsetHeight;
	return { peek: H - 168, half: H * .45, full: 0 };
}

const dock = document.getElementById('dock');
const view = () => document.getElementById('view');

function apply() {
	document.documentElement.style.setProperty('--dock', `${dock.offsetHeight}px`);
	if (desktop.matches && modern) {
		const css = getComputedStyle(document.documentElement);
		const extra = Math.max(0, parseInt(css.getPropertyValue('--panel'), 10) - parseInt(css.getPropertyValue('--panel-map') || css.getPropertyValue('--panel'), 10)) || 0;
		setPadding({ left: 20 + extra, top: 20, right: 60, bottom: 20 }, true);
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

export function initSheet() {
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
		const order = ['full', 'half', 'peek'];
		let target = order.reduce((a, b) => (Math.abs(hs[a] - y) < Math.abs(hs[b] - y) ? a : b));
		if (Math.abs(v) > .5) {
			const i = order.indexOf(snap);
			target = order[Math.max(0, Math.min(2, i + (v > 0 ? 1 : -1)))];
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
