import { cfg } from '../core/remote.js';
import { h, icon, patch, toast } from '../core/dom.js';
import { modern } from '../core/design.js';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { store } from '../core/store.js';
import { provider } from '../core/catalog.js';
import { LiveTask } from '../core/live.js';
import { normalize } from '../core/text.js';
import { hm, nowSec } from '../core/format.js';
import { departureRow, skeleton, empty, iconButton, note, badge, since, modeIcons, lineColor, dropdown, ticker, swallowClick, partialNote } from '../ui/components.js';
import { frame, movedSince, setStops, setVehicles, setLines, on, whenMap } from '../ui/map.js';
import { planned, stationSides } from '../core/sides.js';
import { favoriteDir, favoriteWhole, removeFavoriteStop, toggleFavoriteStop } from '../core/favorites.js';
import { stopHash, mapStopHash, vehicleItem, favoriteTrip, toggleFavoriteTrip, tripIdOf } from './shared.js';
import { addWatch, removeWatch, findWatch } from './notify.js';
import { bearing, meters } from '../core/motion.js';
import { current } from '../core/arrival.js';
import { pref, setPref } from '../core/prefs.js';
import { onClock } from '../core/clock.js';
import { statusNotes } from './home.js';

const centers = new Map();

async function cityCenter(providerId) {
	if (!centers.has(providerId)) {
		centers.set(providerId, api('/api/stops/major', { ttl: 3600000, params: { providers: [providerId] } }).then((r) => {
			const top = (r.Stops ?? []).slice(0, 6);
			if (top.length < 3) return null;
			return { Lat: top.reduce((a, x) => a + x.Lat, 0) / top.length, Lon: top.reduce((a, x) => a + x.Lon, 0) / top.length };
		}, () => null));
	}
	return centers.get(providerId);
}

function meanAngle(list) {
	if (!list.length) return null;
	const x = list.reduce((a, d) => a + Math.cos(d * Math.PI / 180), 0);
	const y = list.reduce((a, d) => a + Math.sin(d * Math.PI / 180), 0);
	if (Math.hypot(x, y) / list.length < 0.35) return null;
	return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

export function platformInfo(items, stopId, center) {
	const own = items.filter((d) => d.Stop?.Id === stopId);
	const at = own.find((d) => Number.isFinite(d.Stop?.Lat) && d.Stop.Lat !== 0);
	const pos = at ? { Lat: at.Stop.Lat, Lon: at.Stop.Lon } : null;
	const heading = pos ? meanAngle(own.filter((d) => d.Toward && d.Toward.Lat !== 0).map((d) => bearing(pos, d.Toward))) : null;
	const counts = new Map();
	for (const d of own) {
		const name = d.Via ?? d.Toward?.Name;
		if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
	}
	const via = [];
	for (const [n] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
		const k = normalize(n).split(',')[0].trim();
		if (!via.some((v) => normalize(v).split(',')[0].trim() === k)) via.push(n.split(',')[0].trim());
		if (via.length === 2) break;
	}
	let zone = null;
	if (center && pos && heading !== null && meters(pos, center) > 450) {
		let diff = Math.abs(bearing(pos, center) - heading) % 360;
		if (diff > 180) diff = 360 - diff;
		zone = diff < 60 ? 'ToCenter' : diff > 120 ? 'FromCenter' : null;
	}
	return { Id: stopId, Pos: pos, Heading: heading, Via: via, Zone: zone, Platform: own[0]?.Stop?.Platform ?? null, Name: own[0]?.Stop?.Name ?? '' };
}

function arrowIcon(deg) {
	const el = h('span', { class: 'dir-arrow', 'aria-hidden': 'true' });
	el.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 3l6 9h-4v9h-4v-9H6z"/></svg>';
	el.style.transform = `rotate(${Math.round(deg)}deg)`;
	return el;
}

function platformLabel(p) {
	const parts = [];
	if (p.Zone) parts.push(t(p.Zone));
	if (p.Via.length) parts.push(t('Toward', { name: p.Via.join(', ') }));
	return parts.join(' · ') || (p.Platform ? `${t('Platform')} ${p.Platform}` : p.Name);
}

export function todayKey(offsetDays = 0) {
	return Number(new Date((nowSec() + offsetDays * 86400) * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' }).replaceAll('-', ''));
}

export function directionLabel(items, stopId, fallback) {
	const heads = [...new Set(items.filter((d) => d.Stop?.Id === stopId).map((d) => d.Headsign).filter(Boolean))];
	if (heads.length) return `→ ${heads.slice(0, 2).join(', ')}${heads.length > 2 ? '…' : ''}`;
	return fallback;
}

function middle(stops) {
	const list = stops.filter((x) => Number.isFinite(x.Lat) && Number.isFinite(x.Lon) && Math.abs(x.Lat) > 1);
	const sum = (k) => list.reduce((a, x) => a + x[k], 0) / list.length;
	return list.length ? [sum('Lat'), sum('Lon')] : [NaN, NaN];
}

export function mount(el, args, ctx) {
	const ids = (args[0] ?? '').split(',').filter(Boolean);
	const providerIds = [...new Set(ids.map((id) => id.split(':')[0]))];
	const category = provider(providerIds[0])?.Category ?? 'city';
	const rail = category === 'rail';
	let mode = 'dep';
	let filter = '';
	let only = args[1] ?? '';
	const [lineProvider, lineId, lineTrip] = (args[2] ?? '').split('|');
	let line = lineId ? { Provider: lineProvider, Id: lineId } : null;
	const onLine = (d) => !line || (d.Provider === line.Provider && String(d.Line?.Id) === line.Id);
	let last = null;
	let offline = !navigator.onLine;
	let place = { Name: '', Stops: ids, Modes: [] };

	const title = h('h1', null, ' ');
	// With several directions at a stop only the chosen one becomes a favorite. When none is chosen, ask which.
	const favPlace = (id) => {
		const p = platforms.find((x) => x.Id === id);
		return p ? { ...place, Stops: [id], Lat: p.Pos?.Lat ?? place.Lat, Lon: p.Pos?.Lon ?? place.Lon, Dir: platformLabel(p) || place.Name } : place;
	};
	const station = () => [...new Set([...ids, ...platforms.map((p) => p.Id)])];
	const whole = () => favoriteWhole(station(), place);
	const ownDirs = () => station().map(favoriteDir).filter(Boolean);
	const drawStar = () => star.classList.toggle('on', !!whole() || (only ? !!favoriteDir(only) : ownDirs().length > 0));
	const star = iconButton('star', t('Favorites'), async () => {
		// Until all sides are known, a tap could favorite the whole station by mistake.
		if (!sides) await Promise.race([sidesKnown, new Promise((r) => setTimeout(r, 4000))]);
		if (stopped) return;
		if (platforms.length > 1 && (!only || whole())) return favMenu();
		const dirs = only ? [] : ownDirs();
		dirs.forEach(removeFavoriteStop);
		const added = dirs.length ? false : toggleFavoriteStop(only ? favPlace(only) : place, category, station());
		drawStar();
		toast(added ? t('Saved') : t('Removed'));
	}, !!favoriteWhole(ids) || (only ? !!favoriteDir(only) : ids.some(favoriteDir)), 'star');
	let closeFavMenu = () => {};
	function favMenu() {
		closeFavMenu();
		const marks = [];
		const line = (label, on, at) => {
			const b = h('button', { type: 'button', role: 'menuitemcheckbox', onclick: () => {
				toggleFavoriteStop(at(), category, station());
				marks.forEach((x) => x());
				drawStar();
			} }, icon('star', 's'), h('span', null, label));
			marks.push(() => b.setAttribute('aria-checked', on() ? 'true' : 'false'));
			marks.at(-1)();
			return b;
		};
		const menu = h('div', { class: 'dd-menu favmenu', role: 'menu', 'aria-label': t('FavDirs') }, h('p', null, t('FavDirs')),
			platforms.map((p) => line(platformLabel(p), () => !!favoriteDir(p.Id), () => favPlace(p.Id))), line(t('AllDirections'), () => !!whole(), () => place));
		document.body.append(menu);
		const r = star.getBoundingClientRect();
		menu.style.left = `${Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, r.right - menu.offsetWidth))}px`;
		menu.style.top = `${Math.min(r.bottom + 6, innerHeight - menu.offsetHeight - 8)}px`;
		const away = (e) => {
			if (e.type === 'keydown' ? e.key !== 'Escape' : menu.contains(e.target)) return;
			closeFavMenu();
			if (e.type !== 'keydown') swallowClick();
		};
		closeFavMenu = () => {
			menu.remove();
			removeEventListener('pointerdown', away, true);
			removeEventListener('keydown', away, true);
			closeFavMenu = () => {};
		};
		addEventListener('pointerdown', away, true);
		addEventListener('keydown', away, true);
		menu.querySelector('button').focus();
	}
	const watchKey = { Type: 'stop', StopId: ids[0] };
	const bell = iconButton('bell', t('NotifyDelays'), async () => {
		const w = findWatch(watchKey);
		if (w) {
			await removeWatch(w);
			bell.classList.remove('on');
			toast(t('NotifyOff'));
		} else if (await addWatch({ ...watchKey, Label: place.Name, ThresholdMin: store.Get('settings').Notify.Threshold })) {
			bell.classList.add('on');
			toast(t('NotifySet'));
		}
	}, !!findWatch(watchKey), 'live-only');
	const hasRt = providerIds.some((id) => provider(id)?.Capabilities.RealtimeDepartures);
	const hasVehicles = providerIds.some((id) => provider(id)?.Capabilities.VehiclePositions);
	const top = h('div', { class: 'top' }, iconButton('back', 'Back', ctx.back), title, hasRt ? bell : null, star);
	const sub = h('div', { class: 'kv' });
	const chips = h('div');
	const seg = rail ? h('div', { class: 'seg', style: { marginBottom: '6px' } },
		['dep', 'arr'].map((m) => h('button', { 'aria-pressed': m === mode ? 'true' : 'false', onclick: (e) => {
			mode = m;
			for (const b of seg.children) b.setAttribute('aria-pressed', b === e.currentTarget ? 'true' : 'false');
			patch(list, skeleton(6));
			task.Now();
		} }, t(m === 'dep' ? 'Departures' : 'Arrivals')))) : null;
	const filterInput = h('input', { type: 'search', placeholder: t('Direction'), 'aria-label': t('Direction'), autocomplete: 'off' });
	const filterBar = h('label', { class: 'search hide', style: { marginBottom: '6px' } }, icon('search', 's'), filterInput);
	filterInput.addEventListener('input', () => {
		filter = normalize(filterInput.value);
		draw();
	});
	const ttButton = !cfg('StopTimetable') ? null : h('button', { class: 'row', onclick: () => ctx.go(`timetable/${encodeURIComponent(ids.join(','))}`) }, icon('list'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('FullTimetable'))), icon('chev', 's'));
	const notes = h('div');
	// The operator's timetable has ended or not started yet: say so instead of only "no departures".
	const statusBox = h('div', null, statusNotes(providerIds.map((id) => provider(id)).filter(Boolean)));
	const sortBar = h('div', { class: modern ? '' : 'seg sm sortbar' });
	const sorts = [['time', 'S_SortTime'], ['fav', 'S_SortFav'], ['line', 'S_SortLine']];
	if (modern) sortBar.append(dropdown({ label: t('S_Sort'), value: pref('Dep.Sort'), options: sorts.map(([k, label]) => [k, t(label)]), onChange: (v) => {
		setPref('Dep.Sort', v);
		draw();
	} }));
	const lineBar = h('div');
	const list = h('div', { class: modern ? 'rows multi' : null }, skeleton(6));
	if (modern) patch(el, top, sub, chips, seg, statusBox, notes, lineBar, h('div', { class: 'depbar' }, filterBar, h('h2', null, rail ? '' : t('Departures')), sortBar), list, ttButton);
	else patch(el, top, sub, chips, seg, filterBar, statusBox, notes, lineBar, sortBar, list, ttButton);

	const favLine = (d) => store.Get('favorites').Lines.find((l) => l.Provider === d.Provider && l.Id === d.Line?.Id) ?? null;
	const trainNo = (d) => (d.Line?.Mode === 'train' ? d.Number : null);
	const isFav = (d) => !!(favLine(d) || favoriteTrip(d.Provider, d.Trip, trainNo(d)));
	function unfavorite(d) {
		const line = favLine(d);
		if (line) store.Update('favorites', (x) => { x.Lines = x.Lines.filter((l) => !(l.Provider === line.Provider && l.Id === line.Id)); });
		const trip = favoriteTrip(d.Provider, d.Trip, trainNo(d));
		if (trip) toggleFavoriteTrip({ Provider: trip.Provider, TripId: tripIdOf(d.Trip), Number: trip.Number ?? null });
		toast(t('Removed'));
		draw();
	}
	const row = (d) => mark(d, departureRow(d, () => ctx.go(`trip/${d.Provider}/${encodeURIComponent(d.Trip)}/${d.Seq}`), { showStop: false, showOperator: providerIds.length > 1, fav: isFav(d) ? () => unfavorite(d) : null }));
	const mark = (d, el) => {
		if (line && lineTrip && d.Trip === lineTrip) el.classList.add('thisbus');
		return el;
	};

	function visible(items) {
		let out = (only ? items.filter((d) => d.Stop?.Id === only) : items).filter(onLine);
		if (!pref('Dep.ShowCancelled')) out = out.filter((d) => d.Status !== 'cancelled' && d.Status !== 'skipped');
		const when = (d) => d.Predicted ?? d.Scheduled;
		const sort = pref('Dep.Sort');
		if (sort === 'line') out = [...out].sort((a, b) => String(a.Line.Name).localeCompare(String(b.Line.Name), undefined, { numeric: true }) || when(a) - when(b));
		if (sort === 'fav') out = [...out].sort((a, b) => (isFav(b) ? 1 : 0) - (isFav(a) ? 1 : 0) || when(a) - when(b));
		if (filter) out = out.filter((d) => normalize(`${d.Line.Name} ${d.Headsign} ${d.Number ?? ''}`).includes(filter));
		return out;
	}

	let center = null;
	cityCenter(providerIds[0]).then((c) => {
		center = c;
		draw();
	});
	let platforms = [];
	let chipKey = '';
	let sides = null;
	let later = false;
	const samples = new Map();
	let tellSides = () => {};
	const sidesKnown = new Promise((r) => { tellSides = r; });

	// All sides of the station, also those without a bus in the next hours. Where they lead is taken from
	// their next departure, whenever that is.
	async function loadSides() {
		const got = await stationSides(ids).catch(() => null);
		if (stopped) return;
		if (got) {
			sides = got;
			// A sign where buses only end has no departures of its own.
			if (only && got.size && !got.has(only)) {
				only = '';
				tellView();
			}
			draw();
		}
		tellSides();
		const now = nowSec();
		for (const [id, list] of got ?? []) {
			if (samples.has(id) || last?.Items.some((d) => d.Stop?.Id === id && d.Toward)) continue;
			const next = list.find((d) => d.Time > now) ?? list[0];
			const r = await api('/api/departures', { params: { stops: ids, from: next.Time - 1, limit: 80, window: 7200 } }).catch(() => null);
			if (stopped) return;
			for (const d of r?.Items ?? []) if (d.Stop?.Id && !samples.get(d.Stop.Id)?.some((x) => x.Id === d.Id)) samples.set(d.Stop.Id, [...(samples.get(d.Stop.Id) ?? []), d]);
		}
		draw();
	}

	const upcoming = () => {
		const now = nowSec() - 60;
		const list = only ? sides?.get(only) ?? [] : [...(sides?.values() ?? [])].flat().sort((a, b) => a.Time - b.Time);
		return list.filter((d) => d.Time >= now).slice(0, 40).map(planned);
	};

	function pick(id) {
		only = id;
		draw();
		tellView();
	}

	// Keeps the chosen direction and line in the address: it survives a reload and the other devices follow it.
	function tellView() {
		const hash = `#${stopHash(ids, only)}${line ? `${only ? '' : '/'}/${encodeURIComponent([line.Provider, line.Id, lineTrip].filter(Boolean).join('|'))}` : ''}`;
		if (hash === location.hash) return;
		history.replaceState(history.state, '', hash);
		dispatchEvent(new CustomEvent('navigated', { detail: hash }));
	}

	const onView = (e) => {
		const [p, id] = e.detail.Line.split('|');
		const was = line;
		only = e.detail.Only;
		line = id ? { Provider: p, Id: id } : null;
		draw();
		if (last && (was?.Id !== line?.Id || was?.Provider !== line?.Provider)) loadLines(last.Items);
	};
	addEventListener('stop-view', onView);

	function drawPlatforms() {
		const sel = (p) => !only || only === p.Id;
		const pts = platforms.filter((p) => p.Pos);
		if (pts.length) setStops(pts.map((p) => ({ Id: p.Id, Name: platformLabel(p), Lat: p.Pos.Lat, Lon: p.Pos.Lon, Sel: sel(p), Heading: p.Heading })));
	}

	function drawChips(items) {
		const stopIds = [...new Set([...(sides?.keys() ?? []), ...items.map((d) => d.Stop?.Id).filter(Boolean)])];
		platforms = stopIds.map((id) => platformInfo(items.some((d) => d.Stop?.Id === id && d.Toward) ? items : samples.get(id) ?? sides?.get(id) ?? items, id, center));
		drawPlatforms();
		if (stopIds.length < 2) {
			chipKey = '';
			return patch(chips);
		}
		const key = platforms.map((p) => `${p.Id}|${p.Heading}|${platformLabel(p)}`).join(';');
		if (key === chipKey) {
			[...chips.firstChild.children].forEach((b, i) => b.classList.toggle('on', i ? only === platforms[i - 1].Id : !only));
			return;
		}
		chipKey = key;
		const left = chips.firstChild?.scrollLeft ?? 0;
		patch(chips, ticker(h('div', { class: 'chips dirs tabsrow', style: modern ? null : { margin: '0 -16px 6px' } },
			h('button', { class: `chip ${only ? '' : 'on'}`, onclick: () => pick('') }, t('AllDirections')),
			platforms.map((p) => h('button', { class: `chip dir ${only === p.Id ? 'on' : ''}`, onclick: () => pick(p.Id), title: p.Name },
				p.Heading !== null ? arrowIcon(p.Heading) : null,
				h('span', null, platformLabel(p)),
			)))));
		chips.firstChild.scrollLeft = left;
	}

	function drawSort(show) {
		sortBar.hidden = !show;
		if (modern) return;
		const cur = pref('Dep.Sort');
		patch(sortBar, show ? sorts.map(([k, label]) => h('button', { 'aria-pressed': cur === k ? 'true' : 'false', onclick: () => {
			setPref('Dep.Sort', k);
			draw();
		} }, t(label))) : null);
	}

	function drawLine() {
		const d = line && last.Items.find(onLine);
		if (!line) return patch(lineBar);
		patch(lineBar, h('div', { class: 'onlyline' }, d ? badge(d.Line) : null, h('span', null, t('OnlyLine')), h('button', { class: 'lnk', type: 'button', onclick: () => {
			line = null;
			draw();
			loadLines(last.Items);
			tellView();
		} }, t('ShowAllLines'))));
	}

	function draw() {
		if (!last) return;
		drawChips(last.Items);
		drawStar();
		let items = visible(current(last.Items));
		const ahead = !items.length && !filter && mode === 'dep' ? visible(upcoming()).slice(0, 15) : [];
		if (ahead.length) items = ahead;
		drawLine();
		lineBar.nextSibling?.classList?.toggle('hide', !!line);
		drawSort(!line && last.Items.length > 1);
		filterBar.classList.toggle('hide', !!line || last.Items.length < 15);
		patch(list, ahead.length && !later && !offline ? note(t('LaterDepartures')) : null, items.length ? items.map(row) : empty(t('NoDepartures'), 'clock'));
		vehicles.Now();
	}

	function drawHeader(r) {
		const s = r.Stops[0];
		if (!s) return;
		place = { Name: s.Name, Stops: ids, Modes: [...new Set(r.Stops.flatMap((x) => x.Modes ?? []))], Lat: s.Lat, Lon: s.Lon };
		title.textContent = s.Name;
		const fetched = Math.max(0, ...(r.Realtime ?? []).map((x) => x.FetchedAt ?? 0));
		const status = offline ? h('span', { class: 'pill' }, icon('offline', 's'), t('Offline')) : r.Realtime?.length ? h('span', { class: 'pill live' }, h('span', { class: 'livedot' }), t('Live'), fetched ? [' · ', since(fetched)] : null) : h('span', { class: 'pill sched' }, t('Scheduled'));
		const lost = r.Stops.every((x) => !x.Lat && !x.Lon);
		patch(sub, ...modeIcons(place.Modes), status, lost ? h('span', { class: 'pill', title: t('NoLocationSub') }, icon('pin', 's'), t('NoLocation')) : null);
	}

	async function offlineTimetable(signal, days = 1) {
		const all = await Promise.all(Array.from({ length: days }, (_, i) => api('/api/timetable', { signal, params: { stops: ids, date: todayKey(i) } })));
		const r = all[0];
		const now = nowSec() - 60;
		const items = all.flatMap((x) => x.Items).filter((d) => d.Time >= now).sort((a, b) => a.Time - b.Time).slice(0, 60).map((d) => ({ ...d, Id: `${d.Trip}:${d.Seq}`, Scheduled: d.Time, Predicted: null, Delay: null, Status: 'scheduled' }));
		return { Items: items, Stops: r.Stops, Realtime: [], Errors: r.Errors };
	}

	async function loadLines(all) {
		const items = all.filter(onLine);
		const served = new Set(items.map((d) => d.Stop?.Id).filter(Boolean));
		const lines = [...new Map(items.map((d) => [`${d.Provider}|${d.Line.Id}`, d])).values()].slice(0, 14);
		lines.sort((a, b) => String(a.Line.Name).localeCompare(String(b.Line.Name), undefined, { numeric: true }));
		const got = await Promise.all(lines.map((d) => api(`/api/lines/${encodeURIComponent(d.Provider)}/${encodeURIComponent(d.Line.Id)}`, { ttl: 600000 }).then((l) => ({ d, l }), () => null)));
		const ok = got.filter((x) => x && x.l.Patterns.some((p) => p.ShapeExact));
		const n = ok.length;
		const bands = [];
		ok.forEach(({ d, l }, i) => {
			for (const p of l.Patterns) {
				if (!p.ShapeExact || !p.Stops.some((st) => served.has(st.Id))) continue;
				bands.push({ Shape: p.Shape, Color: lineColor(d.Line), K: i - (n - 1) / 2, Group: `${d.Provider}|${d.Line.Id}` });
			}
		});
		if (!stopped) setLines(bands);
	}

	let stopped = false;
	let first = true;
	let framed = false;
	const opened = Date.now();
	let prefetched = false;
	let sidesAsked = false;
	const task = new LiveTask(async (signal) => {
		let r;
		offline = !navigator.onLine;
		try {
			r = offline ? null : await api('/api/departures', { signal, params: { stops: ids, limit: rail ? Math.min(40, cfg('DepMax')) : cfg('DepMax'), mode, window: cfg(rail ? 'DepTrainHours' : 'DepHours') * 3600 } });
			if (r?.$Stale) offline = true;
		} catch (e) {
			if (e.name === 'AbortError') throw e;
			offline = true;
		}
		if (offline) {
			try {
				r = await offlineTimetable(signal);
			} catch (e) {
				if (e.name === 'AbortError') throw e;
				if (!r) {
					patch(notes, note(t('Offline'), t('Error')));
					patch(list);
					return 30;
				}
			}
		} else if (!prefetched) {
			prefetched = true;
			api('/api/timetable', { params: { stops: ids, date: todayKey() } }).catch(() => null);
		}
		later = false;
		if (!offline && r && !r.Items.length && mode === 'dep') {
			const next = await offlineTimetable(signal, 2).catch((e) => {
				if (e.name === 'AbortError') throw e;
				return null;
			});
			if (next?.Items.length) {
				r = { ...r, Items: next.Items.slice(0, 15), Stops: r.Stops.length ? r.Stops : next.Stops };
				later = true;
			}
		}
		document.documentElement.classList.toggle('offline', offline);
		last = r;
		drawHeader(r);
		const s = r.Stops[0];
		if (s && first && !offline) loadLines(r.Items);
		if (s && first) {
			first = false;
			if (!platforms.some((p) => p.Pos)) setStops(r.Stops.map((x) => ({ Id: x.Id, Name: x.Name, Lat: x.Lat, Lon: x.Lon, Sel: true })));
			const at = middle(r.Stops);
			whenMap().then(() => frame(at[0], at[1], r.Stops.map((x) => [x.Lat, x.Lon]), cfg('StopViewMin'), Math.max(cfg('StopViewMin'), cfg('StopViewMax'))));
		}
		patch(notes, partialNote(r), offline ? note(t('OfflineTimetable')) : later ? note(t('LaterDepartures')) : r.Errors.length && !r.Items.length ? note(t('Error')) : null);
		draw();
		if (!sides && !sidesAsked) {
			sidesAsked = true;
			loadSides().finally(() => { sidesAsked = !!sides; });
		}
		return offline ? 30 : r.Refresh ?? 60;
	}, { interval: 30, min: 10 });

	const vehicles = new LiveTask(async (signal) => {
		const s = last?.Stops?.[0];
		const est = (store.Get('settings').ShowEstimated && cfg('LabEstimated'));
		if (!s || offline || (!hasVehicles && !est)) {
			setVehicles([]);
			return 60;
		}
		const trips = new Set(visible(last.Items).map((d) => `${d.Provider}|${d.Trip}`));
		const span = rail ? 1.2 : 0.12;
		const bbox = [s.Lat - span, s.Lon - span * 1.5, s.Lat + span, s.Lon + span * 1.5];
		const r = await api('/api/vehicles', { signal, params: { bbox: bbox.map((x) => x.toFixed(4)), providers: providerIds, estimated: est ? 1 : 0, limit: 400 } });
		const coming = r.Vehicles.filter((v) => v.Trip && trips.has(`${v.Provider}|${v.Trip}`));
		setVehicles(coming.map(vehicleItem));
		if (!framed && coming.length) {
			framed = true;
			const order = new Map(visible(last.Items).map((d, i) => [`${d.Provider}|${d.Trip}`, i]));
			const near = (v) => Math.abs(v.Lat - s.Lat) < 0.012 && Math.abs(v.Lon - s.Lon) < 0.018;
			const next = coming.filter(near).sort((a, b) => order.get(`${a.Provider}|${a.Trip}`) - order.get(`${b.Provider}|${b.Trip}`)).slice(0, 2);
			const at = middle(last.Stops);
			if (next.length && !movedSince(opened)) whenMap().then(() => frame(at[0], at[1], [...last.Stops.map((x) => [x.Lat, x.Lon]), ...next.map((v) => [v.Lat, v.Lon])], cfg('StopViewMin') - .5, Math.max(cfg('StopViewMin'), cfg('StopViewMax'))));
		}
		return r.Refresh ?? 15;
	}, { interval: 15, min: 5 });

	const tick = setInterval(() => document.visibilityState === 'visible' && draw(), 15000);
	const offClock = onClock(() => draw());
	const goOnline = () => task.Now();
	addEventListener('online', goOnline);
	addEventListener('offline', goOnline);
	on('stop', (id, o) => {
		if (!id) return;
		if (platforms.some((p) => p.Id === id)) return pick(id);
		if (ids.includes(id)) return;
		ctx.go(mapStopHash(id, o), { replace: true });
	});
	on('vehicle', (id) => {
		if (!id) return;
		const [p, r] = id.split('|');
		const d = last?.Items.find((x) => x.Provider === p && x.Trip === r);
		ctx.go(`trip/${p}/${encodeURIComponent(r)}${d ? `/${d.Seq}` : ''}`);
	});

	return () => {
		closeFavMenu();
		removeEventListener('stop-view', onView);
		stopped = true;
		setLines([]);
		task.Stop();
		vehicles.Stop();
		clearInterval(tick);
		offClock();
		removeEventListener('online', goOnline);
		removeEventListener('offline', goOnline);
		on('stop', null);
		on('vehicle', null);
		setVehicles([]);
	};
}
