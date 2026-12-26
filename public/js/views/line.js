import { cfg } from '../core/remote.js';
import { h, icon, patch, toast } from '../core/dom.js';
import { modern } from '../core/design.js';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { store } from '../core/store.js';
import { provider } from '../core/catalog.js';
import { LiveTask } from '../core/live.js';
import { badge, lineColor, topBar, skeleton, empty, iconButton, ticker } from '../ui/components.js';
import { setRoute, setVehicles, fit, on, whenMap } from '../ui/map.js';
import { stopHash, vehicleItem } from './shared.js';

export function mount(el, args, ctx) {
	const [prov, routeId] = args;
	const p = provider(prov);
	let line = null, pattern = 0;
	const head = h('div');
	const body = h('div', { class: 'multi' }, skeleton(8));
	patch(el, head, body);
	const ctl = new AbortController();
	let task = null;

	const isFav = () => store.Get('favorites').Lines.some((l) => l.Provider === prov && l.Id === routeId);

	function draw() {
		const pt = line.Patterns[pattern];
		const color = lineColor(line);
		patch(head,
			h('div', { class: 'top' }, iconButton('back', 'Back', ctx.back), h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center', flex: 1, minWidth: 0 } }, badge(line, 'big'), h('h1', null, pt?.Headsign ?? line.Long, h('div', { class: 'sub' }, p?.Short ?? ''))),
				iconButton('star', t('Favorites'), () => {
					const fav = isFav();
					store.Update('favorites', (f) => {
						f.Lines = fav ? f.Lines.filter((l) => !(l.Provider === prov && l.Id === routeId)) : [{ Provider: prov, Id: routeId, Name: line.Name, Color: line.Color, TextColor: line.TextColor, Mode: line.Mode, Category: p?.Category, Destinations: line.Patterns.map((x) => x.Headsign).slice(0, 2) }, ...f.Lines];
					});
					toast(fav ? t('Removed') : t('Saved'));
					draw();
				}, isFav(), 'star')),
			line.Patterns.length > 1 ? ticker(h('div', { class: 'chips tabsrow', style: modern ? null : { margin: '0 -16px 6px' } }, line.Patterns.map((x, i) => h('button', { class: `chip ${i === pattern ? 'on' : ''}`, onclick: () => { pattern = i; draw(); } }, line.Patterns.some((y) => y !== x && y.Headsign === x.Headsign) ? `${x.Stops[0]?.Name ?? ''} → ${x.Headsign}` : `${t('Direction')} ${x.Headsign}`)))) : null,
		);
		if (!pt) return patch(body, empty(t('NoResults')));
		patch(body, h('ol', { class: 'tl', style: { '--c': color } }, pt.Stops.map((s) => h('li', null, h('span', { class: 'tt' }), h('span', { class: 'dot' }), h('button', { class: 'nm', style: { textAlign: 'left' }, onclick: () => ctx.go(stopHash([s.Id])) }, s.Name), h('button', { class: 'pf', 'aria-label': t('Timetable'), title: t('Timetable'), onclick: () => ctx.go(`timetable/${encodeURIComponent(s.Id)}/${encodeURIComponent(line.Name)}`) }, icon('list', 's'))))));
		setRoute(pt.ShapeExact && pt.Shape?.length ? { Shape: pt.Shape, Color: color } : null, pt.Stops.map((s) => ({ Id: s.Id, Lat: s.Lat, Lon: s.Lon, Color: color, Label: s.Name })));
		whenMap().then(() => fit(pt.Stops.map((s) => [s.Lat, s.Lon]), 15));
	}

	api(`/api/lines/${encodeURIComponent(prov)}/${encodeURIComponent(routeId)}`, { signal: ctl.signal, ttl: 600000 }).then((l) => {
		line = l;
		draw();
		const shape = l.Patterns.flatMap((x) => x.Shape);
		if (!shape.length) return;
		let s = 90, w = 180, n = -90, e = -180;
		for (const [la, lo] of shape) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo); }
		const live = p?.Capabilities.VehiclePositions;
		const est = !live && (store.Get('settings').ShowEstimated && cfg('LabEstimated'));
		if (!live && !est) return;
		task = new LiveTask(async (signal) => {
			const r = await api('/api/vehicles', { signal, params: { bbox: [s, w, n, e].map((x) => x.toFixed(4)), providers: [prov], estimated: est ? 1 : 0 } });
			const color = lineColor(line);
			setVehicles(r.Vehicles.filter((v) => v.Line?.Id === routeId).map(vehicleItem));
			return r.Refresh;
		}, { interval: 20 });
	}).catch((e) => e.name !== 'AbortError' && (patch(head, topBar({ title: t('Lines'), back: ctx.back })), patch(body, empty(t('Error')))));

	on('vehicle', (id) => {
		if (!id) return;
		const [pp, ref] = id.split('|');
		ctx.go(`trip/${pp}/${encodeURIComponent(ref)}`);
	});

	return () => {
		ctl.abort();
		task?.Stop();
		setRoute(null, []);
		setVehicles([]);
		on('vehicle', null);
	};
}
