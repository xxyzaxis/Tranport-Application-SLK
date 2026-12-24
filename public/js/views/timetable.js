import { h, patch } from '../core/dom.js';
import { t, locale } from '../core/i18n.js';
import { api, isAbort } from '../core/api.js';
import { nowSec, hourLabel } from '../core/format.js';
import { badge, skeleton, empty, iconButton, note, staleNote, partialNote } from '../ui/components.js';
import { focus, setStops, whenMap } from '../ui/map.js';
import { todayKey, directionLabel } from './stop.js';

function parts(sec) {
	const f = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Bratislava' }).formatToParts(new Date(sec * 1000));
	return [+f.find((p) => p.type === 'hour').value, f.find((p) => p.type === 'minute').value];
}

function dayName(offset) {
	if (offset === 0) return t('Today');
	if (offset === 1) return t('Tomorrow');
	return new Date((nowSec() + offset * 86400) * 1000).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'Europe/Bratislava' });
}

export function mount(el, args, ctx) {
	const ids = (args[0] ?? '').split(',').filter(Boolean);
	let lineFilter = args[1] ?? '';
	let day = Math.max(0, Math.min(6, Number(args[2]) || 0));
	let only = '';
	let data = null;
	let ctl = null;

	const title = h('h1', null, t('Timetable'));
	const days = h('div', { class: 'chips', style: { margin: '0 -16px 6px' } });
	const lines = h('div');
	const dirs = h('div');
	const body = h('div', { class: 'multi' }, skeleton(8));
	patch(el, h('div', { class: 'top' }, iconButton('back', 'Back', ctx.back), title), days, lines, dirs, body);

	function drawDays() {
		patch(days, Array.from({ length: 7 }, (_, i) => h('button', { class: `chip ${i === day ? 'on' : ''}`, onclick: () => { day = i; drawDays(); load(); } }, dayName(i))));
	}

	// The chosen day and line stay in the address, so coming back from a trip shows them again.
	const keep = () => history.replaceState(history.state, '', `#timetable/${encodeURIComponent(ids.join(','))}/${encodeURIComponent(lineFilter)}/${day}`);

	function draw() {
		if (!data) return;
		if (location.hash.startsWith('#timetable/')) keep();
		const all = data.Items;
		const names = [...new Map(all.map((d) => [d.Line.Name, d.Line])).values()].sort((a, b) => String(a.Name).localeCompare(String(b.Name), undefined, { numeric: true }));
		if (lineFilter && !names.some((l) => l.Name === lineFilter)) lineFilter = '';
		patch(lines, names.length > 1 ? h('div', { class: 'chips', style: { margin: '0 -16px 6px' } },
			h('button', { class: `chip ${lineFilter ? '' : 'on'}`, onclick: () => { lineFilter = ''; draw(); } }, t('AllLines')),
			names.map((l) => h('button', { class: `chip ${lineFilter === l.Name ? 'on' : ''}`, onclick: () => { lineFilter = l.Name; draw(); } }, badge(l)))) : null);
		const byLine = lineFilter ? all.filter((d) => d.Line.Name === lineFilter) : all;
		const stopIds = [...new Set(byLine.map((d) => d.Stop?.Id).filter(Boolean))];
		if (only && !stopIds.includes(only)) only = '';
		patch(dirs, stopIds.length > 1 ? h('div', { class: 'chips', style: { margin: '0 -16px 6px' } },
			h('button', { class: `chip ${only ? '' : 'on'}`, onclick: () => { only = ''; draw(); } }, t('AllDirections')),
			stopIds.map((id) => h('button', { class: `chip ${only === id ? 'on' : ''}`, onclick: () => { only = id; draw(); } }, directionLabel(byLine, id, id)))) : null);
		const items = only ? byLine.filter((d) => d.Stop?.Id === only) : byLine;
		if (!items.length) return patch(body, staleNote(data), partialNote(data), empty(t('NoTimetable'), 'clock'));
		const now = nowSec();
		const [nowHour] = parts(now);
		const hours = new Map();
		for (const d of items) {
			const [hr, mm] = parts(d.Time);
			if (!hours.has(hr)) hours.set(hr, []);
			hours.get(hr).push({ d, mm });
		}
		const showBadge = !lineFilter && names.length > 1;
		body.classList.toggle('tt12', hourLabel(13) !== '13');
		patch(body, staleNote(data), partialNote(data), moved ? note(t('NoServiceThatDay', { day: dayName(moved.From) }), t('ShowingDay', { day: dayName(day) }), 'warn') : null, [...hours.entries()].sort((a, b) => a[0] - b[0]).map(([hr, list]) => h('div', { class: `tt-hour ${day === 0 && hr === nowHour ? 'now' : ''}`.trim() },
			h('b', null, hourLabel(hr)),
			h('div', { class: 'tt-mins' }, list.map(({ d, mm }) => h('button', { class: day === 0 && d.Time < now ? 'gone' : '', title: d.Headsign, onclick: () => ctx.go(`trip/${d.Provider}/${encodeURIComponent(d.Trip)}/${d.Seq}`) }, showBadge ? badge(d.Line) : null, h('span', null, mm)))),
		)));
		if (day === 0) body.querySelector('.tt-hour.now')?.scrollIntoView({ block: 'center' });
	}

	let moved = null;

	async function load(auto = false) {
		ctl?.abort();
		ctl = new AbortController();
		patch(body, skeleton(8));
		moved = null;
		try {
			data = await api('/api/timetable', { signal: ctl.signal, params: { stops: ids, date: todayKey(day) } });
			if (auto && !data.Items.length) {
				const from = day;
				for (let next = day + 1; next < 7; next++) {
					const r = await api('/api/timetable', { signal: ctl.signal, params: { stops: ids, date: todayKey(next) } });
					if (r.Items.length) {
						data = r;
						day = next;
						moved = { From: from };
						drawDays();
						break;
					}
				}
			}
			const s = data.Stops[0];
			if (s) {
				title.textContent = `${s.Name}`;
				setStops(data.Stops.map((x) => ({ Id: x.Id, Name: x.Name, Lat: x.Lat, Lon: x.Lon })));
				whenMap().then(() => focus(s.Lat, s.Lon, 16));
			}
			draw();
		} catch (e) {
			if (!isAbort(e)) patch(body, note(navigator.onLine ? t('Error') : t('Offline')));
		}
	}

	drawDays();
	load(true);
	return () => ctl?.abort();
}
