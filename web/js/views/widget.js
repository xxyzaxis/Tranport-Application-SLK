import { h, icon, patch, toast } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { api, isAbort } from '../core/api.js';
import { store } from '../core/store.js';
import { usableIds } from '../core/catalog.js';
import { section, topBar, dropdown, searchField, placeRow, badge, empty, skeleton, note } from '../ui/components.js';
import { listWidgets, saveWidget, widgetName, dayKey, favKey } from '../core/widgets.js';
import { directionLabel } from './stop.js';

export function mount(el, args, ctx) {
	const id = Number(args[0]);
	let w = null;
	let cfg = {};
	let info = null;
	let ctl = null;
	let timer = 0;

	const head = h('div');
	const stopBox = h('div');
	const linesBox = h('div');
	const dirBox = h('div');
	const favBox = h('div');
	const displayBox = h('div');
	const results = h('div');
	const field = searchField({ placeholder: t('Search'), label: t('Search'), onInput: () => onSearch() });
	const saveBtn = h('button', { class: 'btn w', type: 'button', onclick: save }, icon('check'), t('WidgetSave'));
	const body = h('div', null, skeleton(4));
	patch(el, topBar({ title: t('WidgetEdit'), back: ctx.back }), body);

	listWidgets().then((list) => {
		w = list.find((x) => x.Id === id);
		if (!w) return patch(body, empty(t('WidgetGone'), 'info'));
		cfg = { Theme: 'auto', Opacity: 100, Time: 'both', Lines: [], Platform: '', Title: '', ...(w.Config || {}) };
		const pick = w.Kind === 'favorites' ? [favBox] : [stopBox, h('div', { class: 'searchbar' }, field.el), results, linesBox, dirBox];
		patch(body, head, ...pick, displayBox, h('div', { style: { padding: '12px 0 24px' } }, saveBtn));
		draw();
		loadInfo();
	});

	function onSearch() {
		clearTimeout(timer);
		const q = field.input.value.trim();
		if (q.length < 2) return patch(results);
		timer = setTimeout(async () => {
			ctl?.abort();
			ctl = new AbortController();
			try {
				const r = await api('/api/stops/search', { signal: ctl.signal, params: { q, providers: usableIds(null) } });
				patch(results, r.Places.length ? r.Places.slice(0, 8).map((p) => placeRow(p, () => pickStop({ Ids: p.Stops, Name: p.Name }), { departures: false, query: q })) : empty(t('NoResults'), 'search'));
			} catch (e) {
				if (!isAbort(e)) patch(results, empty(t('Error'), 'alert'));
			}
		}, 220);
	}

	function pickStop(stop) {
		cfg.Stop = stop;
		cfg.Lines = [];
		cfg.Platform = '';
		cfg.PlatformLabel = '';
		field.input.value = '';
		patch(results);
		info = null;
		draw();
		loadInfo();
	}

	async function loadInfo() {
		if (!cfg.Stop || w.Kind === 'favorites') return;
		const r = await api('/api/timetable', { params: { stops: cfg.Stop.Ids, date: dayKey(0) } }).catch(() => null);
		const items = r?.Items ?? [];
		const lines = [...new Map(items.map((d) => [String(d.Line.Name), d.Line])).values()].sort((a, b) => String(a.Name).localeCompare(String(b.Name), undefined, { numeric: true }));
		const stops = [...new Set(items.map((d) => d.Stop?.Id).filter(Boolean))];
		info = { Lines: lines, Platforms: stops.map((sid) => ({ Id: sid, Label: directionLabel(items, sid, sid) })) };
		draw();
	}

	const chip = (on, label, onclick) => h('button', { class: `chip ${on ? 'on' : ''}`, type: 'button', onclick }, label);

	function draw() {
		if (!w) return;
		patch(head, note(widgetName(w.Kind), null));
		const favs = store.Get('favorites').Stops;
		if (w.Kind === 'favorites') {
			const chosen = new Set(cfg.Stops?.length ? cfg.Stops : favs.slice(0, 4).map(favKey));
			patch(favBox, section(t('WidgetStops'), favs.length ? h('div', null, favs.map((f) => h('label', { class: 'sw-row' },
				h('div', { class: 'main' }, h('span', { class: 't1' }, f.Name)),
				h('input', { type: 'checkbox', class: 'tg', checked: chosen.has(favKey(f)) ? true : null, onchange: (e) => {
					if (e.target.checked) chosen.add(favKey(f));
					else chosen.delete(favKey(f));
					cfg.Stops = favs.map(favKey).filter((k) => chosen.has(k));
				} })))) : note(t('WidgetNoFavs'))));
		} else {
			patch(stopBox, section(t('WidgetStop'), h('div', null,
				h('div', { class: 'row' }, icon('pin'), h('div', { class: 'main' }, h('span', { class: 't1' }, cfg.Stop?.Name ?? t('WidgetPickStop')))),
				favs.length ? h('div', { class: 'chips', style: { margin: '4px -16px 6px' } }, favs.map((f) => chip(cfg.Stop && favKey(cfg.Stop) === favKey(f), f.Name, () => pickStop({ Ids: f.Ids, Name: f.Name })))) : null,
			)));
			patch(linesBox, info?.Lines.length ? section(t('Lines'), h('div', { class: 'chips', style: { margin: '0 -16px' } },
				chip(!cfg.Lines.length, t('AllLines'), () => { cfg.Lines = []; draw(); }),
				info.Lines.map((l) => chip(cfg.Lines.includes(String(l.Name)), badge(l), () => {
					const n = String(l.Name);
					cfg.Lines = cfg.Lines.includes(n) ? cfg.Lines.filter((x) => x !== n) : [...cfg.Lines, n];
					draw();
				})))) : null);
			patch(dirBox, info?.Platforms.length > 1 ? section(t('Direction'), h('div', { class: 'chips', style: { margin: '0 -16px' } },
				chip(!cfg.Platform, t('AllDirections'), () => { cfg.Platform = ''; cfg.PlatformLabel = ''; draw(); }),
				info.Platforms.map((p) => chip(cfg.Platform === p.Id, p.Label, () => { cfg.Platform = p.Id; cfg.PlatformLabel = p.Label; draw(); })))) : null);
		}
		const opacity = h('input', { type: 'range', min: '20', max: '100', step: '5', value: String(cfg.Opacity), 'aria-label': t('WidgetOpacity'), oninput: (e) => { cfg.Opacity = Number(e.target.value); pct.textContent = `${cfg.Opacity} %`; } });
		const pct = h('span', { class: 't2' }, `${cfg.Opacity} %`);
		const title = h('input', { type: 'text', class: 'textin', value: cfg.Title ?? '', placeholder: t('WidgetTitlePh'), 'aria-label': t('WidgetTitle'), oninput: (e) => { cfg.Title = e.target.value; } });
		patch(displayBox, section(t('Display'), h('div', null,
			w.Kind !== 'next' ? h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('WidgetTime'))), dropdown({ label: t('WidgetTime'), value: cfg.Time, options: [['both', t('WidgetTimeBoth')], ['clock', t('WidgetTimeClock')], ['countdown', t('WidgetTimeCountdown')]], onChange: (v) => { cfg.Time = v; } })) : null,
			h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('Theme'))), dropdown({ label: t('Theme'), value: cfg.Theme, options: [['auto', t('System')], ['light', t('Light')], ['dark', t('Dark')]], onChange: (v) => { cfg.Theme = v; } })),
			h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('WidgetOpacity')), pct), opacity),
			h('div', { class: 'sw-row col' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('WidgetTitle'))), title),
		)));
	}

	async function save() {
		if (!w) return;
		saveBtn.disabled = true;
		try {
			await saveWidget(w, cfg);
			toast(t('WidgetSaved'));
			ctx.back();
		} catch {
			toast(t('Error'));
		} finally {
			saveBtn.disabled = false;
		}
	}

	return () => {
		ctl?.abort();
		clearTimeout(timer);
	};
}
