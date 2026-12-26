const EXIT = 180;

const still = () => document.documentElement.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;

export function leave(el, done = () => {}) {
	if (!el || el.classList.contains('out')) return;
	el.classList.add('out');
	setTimeout(() => {
		el.remove();
		done();
	}, still() ? 0 : EXIT);
}

function make(tag, cls, text) {
	const el = document.createElement(tag);
	if (cls) el.className = cls;
	if (text !== undefined) el.textContent = text;
	return el;
}

export function confirmDialog({ title, text = '', body = null, ok, cancel, danger = false, type = '', typeLabel = '', host = document.body }) {
	return new Promise((resolve) => {
		const dlg = make('dialog', 'dlg');
		const form = make('form', 'dlg-in');
		form.method = 'dialog';
		form.append(make('h2', '', title));
		if (text) form.append(make('p', '', text));
		if (body) form.append(body);
		let word = null;
		if (type) {
			const label = make('label', 'dlg-type', typeLabel);
			word = make('input');
			word.autocomplete = 'off';
			word.spellcheck = false;
			label.append(word);
			form.append(label);
		}
		const row = make('div', 'dlg-row');
		const no = make('button', 'dlg-b', cancel);
		no.type = 'button';
		const yes = make('button', `dlg-b ${danger ? 'bad' : 'main'}`, ok);
		yes.type = 'submit';
		yes.disabled = !!type;
		word?.addEventListener('input', () => {
			yes.disabled = word.value.trim().toUpperCase() !== type;
		});
		row.append(no, yes);
		form.append(row);
		dlg.append(form);
		let over = false;
		const finish = (v) => {
			if (over) return;
			over = true;
			resolve(v);
			leave(dlg);
		};
		form.addEventListener('submit', (e) => {
			e.preventDefault();
			finish(true);
		});
		no.addEventListener('click', () => finish(false));
		dlg.addEventListener('cancel', (e) => {
			e.preventDefault();
			finish(false);
		});
		dlg.addEventListener('click', (e) => e.target === dlg && finish(false));
		host.append(dlg);
		dlg.showModal();
		(word ?? no).focus();
	});
}
