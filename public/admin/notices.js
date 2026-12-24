import { LANGUAGES } from '/js/core/i18n.js';
import { h, icon, when, ask, seg, panel, rows, skeleton, calm } from './ui.js';

const DRAFT = 'sp.admnotice';
const HABIT = 'sp.admtranslate';
const MAX = 500;
const MOST = 24;
const HOUR = 3600000;
const MINE = LANGUAGES.map((l) => l[0]);
const MORE = ['ar', 'az', 'be', 'bg', 'bn', 'bs', 'ca', 'da', 'el', 'es', 'et', 'fa', 'fi', 'fr', 'ga', 'he', 'hi', 'hr', 'hy', 'id', 'is', 'it', 'ja', 'ka', 'kk', 'ko', 'lt', 'lv', 'mk', 'mn', 'ms', 'mt', 'nb', 'ne', 'nl', 'pt', 'ro', 'sl', 'sq', 'sr', 'sv', 'ta', 'th', 'tl', 'tr', 'ur', 'uz', 'vi', 'zh'];
const RTL = ['ar', 'fa', 'he', 'ur'];
const names = new Intl.DisplayNames(['en'], { type: 'language' });
const name = (code) => names.of(code);
const dir = (code) => (RTL.includes(code) ? 'rtl' : null);
const LASTS = [['0', 'Until I end it'], [String(HOUR), '1 hour'], [String(3 * HOUR), '3 hours'], [String(24 * HOUR), '1 day'], [String(168 * HOUR), '1 week'], ['at', 'Pick a time']];
const FAILED = 'That did not work. Nothing was changed. Try again.';
const WHY = {
	quota: 'The free translations for today are used up. Write the texts yourself or try tomorrow.',
	'slow-down': 'Too many translations at once. Wait a minute.',
	'no-translator': 'The translator is not available here.',
	past: 'The end is already in the past.',
	gone: 'Someone else deleted this announcement.',
	full: 'There are too many announcements. Delete some old ones first.',
};

const local = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const stamp = (v) => (v ? new Date(v).getTime() || 0 : 0);
const langs = (n) => `${n} ${n === 1 ? 'language' : 'languages'}`;

function left(ms) {
	const m = Math.max(1, Math.round(ms / 60000));
	if (m < 60) return `${m} min`;
	if (m < 600 && m % 60) return `${Math.floor(m / 60)} h ${m % 60} min`;
	if (m < 2880) return `${Math.round(m / 60)} h`;
	return `${Math.round(m / 1440)} days`;
}

const phase = (n, now = Date.now()) => (n.Until && n.Until <= now ? 'ended' : n.From > now ? 'planned' : 'live');

function period(n, now = Date.now()) {
	const p = phase(n, now);
	if (p === 'ended') return `Ended ${when(n.Until)}`;
	if (p === 'planned') return `Starts ${when(n.From)}, in ${left(n.From - now)}${n.Until ? `, ends ${when(n.Until)}` : ', no end set'}`;
	return n.Until ? `Ends ${when(n.Until)}, in ${left(n.Until - now)}` : `Since ${when(n.From)}, no end set`;
}

const blank = () => ({ Id: '', Texts: {}, Made: {}, Main: 'sk', Langs: [...MINE], Translate: localStorage.getItem(HABIT) !== '0', Warn: false, Url: '', Start: 'now', StartAt: '', Began: 0, Last: '0', EndAt: '', Again: false, Trouble: '' });

function load() {
	try {
		const f = JSON.parse(sessionStorage.getItem(DRAFT));
		return f?.Texts && f.Langs ? { ...blank(), ...f } : null;
	} catch {
		return null;
	}
}

function fromNotice(n, copy) {
	const planned = !copy && n.From > Date.now();
	const ends = !copy && n.Until;
	return {
		...blank(), Id: copy ? '' : n.Id, Texts: { ...n.Texts }, Main: n.Main, Langs: [...new Set([...MINE, ...Object.keys(n.Texts)])],
		Made: Object.fromEntries((n.Auto ?? []).map((c) => [c, n.Texts[n.Main]])), Warn: n.Warn, Url: n.Url,
		Start: planned ? 'at' : 'now', StartAt: planned ? local(n.From) : '', Began: copy || planned ? 0 : n.From,
		Last: ends ? 'at' : '0', EndAt: ends ? local(n.Until) : '',
	};
}

const texts = (map, codes) => h('dl', { class: 'ann-l' }, codes.map((c) => [h('dt', null, name(c)), h('dd', { lang: c, dir: dir(c) }, map[c])]));

export function noticePage({ call, put, root, toast, refresh, stats }) {
	let form = load();
	let list = null;
	let rev = '';
	let broken = false;
	let current = null;
	const el = h('div');

	const keep = () => (form ? sessionStorage.setItem(DRAFT, JSON.stringify(form)) : sessionStorage.removeItem(DRAFT));

	const fetchList = async () => {
		const want = stats().Notices?.Rev ?? '';
		if (list && want === rev) return;
		try {
			list = (await call('notices')).body.List;
			rev = want;
			broken = false;
		} catch {
			broken = true;
		}
		current?.paint?.();
	};

	const send = async (body, done) => {
		const r = await put('notices', body).catch(() => null);
		if (!r || r.body.Error) {
			toast(WHY[r?.body.Error] ?? FAILED, true);
			return false;
		}
		list = r.body.List;
		toast(done);
		await refresh();
		rev = stats().Notices?.Rev ?? '';
		current?.paint?.();
		return true;
	};

	const open = (next) => {
		form = next;
		keep();
		show();
	};

	function show() {
		current = form ? editor() : overview();
		el.replaceChildren(current.el);
		if (!calm()) current.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180 });
		current.update();
	}

	function overview() {
		const body = h('div');
		let last = '';
		const order = { live: 0, planned: 1, ended: 2 };
		const label = { live: 'Live', planned: 'Planned', ended: 'Ended' };
		const act = (text, fn, bad) => h('button', { class: `btn${bad ? ' bad' : ''}`, type: 'button', onclick: fn }, text);
		const item = (n, opened) => {
			const p = phase(n);
			const codes = Object.keys(n.Texts);
			return h('article', { class: `ann ${p}`, 'data-id': n.Id },
				h('div', { class: 'ann-h' }, h('span', { class: `tag ${p}` }, label[p]), n.Warn ? h('span', { class: 'tag warn' }, 'Warning') : null, h('span', { class: 'muted' }, period(n))),
				h('p', { class: 'ann-t', lang: n.Main, dir: dir(n.Main) }, n.Texts[n.Main]),
				n.Url ? h('a', { href: n.Url, target: '_blank', rel: 'noopener', class: 'ann-u' }, n.Url) : null,
				h('details', { open: opened }, h('summary', null, `${langs(codes.length)}${n.By ? `, by ${n.By}` : ''}`), texts(n.Texts, codes)),
				h('div', { class: 'ann-a' },
					p === 'ended' ? null : act('Edit', () => open(fromNotice(n, false))),
					act(p === 'ended' ? 'Use again' : 'Copy', () => open(fromNotice(n, true))),
					p === 'live' ? act('End now', async () => {
						if (await ask(root(), { title: 'End this announcement?', text: 'It disappears for everyone right away. It stays in this list.', ok: 'End now', danger: true })) send({ Op: 'end', Id: n.Id }, 'The announcement has ended.');
					}, true) : null,
					act('Delete', async () => {
						if (await ask(root(), { title: 'Delete this announcement?', text: p === 'live' ? 'It disappears for everyone right away and cannot be brought back.' : 'It cannot be brought back.', ok: 'Delete', danger: true })) send({ Op: 'delete', Id: n.Id }, 'The announcement is deleted.');
					}, true)));
		};
		const paint = () => {
			const sign = JSON.stringify([broken && !list, list?.map((n) => [n, period(n)])]);
			if (sign === last) return;
			last = sign;
			if (!list) return body.replaceChildren(broken ? h('p', { class: 'no' }, 'The list did not load. Trying again.') : skeleton(3));
			const opened = new Set([...body.querySelectorAll('article')].filter((a) => a.querySelector('details').open).map((a) => a.dataset.id));
			const sorted = [...list].sort((a, b) => order[phase(a)] - order[phase(b)] || b.From - a.From);
			body.replaceChildren(rows(sorted.map((n) => item(n, opened.has(n.Id))), 'No announcements yet. Write the first one.'));
		};
		return {
			el: h('div', { class: 'stack narrow' }, h('div', null, h('button', { class: 'btn main', type: 'button', onclick: () => open(blank()) }, 'New announcement')), panel('All announcements', body)),
			paint,
			update: () => {
				paint();
				fetchList();
			},
		};
	}

	function editor() {
		const f = form;
		const fields = new Map();
		let busy = false;
		let sending = false;
		let see = f.Main;

		const textOf = (c) => (f.Texts[c] ?? '').trim();
		const main = () => textOf(f.Main);
		const missing = () => f.Langs.filter((c) => c !== f.Main && (!textOf(c) || (f.Made[c] !== undefined && f.Made[c] !== main())));
		const times = () => {
			const From = f.Start === 'at' ? stamp(f.StartAt) : f.Began;
			const base = Math.max(Date.now(), From);
			return { From, Until: f.Last === 'at' ? stamp(f.EndAt) : +f.Last ? base + +f.Last : 0, base };
		};
		const problem = () => {
			const { From, Until, base } = times();
			const url = f.Url.trim();
			if (f.Translate && !main()) return `Write the text in ${name(f.Main)} first.`;
			if (!f.Langs.some(textOf)) return 'Write a text in at least one language.';
			if (url && !(URL.canParse(url) && /^https:\/\/\S+\.\S+/.test(url))) return 'The link must start with https://';
			if (f.Start === 'at' && !From) return 'Pick when it starts.';
			if (f.Start === 'at' && From <= Date.now() && !f.Id) return 'The start is already in the past.';
			if (f.Last === 'at' && !Until) return 'Pick when it ends.';
			if (Until && Until <= base) return 'The end must be later than the start.';
			return '';
		};

		const langBox = h('div', { class: 'langs' });
		const mainBox = h('div');
		const stage = h('div', { class: 'stage' });
		const seeSel = h('select', { 'aria-label': 'Preview language', onchange: () => {
			see = seeSel.value;
			paint();
		} });
		const info = h('p', { class: 'muted' });
		const why = h('p', { class: 'muted', role: 'status' });
		const go = h('button', { class: 'btn main', type: 'button', onclick: () => publish() });
		const run = h('button', { class: 'btn', type: 'button', onclick: () => fill(missing()) });
		const note = h('span', { class: 'muted', role: 'status' });

		const field = (c, big) => {
			const tag = h('span', { class: 'muted' });
			const area = h('textarea', { id: `n-${c}`, rows: big ? 3 : 2, maxLength: MAX, lang: c, dir: dir(c), value: f.Texts[c] ?? '', oninput: () => {
				f.Texts[c] = area.value;
				delete f.Made[c];
				f.Trouble = '';
				paint();
			} });
			const again = h('button', { class: 'link', type: 'button', 'aria-label': `Translate into ${name(c)}`, onclick: () => fill([c]) }, 'Translate');
			const drop = MINE.includes(c) ? null : h('button', { class: 'link', type: 'button', 'aria-label': `Remove ${name(c)}`, onclick: () => {
				f.Langs = f.Langs.filter((x) => x !== c);
				delete f.Texts[c];
				delete f.Made[c];
				if (f.Main === c) f.Main = 'sk';
				if (see === c) see = f.Main;
				build();
			} }, 'Remove');
			fields.set(c, { area, tag, again });
			return h('div', { class: 'lang' }, h('div', { class: 'lang-h' }, h('label', { for: `n-${c}` }, name(c)), tag, f.Translate && !big ? again : null, drop), area);
		};

		function build() {
			fields.clear();
			const pick = h('select', { id: 'n-main', onchange: () => {
				f.Main = see = pick.value;
				delete f.Made[f.Main];
				build();
			} }, f.Langs.map((c) => h('option', { value: c, selected: c === f.Main }, name(c))));
			mainBox.replaceChildren(...(f.Translate ? [h('div', { class: 'item two' }, h('label', { for: 'n-main' }, 'I write in'), pick), field(f.Main, true), h('div', { class: 'tr-row' }, run, note)] : []));
			const spare = MORE.filter((c) => !f.Langs.includes(c)).sort((a, b) => name(a).localeCompare(name(b)));
			const add = h('select', { 'aria-label': 'Add a language', disabled: f.Langs.length >= MOST, onchange: () => {
				const c = add.value;
				if (!c) return;
				f.Langs.push(c);
				build();
				if (f.Translate && main() && !busy) fill([c]);
				else fields.get(c)?.area.focus();
			} }, h('option', { value: '' }, '+ Add a language'), spare.map((c) => h('option', { value: c }, name(c))));
			langBox.replaceChildren(...f.Langs.filter((c) => !f.Translate || c !== f.Main).map((c) => field(c, false)), h('div', { class: 'add' }, add));
			seeSel.replaceChildren(...f.Langs.map((c) => h('option', { value: c, selected: c === see }, name(c))));
			paint();
		}

		function paint() {
			if (form === f) keep();
			const todo = missing();
			for (const [c, x] of fields) {
				const made = f.Made[c] !== undefined;
				x.tag.textContent = !textOf(c) || c === f.Main ? '' : made ? (f.Made[c] === main() ? 'Translated' : 'Out of date') : f.Translate ? 'Your own text' : '';
				x.again.disabled = busy || !main();
			}
			run.textContent = busy ? 'Translating…' : 'Translate now';
			run.disabled = busy || !main() || !todo.length;
			if (!busy) note.textContent = f.Trouble || (!main() ? '' : todo.length ? `${langs(todo.length)} still to translate.` : 'All languages are ready.');
			const shown = [see, ...(see === 'sk' ? ['cs'] : see === 'cs' ? ['sk'] : []), 'en', 'sk', ...f.Langs].find(textOf);
			const url = f.Url.trim();
			stage.replaceChildren(shown ? h('div', { class: `notice${f.Warn ? ' warn' : ''}` }, icon(f.Warn ? 'alert' : 'info'), url ? h('a', { href: url, target: '_blank', rel: 'noopener', dir: dir(shown) }, textOf(shown)) : h('span', { dir: dir(shown) }, textOf(shown)), icon('close')) : h('p', { class: 'muted' }, 'Write a text to see it here.'));
			const { From, Until } = times();
			const start = f.Start === 'at' ? (From ? `from ${when(From)}` : 'from the time you pick') : f.Began ? `since ${when(f.Began)}` : 'right away';
			info.textContent = `${shown && shown !== see ? `There is no text in ${name(see)}, so these people see ${name(shown)}. ` : ''}Shown ${start}${Until ? ` until ${when(Until)}` : f.Last === 'at' ? '' : ', until you end it'}.`;
			const p = problem();
			why.textContent = p;
			go.textContent = sending ? 'Publishing…' : f.Id ? 'Save changes' : f.Start === 'at' ? 'Plan announcement' : 'Publish announcement';
			go.disabled = !!p || busy || sending;
		}

		async function fill(codes) {
			const text = main();
			if (busy || !text || !codes.length) return false;
			busy = true;
			f.Trouble = '';
			paint();
			note.textContent = `${langs(codes.length)}. This can take half a minute.`;
			const before = Object.fromEntries(codes.map((c) => [c, f.Texts[c] ?? '']));
			const { body } = await put('translate', { From: f.Main, To: codes, Text: text }).catch(() => ({ body: { Error: 'network' } }));
			busy = false;
			for (const [c, v] of Object.entries(body.Texts ?? {})) {
				if ((f.Texts[c] ?? '') !== before[c] || !f.Langs.includes(c) || c === f.Main) continue;
				f.Texts[c] = v;
				f.Made[c] = text;
				if (fields.has(c)) fields.get(c).area.value = v;
			}
			if (body.Error) f.Trouble = WHY[body.Error] ?? 'The translator did not answer. Try again.';
			else if (body.Missing?.length) f.Trouble = `Not translated: ${body.Missing.map(name).join(', ')}. Try again or write it yourself.`;
			else if (body.Check?.length) f.Trouble = `Check the names and numbers in: ${body.Check.map(name).join(', ')}.`;
			paint();
			return !body.Error && !body.Missing?.length;
		}

		async function publish() {
			if (problem() || sending || busy) return;
			if (f.Translate && missing().length && !await fill(missing())) return toast('Not published: some languages are missing. Try again, or turn off automatic translation.', true);
			if (form !== f || !el.isConnected || problem()) return;
			const codes = f.Langs.filter(textOf);
			const now = Object.fromEntries(codes.map((c) => [c, textOf(c)]));
			const { From, Until } = times();
			const yes = await ask(root(), {
				title: f.Id ? 'Save this announcement?' : f.Start === 'at' ? 'Plan this announcement?' : 'Publish this announcement?',
				text: `${From > Date.now() ? `Everyone sees it from ${when(From)}` : 'Everyone sees it right away'}${Until ? `, until ${when(Until)}` : ', until you end it'}. ${f.Translate ? f.Trouble : ''}`.trim(),
				ok: f.Id ? 'Save' : f.Start === 'at' ? 'Plan it' : 'Publish',
				body: h('div', { class: 'dlg-list' }, texts(now, codes)),
			});
			if (!yes) return;
			sending = true;
			paint();
			const t = times();
			const good = await send({ Op: 'save', Id: f.Id || undefined, Again: f.Again, Notice: { Texts: now, Main: now[f.Main] ? f.Main : codes[0], Auto: codes.filter((c) => f.Made[c] !== undefined), Url: f.Url.trim(), Warn: f.Warn, From: t.From, Until: t.Until } }, f.Id ? 'Saved. Everyone has it now.' : f.Start === 'at' ? 'The announcement is planned.' : 'The announcement is live.');
			sending = false;
			if (good) open(null);
			else paint();
		}

		const toggle = (id, label, hint, on, set) => h('div', { class: 'item two' }, h('div', { class: 'txt' }, h('label', { for: id }, label), hint ? h('small', null, hint) : null), h('input', { type: 'checkbox', class: 'tg', role: 'switch', id, checked: on, onchange: (e) => set(e.target.checked) }));
		const moment = (label, key, hidden) => {
			const input = h('input', { type: 'datetime-local', 'aria-label': label, value: f[key], hidden, oninput: () => {
				f[key] = input.value;
				paint();
			} });
			return input;
		};
		const startAt = moment('Start time', 'StartAt', f.Start !== 'at');
		const endAt = moment('End time', 'EndAt', f.Last !== 'at');
		const choose = (key, input, at, base) => (v) => {
			f[key] = v;
			input.hidden = v !== 'at';
			if (v === 'at' && !f[at]) input.value = f[at] = local(Math.ceil(base() / HOUR) * HOUR);
			paint();
		};
		const link = h('input', { type: 'text', id: 'n-url', inputmode: 'url', placeholder: 'https://', maxLength: 300, value: f.Url, oninput: () => {
			f.Url = link.value;
			paint();
		} });
		const cancel = async () => {
			if (f.Langs.some(textOf) && !await ask(root(), { title: f.Id ? 'Discard your changes?' : 'Discard this announcement?', text: f.Id ? 'The announcement stays as it was.' : 'It was not published.', ok: 'Discard', danger: true })) return;
			open(null);
		};

		const out = h('div', { class: 'work' },
			h('div', { class: 'edit' },
				h('div', { class: 'panel-h' }, h('h2', null, f.Id ? 'Edit announcement' : 'New announcement'), h('button', { class: 'link', type: 'button', onclick: cancel }, 'Cancel')),
				h('div', { class: 'items' },
					toggle('n-auto', 'Translate automatically', 'Write in one language and the rest is filled in. You can correct every text.', f.Translate, (v) => {
						f.Translate = v;
						localStorage.setItem(HABIT, v ? '1' : '0');
						build();
					}),
					mainBox, langBox,
					h('div', { class: 'item wide' }, h('span', { class: 'lab' }, 'Type'), seg([['info', 'Information'], ['warn', 'Warning']], f.Warn ? 'warn' : 'info', (v) => {
						f.Warn = v === 'warn';
						paint();
					}, 'Type')),
					h('div', { class: 'item wide' }, h('label', { for: 'n-url' }, 'Link (optional)'), link),
					h('div', { class: 'item wide' }, h('span', { class: 'lab' }, 'Start'), seg([['now', f.Began ? 'Already started' : 'Right away'], ['at', 'Pick a time']], f.Start, choose('Start', startAt, 'StartAt', () => Date.now() + HOUR), 'Start'), startAt),
					h('div', { class: 'item wide' }, h('span', { class: 'lab' }, f.Began ? 'How long from now' : 'How long'), seg(LASTS, f.Last, choose('Last', endAt, 'EndAt', () => times().base + 24 * HOUR), 'How long'), endAt),
					f.Id ? toggle('n-again', 'Show it again to people who closed it', '', f.Again, (v) => {
						f.Again = v;
						keep();
					}) : null)),
			h('aside', { class: 'prev still' }, h('div', { class: 'prev-in' }, h('div', { class: 'panel-h' }, h('b', null, 'Preview'), seeSel), stage, info, why, h('div', { class: 'acts' }, go))));
		build();
		return { el: out, update: () => !busy && !sending && paint() };
	}

	show();
	return { el, update: () => current.update() };
}
