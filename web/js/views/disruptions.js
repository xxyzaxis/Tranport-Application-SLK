import { h, icon, patch } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { usableIds, provider } from '../core/catalog.js';
import { LiveTask } from '../core/live.js';
import { hm, delayText } from '../core/format.js';
import { section, skeleton, empty, topBar } from '../ui/components.js';

export function mount(el, args, ctx) {
	const category = args[0] ?? 'city';
	const given = (args[1] ?? '').split(',').filter((id) => provider(id));
	const ids = (given.length ? given : usableIds(category)).filter((id) => provider(id)?.Capabilities.Alerts);
	const body = h('div', null, skeleton(5));
	patch(el, topBar({ title: t('Disruptions'), back: ctx.back }), body);
	const task = new LiveTask(async (signal) => {
		if (!ids.length) {
			patch(body, empty(t('NoDisruptions')));
			return 600;
		}
		const r = await api('/api/disruptions', { signal, params: { providers: ids } });
		const alerts = r.Items.filter((x) => x.Kind === 'alert');
		const cancelled = r.Items.filter((x) => x.Kind === 'cancelled');
		const delayed = r.Items.filter((x) => x.Kind === 'delayed').sort((a, b) => b.MaxDelay - a.MaxDelay);
		const tripRow = (pid, it, end) => h('button', { class: 'row', onclick: () => ctx.go(`trip/${pid}/${encodeURIComponent(it.Trip)}`) }, h('div', { class: 'main' }, h('span', { class: 't1' }, it.Headsign), h('span', { class: 't2' }, it.Time ? hm(it.Time) : '')), end);
		patch(body,
			!r.Items.length ? empty(t('NoDisruptions')) : null,
			alerts.length ? section(t('Disruptions'), h('div', null, alerts.map((a) => h('div', { class: 'row', style: { alignItems: 'flex-start' } }, icon('alert'), h('div', { class: 'main' }, h('span', { class: 't1', style: { whiteSpace: 'normal' } }, a.Header || a.Lines.join(', ')), a.Description ? h('span', { style: { fontSize: '13px', color: 'var(--ink2)', whiteSpace: 'pre-line' } }, a.Description) : null, h('span', { class: 't2' }, [a.Lines.join(', '), a.Stops.slice(0, 3).join(', '), a.Start ? `${hm(a.Start)}${a.End ? '–' + hm(a.End) : ''}` : null].filter(Boolean).join(' · ')), a.Url ? h('a', { href: a.Url, target: '_blank', rel: 'noopener', style: { fontSize: '13px', color: 'var(--acc)' } }, a.Url) : null))))) : null,
			cancelled.length ? section(t('CancelledServices'), h('div', null, cancelled.flatMap((c) => c.Items.slice(0, 6).map((it) => tripRow(c.Provider, it, h('span', { class: 'dl bad' }, c.Lines[0])))))) : null,
			delayed.length ? section(t('DelayedServices'), h('div', null, delayed.flatMap((c) => c.Items.slice(0, 4).map((it) => tripRow(c.Provider, it, h('span', { class: 'end' }, h('span', { class: 'badge train' }, c.Lines[0]), h('span', { class: 'dl bad' }, delayText(it.Delay)))))))) : null,
		);
		return r.Refresh ?? 120;
	}, { interval: 120 });
	return () => task.Stop();
}
