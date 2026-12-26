import { h, icon, motionOk } from '../core/dom.js';
import { t } from '../core/i18n.js';

// A list whose rows are put in order by dragging the handle, or with the arrow keys on it.
// rows: { Key, Name, Body, End }. onMove gets all keys in their new order.
export function sorter(rows, onMove) {
	const box = h('div', { class: 'sorter' });
	const keys = () => [...box.children].map((r) => r.dataset.key);

	const settle = (row, from) => {
		if (!motionOk() || !from) return;
		row.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], { duration: 160, easing: 'cubic-bezier(.2,.8,.2,1)' });
	};

	const swap = (row, other, before) => {
		const was = other.offsetTop;
		box.insertBefore(row, before ? other : other.nextSibling);
		settle(other, was - other.offsetTop);
	};

	function grab(e, row) {
		if (e.button) return;
		e.preventDefault();
		e.stopPropagation();
		const grip = e.currentTarget;
		const first = keys().join('\n');
		let at = row.offsetTop;
		const start = e.clientY;
		let moved = 0;
		grip.setPointerCapture(e.pointerId);
		row.classList.add('held');
		const move = (ev) => {
			ev.stopPropagation();
			// A fast drag passes several rows at once.
			for (let i = box.children.length; i > 0; i--) {
				const mid = row.offsetTop + ev.clientY - start - moved + row.offsetHeight / 2;
				const prev = row.previousElementSibling, next = row.nextElementSibling;
				if (prev && mid < prev.offsetTop + prev.offsetHeight / 2) swap(row, prev, true);
				else if (next && mid > next.offsetTop + next.offsetHeight / 2) swap(row, next, false);
				else break;
				moved += row.offsetTop - at;
				at = row.offsetTop;
			}
			row.style.transform = `translateY(${ev.clientY - start - moved}px)`;
		};
		const end = () => {
			grip.removeEventListener('pointermove', move);
			grip.removeEventListener('pointerup', end);
			grip.removeEventListener('pointercancel', end);
			const off = new DOMMatrix(getComputedStyle(row).transform).m42;
			row.style.transform = '';
			row.classList.remove('held');
			settle(row, off);
			if (keys().join('\n') !== first) onMove(keys());
		};
		grip.addEventListener('pointermove', move);
		grip.addEventListener('pointerup', end);
		grip.addEventListener('pointercancel', end);
	}

	function step(e, row) {
		const up = e.key === 'ArrowUp';
		if (!up && e.key !== 'ArrowDown') return;
		e.preventDefault();
		const other = up ? row.previousElementSibling : row.nextElementSibling;
		if (!other) return;
		swap(row, other, up);
		const key = row.dataset.key;
		onMove(keys());
		// Saving may have drawn the list again, so the handle is looked up in the one on the screen.
		requestAnimationFrame(() => [...document.querySelectorAll('.sorter>*')].find((x) => x.dataset.key === key)?.querySelector('.grip')?.focus());
	}

	for (const r of rows) {
		const row = h('div', { class: 'sw-row', 'data-key': r.Key });
		const grip = h('button', { class: 'grip', type: 'button', 'aria-label': t('L_Move', { name: r.Name }), onpointerdown: (e) => grab(e, row), onkeydown: (e) => step(e, row), ontouchstart: (e) => e.stopPropagation() }, icon('grip', 's'));
		row.append(...[grip, r.Body, r.End].flat().filter(Boolean));
		box.append(row);
	}
	return box;
}
