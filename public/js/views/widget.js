import { h, icon, patch, toast } from '../core/dom.js';
import { widgetThemes } from './settings-items.js';
import { t } from '../core/i18n.js';
import { api, isAbort } from '../core/api.js';
import { store } from '../core/store.js';
import { usableIds } from '../core/catalog.js';
import { section, topBar, dropdown, searchField, placeRow, badge, empty, skeleton, note } from '../ui/components.js';
import { weekItems } from '../core/sides.js';
import { favKey, favOnly } from '../core/favorites.js';
import { listWidgets, saveWidget, pickedStops, widgetName, dayKey, typeOf, TYPES, STYLES, widgetDefaults } from '../core/widgets.js';
import { on, setStops, focus, whenMap } from '../ui/map.js';
import { stopsFeed, majorFeed } from './shared.js';
import { directionLabel } from './stop.js';

const TYPE_ICON = { next: 'timer', departures: 'list', timetable: 'clock', route: 'route', nearby: 'locate', favorites: 'star', alerts: 'alert' };

export function mount(el, args, ctx) {
	const id = Number(args[0]);
	let w = null;
	let cfg = {};
	let info = null;
	let target = 'Stop';
	let ctl = null;
	let timer = 0;

	const typeBox = h('div');
	const pickBox = h('div');
	const linesBox = h('div');
	const dirBox = h('div');
	const extraBox = h('div');
	const displayBox = h('div');
	const results = h('div');
	const field = searchField({ placeholder: t('Search'), label: t('Search'), onInput: () => onSearch() });
	const searchWrap = h('div', { class: 'searchbar' }, field.el);
	const saveBtn = h('button', { class: 'btn w', type: 'button', onclick: save }, icon('check'), t('WidgetSave'));
	const body = h('div', null, skeleton(4));
	patch(el, topBar({ title: t('WidgetEdit'), back: ctx.back }), body);

	const feed = stopsFeed(usableIds(null), { platforms: true });
	const majors = majorFeed(usableIds(null));
	on('point', (p) => {
		if (!w || !p.Stop) return toast(t('WidgetTapStop'));
		const type = typeOf({ ...w, Config: cfg });
		if (!['next', 'departures', 'timetable', 'route'].includes(type)) return;
		pickStop({ Ids: p.Stop.Ids ?? [p.Stop.Id], Name: p.Stop.Name, Lat: p.Lat, Lon: p.Lon }, p.Stop.Major ? '' : p.Stop.Id);
		ctx.setSnap?.('half');
	});

	listWidgets().then((list) => {
		w = list.find((x) => x.Id === id);
		if (!w) return patch(body, empty(t('WidgetGone'), 'info'));
		cfg = { ...widgetDefaults(), Lines: [], Platform: '', Title: '', ...(w.Config || {}) };
		if (w.Kind === 'board' && !w.Config?.Style) cfg.Style = 'board';
		cfg.Type = typeOf(w);
		patch(body, typeBox, pickBox, searchWrap, results, linesBox, dirBox, extraBox, displayBox, h('div', { style: { padding: '12px 0 24px' } }, saveBtn));
		draw();
		loadInfo();
		const s = cfg.Stop ?? cfg.From;
		if (s?.Lat) whenMap().then(() => focus(s.Lat, s.Lon, 16));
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
				patch(results, r.Places.length ? r.Places.slice(0, 8).map((p) => placeRow(p, () => pickStop({ Ids: p.Stops, Name: p.Name, Lat: p.Lat, Lon: p.Lon }), { departures: false, query: q })) : empty(t('NoResults'), 'search'));
			} catch (e) {
				if (!isAbort(e)) patch(results, empty(t('Error'), 'alert'));
			}
		}, 220);
	}

	function pickStop(stop, platform = '', label = '') {
		field.input.value = '';
		patch(results);
		if (cfg.Type === 'route') {
			cfg[target === 'To' ? 'To' : 'From'] = stop;
			target = target === 'To' ? 'From' : cfg.To ? 'From' : 'To';
		} else {
			cfg.Stop = stop;
			cfg.Lines = [];
			cfg.Line = '';
			cfg.Head = '';
			cfg.Platform = platform;
			cfg.PlatformLabel = label;
			info = null;
			loadInfo();
		}
		showPicked();
		draw();
	}

	function showPicked() {
		const pts = [cfg.Stop, cfg.From, cfg.To].filter((s) => s?.Lat);
		setStops(pts.map((s) => ({ Id: s.Ids[0], Name: s.Name, Lat: s.Lat, Lon: s.Lon, Sel: true })));
	}

	async function loadInfo() {
		if (!cfg.Stop || !['next', 'departures', 'timetable'].includes(cfg.Type)) return;
		const stop = cfg.Stop;
		const [r, items] = await Promise.all([api('/api/timetable', { params: { stops: stop.Ids, date: dayKey(0) } }).catch(() => null), weekItems(stop.Ids).catch(() => [])]);
		if (cfg.Stop !== stop) return;
		const lines = [...new Map(items.map((d) => [String(d.Line.Name), d.Line])).values()].sort((a, b) => String(a.Name).localeCompare(String(b.Name), undefined, { numeric: true }));
		const stops = [...new Set(items.map((d) => d.Stop?.Id).filter(Boolean))];
		info = { Lines: lines, Items: items, Platforms: stops.map((sid) => ({ Id: sid, Label: directionLabel(items, sid, sid) })) };
		if (cfg.Platform) {
			const own = info.Platforms.find((p) => p.Id === cfg.Platform);
			// This week's timetable may not have the chosen direction; the choice stays.
			if (own) cfg.PlatformLabel ||= own.Label;
			else info.Platforms.push({ Id: cfg.Platform, Label: cfg.PlatformLabel || cfg.Platform });
		}
		if (!cfg.Stop.Lat && r?.Stops?.[0]) Object.assign(cfg.Stop, { Lat: r.Stops[0].Lat, Lon: r.Stops[0].Lon });
		draw();
	}

	const chip = (on, label, onclick) => h('button', { class: `chip ${on ? 'on' : ''}`, type: 'button', onclick }, label);
	const chips = (...kids) => h('div', { class: 'chips', style: { margin: '0 -16px 6px' } }, ...kids);

	function stopRow(label, stop, key) {
		const active = target === key;
		const choose = () => {
			target = key;
			ctx.setSnap?.('peek');
			toast(t('WidgetTapStop'));
			draw();
		};
		return h('div', { class: `pickfield ${active ? 'on' : ''} ${stop ? '' : 'empty'}`.trim() },
			h('button', { class: 'pf-main', type: 'button', onclick: () => { target = key; draw(); field.input.focus(); } },
				icon('pin', 's'),
				h('span', { class: 'pf-text' }, h('span', { class: 'pf-label' }, label), h('span', { class: 'pf-value' }, stop?.Name ?? t('WidgetPickStop')))),
			h('button', { class: 'chip', type: 'button', onclick: choose }, icon('map', 's'), t('WidgetPickMap')));
	}

	function draw() {
		if (!w) return;
		const type = cfg.Type;
		const favs = store.Get('favorites').Stops;
		patch(typeBox, section(t('WidgetType'), chips(TYPES.map((k) => chip(type === k, [icon(TYPE_ICON[k], 's'), h('span', null, widgetName(k))], () => {
			cfg.Type = k;
			target = k === 'route' ? 'From' : 'Stop';
			info = null;
			draw();
			loadInfo();
		})))));
		const picking = ['next', 'departures', 'timetable', 'route'].includes(type);
		searchWrap.hidden = !picking;
		if (!picking) patch(results);
		if (type === 'route') {
			patch(pickBox, section(t('WidgetStop'), h('div', null, stopRow(t('From'), cfg.From, 'From'), stopRow(t('To'), cfg.To, 'To'),
				favs.length ? chips(favs.map((f) => chip(false, `${f.Name}${f.Dir ? ` · ${f.Dir}` : ''}`, () => pickStop({ Ids: f.Ids, Name: f.Name, Lat: f.Lat, Lon: f.Lon })))) : null)));
		} else if (picking) {
			patch(pickBox, section(t('WidgetStop'), h('div', null, stopRow(t('WidgetStop'), cfg.Stop, 'Stop'),
				favs.length ? chips(favs.map((f) => chip(cfg.Stop && cfg.Stop.Ids.join(',') === f.Ids.join(',') && (cfg.Platform ?? '') === favOnly(f), `${f.Name}${f.Dir ? ` · ${f.Dir}` : ''}`, () => pickStop({ Ids: f.Ids, Name: f.Name, Lat: f.Lat, Lon: f.Lon }, favOnly(f), f.Dir ?? '')))) : null)));
		} else if (type === 'favorites') {
			const picked = pickedStops(cfg.Stops, favs);
			const chosen = new Set((picked.length ? picked : favs.slice(0, 4)).map(favKey));
			patch(pickBox, section(t('WidgetStops'), favs.length ? h('div', null, favs.map((f) => h('label', { class: 'sw-row' },
				h('div', { class: 'main' }, h('span', { class: 't1' }, f.Name), f.Dir ? h('span', { class: 't2' }, f.Dir) : null),
				h('input', { type: 'checkbox', class: 'tg', checked: chosen.has(favKey(f)) ? true : null, onchange: (e) => {
					if (e.target.checked) chosen.add(favKey(f));
					else chosen.delete(favKey(f));
					cfg.Stops = favs.map(favKey).filter((k) => chosen.has(k));
				} })))) : note(t('WidgetNoFavs'))));
		} else {
			patch(pickBox, note(t(type === 'nearby' ? 'WidgetNearbyNote' : 'WidgetAlertsNote')));
		}
		const stopKind = type === 'next' || type === 'departures' || type === 'timetable';
		patch(linesBox, stopKind && info?.Lines.length ? section(type === 'next' ? t('WidgetLine') : t('Lines'), chips(
			chip(type === 'next' ? !cfg.Line : !cfg.Lines.length, t('AllLines'), () => { cfg.Line = ''; cfg.Lines = []; cfg.Head = ''; draw(); }),
			info.Lines.map((l) => {
				const n = String(l.Name);
				const sel = type === 'next' ? cfg.Line === n : cfg.Lines.includes(n);
				return chip(sel, badge(l), () => {
					cfg.Head = '';
					if (type === 'next') cfg.Line = sel ? '' : n;
					else cfg.Lines = sel ? cfg.Lines.filter((x) => x !== n) : [...cfg.Lines, n];
					draw();
				});
			}))) : null);
		const chosenLines = type === 'next' ? (cfg.Line ? [cfg.Line] : []) : cfg.Lines;
		if (!chosenLines.length) cfg.Head = '';
		const everywhere = chip(!cfg.Head && !cfg.Platform, t('AllDirections'), () => {
			Object.assign(cfg, { Head: '', Platform: '', PlatformLabel: '' });
			draw();
		});
		if (stopKind && info && chosenLines.length && !cfg.Platform) {
			const counts = new Map();
			for (const d of info.Items) if (chosenLines.includes(String(d.Line.Name)) && d.Headsign) counts.set(d.Headsign, (counts.get(d.Headsign) ?? 0) + 1);
			const heads = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
			if (cfg.Head && !heads.includes(cfg.Head)) heads.push(cfg.Head);
			patch(dirBox, heads.length > 1 || cfg.Head ? section(t('Direction'), chips(everywhere, heads.map((n) => chip(cfg.Head === n, `→ ${n}`, () => { cfg.Head = n; draw(); })))) : null);
		} else {
			const platforms = info?.Platforms ?? [];
			patch(dirBox, stopKind && (platforms.length > 1 || cfg.Platform) ? section(t('Direction'), chips(everywhere, platforms.map((p) => chip(cfg.Platform === p.Id, p.Label, () => { cfg.Platform = p.Id; cfg.PlatformLabel = p.Label; draw(); })))) : null);
		}
		patch(extraBox, type === 'route' ? section(t('WidgetReturn'), h('div', { class: 'sw-row' },
			h('div', { class: 'main' }, h('span', { class: 't1' }, t('WidgetReturn'))),
			dropdown({ label: t('WidgetReturn'), value: cfg.ReturnAt == null || cfg.ReturnAt === '' ? '' : String(cfg.ReturnAt), options: [['', t('WidgetReturnOff')], ...[10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((n) => [String(n), `${n}:00`])], onChange: (v) => { cfg.ReturnAt = v === '' ? null : Number(v); } }))) : null);
		const opacity = h('input', { type: 'range', min: '20', max: '100', step: '5', value: String(cfg.Opacity), 'aria-label': t('WidgetOpacity'), oninput: (e) => { cfg.Opacity = Number(e.target.value); pct.textContent = `${cfg.Opacity} %`; } });
		const pct = h('span', { class: 't2' }, `${cfg.Opacity} %`);
		const title = h('input', { type: 'text', class: 'textin', value: cfg.Title ?? '', placeholder: t('WidgetTitlePh'), 'aria-label': t('WidgetTitle'), oninput: (e) => { cfg.Title = e.target.value; } });
		patch(displayBox, section(t('Display'), h('div', null,
			['departures', 'route', 'nearby', 'favorites'].includes(type) ? h('div', { class: 'sw-row col' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('WidgetStyle'))), h('div', { class: 'seg sm', role: 'radiogroup', 'aria-label': t('WidgetStyle') }, STYLES.map((k) => h('button', { type: 'button', role: 'radio', 'aria-checked': (cfg.Style ?? 'standard') === k ? 'true' : 'false', onclick: (e) => { cfg.Style = k; for (const b of e.currentTarget.parentNode.children) b.setAttribute('aria-checked', b === e.currentTarget ? 'true' : 'false'); } }, t(`WStyle_${k}`))))) : null,
			['departures', 'next', 'favorites'].includes(type) ? h('label', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('WidgetOnlyFav')), h('span', { class: 't2' }, t('WidgetOnlyFavDesc'))), h('input', { type: 'checkbox', class: 'tg', checked: cfg.OnlyFav ? true : null, 'aria-label': t('WidgetOnlyFav'), onchange: (e) => { cfg.OnlyFav = e.target.checked; } })) : null,
			!['alerts', 'timetable'].includes(type) ? h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('WidgetTime'))), dropdown({ label: t('WidgetTime'), value: cfg.Time, options: [['both', t('WidgetTimeBoth')], ['clock', t('WidgetTimeClock')], ['countdown', t('WidgetTimeCountdown')]], onChange: (v) => { cfg.Time = v; } })) : null,
			h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('Theme'))), dropdown({ label: t('Theme'), value: cfg.Theme, options: widgetThemes(), onChange: (v) => { cfg.Theme = v; } })),
			h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('WidgetOpacity')), pct), opacity),
			h('div', { class: 'sw-row col' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('WidgetTitle'))), title),
		)));
	}

	async function save() {
		if (!w) return;
		if (cfg.Type === 'route' && (!cfg.From || !cfg.To)) return toast(t('WidgetPickStop'));
		if (['next', 'departures', 'timetable'].includes(cfg.Type) && !cfg.Stop) return toast(t('WidgetPickStop'));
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
		on('point', null);
		feed();
		majors();
		setStops([]);
	};
}
