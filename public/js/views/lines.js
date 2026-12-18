import { h, icon, patch } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { usableIds, provider } from '../core/catalog.js';
import { normalize } from '../core/text.js';
import { badge, skeleton, empty, topBar } from '../ui/components.js';

export function mount(el, args, ctx) {
	const category = args[0] ?? 'city';
	const op = category === 'regional' ? sessionStorage.getItem('sp.op') : '';
	const ids = op ? [op] : usableIds(category);
	const input = h('input', { type: 'search', placeholder: t('Lines'), 'aria-label': t('Lines'), autocomplete: 'off' });
	const list = h('div', { class: 'multi' }, skeleton(8));
	patch(el, topBar({ title: t('Lines'), back: ctx.back }), h('label', { class: 'search', style: { marginBottom: '6px' } }, icon('search', 's'), input), list);
	let all = [];
	const ctl = new AbortController();
	const draw = () => {
		const q = normalize(input.value);
		const items = q ? all.filter((l) => normalize(`${l.Name} ${l.Destinations.join(' ')} ${l.Long}`).includes(q)) : all;
		patch(list, items.length ? items.slice(0, 300).map((l) => h('button', { class: 'row', onclick: () => ctx.go(`line/${l.Provider}/${encodeURIComponent(l.Id)}`) },
			badge(l, 'big'),
			h('div', { class: 'main' }, h('span', { class: 't1' }, l.Destinations.join(' ↔ ') || l.Long), h('span', { class: 't2' }, ids.length > 1 ? provider(l.Provider)?.Short : null, l.TripsToday ? null : t('NoServiceToday'))),
			icon('chev', 's'),
		)) : empty(t('NoResults')));
	};
	input.addEventListener('input', draw);
	api('/api/lines', { signal: ctl.signal, ttl: 600000, params: { providers: ids } }).then((r) => {
		all = r.Lines;
		draw();
	}).catch((e) => e.name !== 'AbortError' && patch(list, empty(t('Error'))));
	return () => ctl.abort();
}
