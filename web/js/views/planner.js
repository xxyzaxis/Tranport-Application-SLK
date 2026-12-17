import { h, icon, patch, toast } from '../core/dom.js';
import { modern } from '../core/design.js';
import { t, locale } from '../core/i18n.js';
import { api, isAbort } from '../core/api.js';
import { store } from '../core/store.js';
import { provider } from '../core/catalog.js';
import { allWays, chosenWays, setWays } from '../core/ways.js';
import { LiveTask } from '../core/live.js';
import { legPath } from '../core/path.js';
import { walkMeters, walkRoute } from '../core/streets.js';
import { lastPosition, requestPosition } from '../core/location.js';
import { hm, duration, dist, nowSec, delayText, walkMin, dayLabel } from '../core/format.js';
import { badge, section, skeleton, empty, topBar, iconButton, note, dropdown, lineColor, countdownEl } from '../ui/components.js';
import { resolve } from '../core/arrival.js';
import { pref, setPref, keepHistory } from '../core/prefs.js';
import { setRoute, setVehicles, fit, whenMap, on, popup, closePopup, setPin, setCursor } from '../ui/map.js';
import { majorFeed, stopsFeed, vehicleItem } from './shared.js';
import { cfg } from '../core/remote.js';

const state = { From: null, To: null, Time: null, Result: null, Open: -1 };
let mounted = null;
addEventListener('mirror-plan', (e) => {
	const p = e.detail ?? {};
	state.From = p.From ?? null;
	state.To = p.To ?? null;
	state.Time = p.Time ?? null;
	state.Result = null;
	mounted?.();
});

function placeLabel(p) {
	return p?.Label ?? '';
}

function sameJourney(a, b) {
	return a && b && a.From.Spec === b.From.Spec && a.To.Spec === b.To.Spec;
}

const WAY_ICON = { city: 'bus', rail: 'train', regional: 'coach' };

function defaultPlaces() {
	if (state.From || state.To) return;
	const pos = pref('Planner.From') === 'location' ? lastPosition() : null;
	if (pos) state.From = { Label: t('CurrentLocation'), Spec: `${pos.Lat.toFixed(5)},${pos.Lon.toFixed(5)}`, Lat: pos.Lat, Lon: pos.Lon, Icon: 'locate' };
	const to = pref('Planner.To');
	const fav = to ? store.Get('favorites').Stops.find((f) => f.Ids.join(',') === to) : null;
	if (fav) state.To = { Label: fav.Name, Spec: fav.Ids[0], Lat: fav.Lat, Lon: fav.Lon };
}

const pace = () => ({ slow: 1.3, fast: 0.8 }[pref('Planner.Pace')] ?? 1);
const onFoot = (meters) => Math.round(meters / 1.3 * pace());
const spot = (p) => (Number.isFinite(p?.Lat) ? [p.Lat, p.Lon] : null);

// Where each walk of a trip starts and ends.
function walkEnds(j, i, from, to) {
	return [spot(i ? j.Legs[i - 1].To : from), spot(j.Legs[i + 1]?.From ?? to)];
}

// Which stops can be walked to from a place, and how far it really is: around a river, a railway or a
// motorway, not across. The engine then chooses only among these.
async function stopsOnFoot(p, providers) {
	const at = spot(p);
	if (!at) return '';
	const max = pref('Planner.MaxWalk');
	const la = max / 110540, lo = max / (111320 * Math.cos(at[0] * Math.PI / 180));
	const r = await api('/api/stops/box', { ttl: 600000, params: { bbox: [at[0] - la, at[1] - lo, at[0] + la, at[1] + lo].map((x) => x.toFixed(4)), providers, children: 1 } }).catch(() => null);
	const list = (r?.Stops ?? []).map((s) => ({ s, D: Math.hypot((s.Lat - at[0]) / la, (s.Lon - at[1]) / lo) })).filter((x) => x.D <= 1).sort((a, b) => a.D - b.D).slice(0, 120).map((x) => x.s);
	const meters = await walkMeters(at, list.map((s) => [s.Lat, s.Lon]), max * 1.4);
	if (!meters) return '';
	// Even when no stop is in reach, the engine has to know that the streets were looked at.
	return list.map((s, i) => [s.Id, meters[i]]).filter((x) => Number.isFinite(x[1])).map(([id, m]) => `${id}~${Math.round(m)}`).join(',') || 'none:0~0';
}

const within = (ms, job, otherwise) => Promise.race([job, new Promise((ok) => setTimeout(() => ok(otherwise), ms))]);

// The engine guesses walks from the straight distance. Here they get their real way along the streets,
// and with it the time to leave, the time of arrival, and whether a change can still be made.
async function onStreets(j, from, to) {
	const ways = await Promise.all(j.Legs.map((l, i) => {
		if (l.Kind !== 'walk') return null;
		const [a, b] = walkEnds(j, i, from, to);
		return a && b ? walkRoute(a, b) : null;
	}));
	if (ways.some((w) => w?.None)) return null;
	const Legs = j.Legs.map((l, i) => (l.Kind !== 'walk' ? l : { ...l, Distance: Math.round(ways[i]?.Distance ?? l.Distance), Way: ways[i]?.Path ?? null, Guess: !ways[i] }));
	const out = { ...j, Legs, Walk: Legs.reduce((n, l) => n + (l.Kind === 'walk' ? l.Distance : 0), 0) };
	const first = Legs[0], last = Legs.at(-1);
	const rides = Legs.filter((l) => l.Kind === 'ride');
	out.Departure = first.Kind === 'walk' ? rides[0].Start - onFoot(first.Distance) : j.Departure;
	out.Arrival = last.Kind === 'walk' ? rides.at(-1).End + onFoot(last.Distance) : j.Arrival;
	out.Duration = out.Arrival - out.Departure;
	// Spare time at every change, after walking between the stops.
	out.Spare = Math.min(Infinity, ...rides.slice(1).map((b, n) => {
		const a = rides[n], mid = Legs[Legs.indexOf(b) - 1];
		return (b.Realtime?.Departure ?? b.Start) - (a.Realtime?.Arrival ?? a.End) - (mid.Kind === 'walk' ? onFoot(mid.Distance) : 0);
	}));
	out.TransferAtRisk = out.Spare < 120;
	return out;
}

// The trip most people would take: early there, little walking, few changes. A minute on foot counts as
// two, a change as five more minutes, a tight change as four more, one that will likely fail or a canceled ride as a lot.
function best(list) {
	const cost = (j) => j.Arrival + onFoot(j.Walk ?? 0) + j.Transfers * 300 + ((j.Spare ?? 120) < 45 ? 900 : j.TransferAtRisk ? 240 : 0) + (j.Cancelled ? 86400 : 0);
	return list.reduce((a, b) => (a && cost(a) <= cost(b) ? a : b), null);
}

function sortJourneys(list) {
	const by = pref('Planner.Sort');
	const key = by === 'fastest' ? (j) => j.Duration : by === 'transfers' ? (j) => j.Transfers * 1e6 + j.Arrival : by === 'walk' ? (j) => (j.Walk ?? 0) * 1e3 + j.Arrival : null;
	if (key) return [...list].sort((a, b) => key(a) - key(b));
	// The recommended trip comes first, the others stay in the order they leave.
	const top = best(list);
	return top ? [top, ...list.filter((j) => j !== top)] : list;
}

export function mount(el, args, ctx) {
	const fresh = sessionStorage.getItem('sp.newplan');
	sessionStorage.removeItem('sp.newplan');
	if (fresh) Object.assign(state, { From: null, To: null, Time: null, Result: null });
	defaultPlaces();
	let providers = chosenWays();
	const fromIn = h('input', { placeholder: t('From'), 'aria-label': t('From'), autocomplete: 'off', value: placeLabel(state.From) });
	const toIn = h('input', { placeholder: t('To'), 'aria-label': t('To'), autocomplete: 'off', value: placeLabel(state.To) });
	const sug = h('ul', { class: 'sug' });
	const pad = (n) => String(n).padStart(2, '0');
	const base = state.Time ? new Date(state.Time * 1000) : new Date();
	const today0 = new Date();
	today0.setHours(0, 0, 0, 0);
	let dayOffset = Math.max(0, Math.min(6, Math.round((new Date(base).setHours(0, 0, 0, 0) - today0.getTime()) / 86400000)));
	let hhmm = `${pad(base.getHours())}:${pad(Math.floor(base.getMinutes() / 10) * 10)}`;
	const dayOptions = Array.from({ length: 7 }, (_, i) => {
		const d = new Date(today0.getTime() + i * 86400000);
		return [String(i), i === 0 ? t('Today') : i === 1 ? t('Tomorrow') : d.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'numeric' })];
	});
	const timeOptions = Array.from({ length: 144 }, (_, i) => {
		const v = `${pad(Math.floor(i / 6))}:${pad((i % 6) * 10)}`;
		return [v, v];
	});
	const apply = () => {
		const [hh, mm] = hhmm.split(':').map(Number);
		const d = new Date(today0.getTime() + dayOffset * 86400000);
		d.setHours(hh, mm, 0, 0);
		state.Time = Math.floor(d.getTime() / 1000);
		nowChip.classList.remove('on');
		run();
	};
	const dayDd = dropdown({ label: t('Leave'), value: String(dayOffset), options: dayOptions, onChange: (v) => { dayOffset = +v; apply(); } });
	const timeDd = dropdown({ label: t('Leave'), value: hhmm, options: timeOptions, onChange: (v) => { hhmm = v; apply(); } });
	const timeIn = h('div', { style: { display: 'flex', gap: '6px', flex: 1, justifyContent: 'flex-end' } }, dayDd, timeDd);
	const nowChip = h('button', { class: `chip ${state.Time ? '' : 'on'}`, onclick: () => { state.Time = null; nowChip.classList.add('on'); run(); } }, icon('clock', 's'), t('LeaveNow'));
	const swap = h('button', { class: 'ib sw', 'aria-label': 'Swap', onclick: () => {
		[state.From, state.To] = [state.To, state.From];
		fromIn.value = placeLabel(state.From);
		toIn.value = placeLabel(state.To);
		drawPins();
		run();
	} }, icon('swap'));
	const ways = allWays();
	const wayText = (ids) => (ways.every((id) => ids.includes(id)) ? t('Way_all') : ids.map((id) => provider(id).Short).join(' + '));
	let wayTimer = 0;
	const wayDd = ways.length > 1 ? dropdown({ label: t('WaysTitle'), value: providers, multi: wayText, options: [['', t('Way_all'), 'route'], ...ways.map((id) => [id, provider(id).Short, WAY_ICON[provider(id).Category] ?? 'bus', t(`Way_${provider(id).Category}`)])], onChange: (v) => {
		providers = v;
		setWays(v);
		clearTimeout(wayTimer);
		wayTimer = setTimeout(() => {
			feed();
			run();
		}, 500);
	} }) : null;
	const directChip = h('button', { class: `chip ${pref('Planner.Direct') ? 'on' : ''}`, type: 'button', 'aria-pressed': pref('Planner.Direct') ? 'true' : 'false', onclick: () => direct(!pref('Planner.Direct')) }, t('DirectOnly'));
	function direct(on) {
		setPref('Planner.Direct', on);
		directChip.classList.toggle('on', on);
		directChip.setAttribute('aria-pressed', on ? 'true' : 'false');
		run();
	}
	const sign = (to) => (modern ? h('span', { class: `sym ${to ? 'to' : ''}`.trim() }, icon(to ? 'flag' : 'pin')) : h('span', { class: `mk ${to ? 'to' : ''}`.trim() }));
	const box = h('div', { class: 'pl' }, sign(false), fromIn, swap, h('span', { class: 'dv' }), sign(true), toIn);
	const results = h('div', { class: 'multi' });
	patch(el, topBar({ title: t('Planner') }), box, h('div', { class: 'pltime', style: { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '8px' } }, nowChip, timeIn), h('div', { class: 'plways' }, wayDd ? h('span', { class: 'lab' }, t('WaysTitle')) : null, wayDd, directChip), sug, results);

	let active = null, ctl = null, timer = 0, pickMode = null;

	function options(q) {
		const out = [];
		const pos = lastPosition();
		if (!q) {
			out.push({ Label: t('CurrentLocation'), Icon: 'locate', Current: true });
			out.push({ Label: t('PickOnMap'), Icon: 'map', Pick: true });
			for (const f of store.Get('favorites').Stops) out.push({ Label: `${f.Name}${f.Dir ? ` · ${f.Dir}` : ''}`, Spec: f.Ids[0], Icon: 'star', Lat: f.Lat, Lon: f.Lon });
			for (const r of store.Get('recent').Places) if (!out.some((o) => o.Label === r.Name)) out.push({ Label: r.Name, Spec: r.Stops[0], Icon: 'clock', Lat: r.Lat, Lon: r.Lon });
		}
		return out.slice(0, 9);
	}

	function showSug(list) {
		patch(sug, list.map((o) => h('li', null, h('button', { class: 'row', onmousedown: (e) => e.preventDefault(), onclick: () => choose(o) }, icon(o.Icon ?? 'pin'), h('div', { class: 'main' }, h('span', { class: 't1' }, o.Label), o.Sub ? h('span', { class: 't2' }, o.Sub) : null)))));
		results.classList.toggle('hide', list.length > 0);
	}

	function drawPins() {
		for (const [key, kind] of [['From', 'from'], ['To', 'to']]) {
			const p = state[key];
			setPin(kind, p && Number.isFinite(p.Lat) ? { Lat: p.Lat, Lon: p.Lon } : null);
		}
	}

	function setPlace(key, place, fromMap = false) {
		state[key] = { Label: place.Label, Spec: place.Spec, Lat: place.Lat, Lon: place.Lon };
		(key === 'From' ? fromIn : toIn).value = place.Label;
		patch(sug);
		results.classList.remove('hide');
		drawPins();
		if (key === 'From' && !state.To && !fromMap) toIn.focus();
		else run();
	}

	async function choose(o) {
		let place = o;
		if (o.Pick) {
			pickMode = active;
			patch(sug);
			results.classList.remove('hide');
			fromIn.blur();
			toIn.blur();
			ctx.setSnap?.('peek');
			setCursor('crosshair');
			toast(t('TapMap'));
			return;
		}
		if (o.Current) {
			try {
				const p = lastPosition() ?? await requestPosition();
				place = { Label: t('CurrentLocation'), Spec: `${p.Lat.toFixed(5)},${p.Lon.toFixed(5)}`, Lat: p.Lat, Lon: p.Lon };
			} catch {
				toast(t('LocationDenied'));
				return;
			}
		}
		const key = active;
		(key === 'From' ? fromIn : toIn).blur();
		setPlace(key, place);
	}

	for (const [input, key] of [[fromIn, 'From'], [toIn, 'To']]) {
		input.addEventListener('focus', () => {
			active = key;
			input.select();
			showSug(options(''));
		});
		input.addEventListener('blur', () => setTimeout(() => {
			if (document.activeElement !== fromIn && document.activeElement !== toIn) {
				patch(sug);
				results.classList.remove('hide');
				input.value = placeLabel(state[key]);
			}
		}, 150));
		input.addEventListener('input', () => {
			clearTimeout(timer);
			const q = input.value.trim();
			if (q.length < 2) return showSug(options(''));
			timer = setTimeout(async () => {
				ctl?.abort();
				ctl = new AbortController();
				const pos = lastPosition();
				try {
					const r = await api('/api/stops/search', { signal: ctl.signal, params: { q, providers, lat: pos?.Lat?.toFixed(3), lon: pos?.Lon?.toFixed(3) } });
					showSug(r.Places.slice(0, 8).map((p) => ({ Label: p.Name, Spec: p.Stops[0], Icon: p.Modes?.[0] ?? 'pin', Sub: p.Lines?.slice(0, 6).map((l) => l.Name).join(' · '), Lat: p.Lat, Lon: p.Lon })));
					if (!r.Places.length) patch(sug, h('li', null, empty(t('NoResults'), 'search')));
				} catch (e) {
					if (!isAbort(e)) showSug([]);
				}
			}, 200);
		});
	}

	const walkTime = (l) => onFoot(l.Distance);
	const walkText = (m) => Math.max(1, Math.round(onFoot(m) / 60));

	// The trip as one bar: every ride in the color of its line, walking and waiting between them, as long
	// as they take.
	function timeBar(j) {
		const out = [];
		let at = j.Departure;
		for (const l of j.Legs) {
			if (l.Kind === 'walk') {
				const n = walkText(l.Distance);
				out.push(h('span', { class: 'jb walk', style: { flexGrow: walkTime(l) }, 'data-tip': `${t('Walk')} ${n} ${t('Min')}` }, icon('walk', 's'), String(n)));
				at += walkTime(l);
				continue;
			}
			const wait = l.Start - at;
			if (out.length && wait >= 60) out.push(h('span', { class: 'jb wait', style: { flexGrow: wait }, 'data-tip': t('PS_Wait', { n: Math.round(wait / 60) }) }));
			const b = badge(l.Line);
			b.classList.add('jb', 'ride');
			b.style.flexGrow = Math.max(60, l.End - l.Start);
			out.push(b);
			at = l.End;
		}
		return out;
	}

	function legColor(l) {
		return lineColor(l.Line);
	}

	function detail(j, idx) {
		const favs = store.Get('favorites').Journeys;
		const isFav = favs.some((f) => sameJourney(f, state));
		const rides = j.Legs.filter((l) => l.Kind === 'ride');
		return h('div', { class: 'jdet fade' },
			j.Legs.map((l, i) => {
				const next = j.Legs[i + 1], prev = j.Legs[i - 1];
				if (l.Kind === 'walk') return h('div', { class: 'lg' }, h('div', { class: 'ic' }, icon('walk', 's'), h('span', { class: 'ln walk' })),
					h('div', { class: 'h' }, next ? t('PS_WalkTo', { name: next.From.Name }) : t('PS_WalkEnd')), h('div', { class: 's' }, `${l.Guess ? '≈ ' : ''}${walkText(l.Distance)} ${t('Min')} · ${dist(l.Distance)}${!i ? ` · ${t('PS_Leave', { time: hm(j.Departure) })}` : ''}`));
				const before = prev?.Kind === 'ride' ? prev : prev && i > 1 ? j.Legs[i - 2] : null;
				const wait = before ? Math.round((l.Start - before.End - (prev.Kind === 'walk' ? walkTime(prev) : 0)) / 60) : 0;
				return [before ? h('div', { class: 'xfer' }, icon('transfer', 's'), [t('Change'), wait > 0 ? t('PS_Wait', { n: wait }) : ''].filter(Boolean).join(' · ')) : null,
					h('button', { class: 'lg ride', style: { '--c': legColor(l) }, onclick: () => ctx.go(`trip/${l.Provider}/${encodeURIComponent(l.Trip)}/${l.FromSeq}`) },
						h('div', { class: 'ic' }, h('span', { class: 'pt' }), h('span', { class: 'ln' }), h('span', { class: 'pt' })),
						h('div', { class: 's stp' }, h('b', null, hm(l.Realtime.Departure ?? l.Start)), h('span', null, h('small', null, t('PS_Board')), h('strong', null, l.From.Name)), l.From.Platform ? h('span', { class: 'plt' }, `${t('Platform')} ${l.From.Platform}`) : null),
						h('div', { class: 'h' }, h('span', { class: 'mode' }, icon(l.Line.Mode, 's')), badge(l.Line), h('span', null, l.Headsign), h('span', { class: 'muted' }, `${l.Stops} ${t('Stops')} · ${Math.round((l.End - l.Start) / 60)} ${t('Min')}`), l.Realtime.Status === 'live' ? h('span', { class: 'livedot', 'aria-label': t('Live'), role: 'img' }) : null, l.Realtime.Status === 'cancelled' ? h('span', { class: 'tag cancel' }, t('Cancelled')) : l.Realtime.Delay >= 60 ? h('span', { class: `dl ${l.Realtime.Delay >= 300 ? 'bad' : ''}` }, icon('timer', 's'), delayText(l.Realtime.Delay)) : null),
						h('div', { class: 's stp' }, h('b', null, hm(l.Realtime.Arrival ?? l.End)), h('span', null, h('small', null, t('PS_Off')), h('strong', null, l.To.Name))),
					)];
			}),
			h('div', { style: { display: 'flex', gap: '8px', marginTop: '6px' } },
				h('button', { class: 'btn w', onclick: () => {
					store.Set('tracked', { Label: `${state.From.Label} → ${state.To.Label}`, Legs: rides.map((l) => ({ Provider: l.Provider, Trip: l.Trip, FromSeq: l.FromSeq, ToSeq: l.ToSeq, Line: l.Line, Headsign: l.Headsign })) });
					toast(t('Tracking'));
				} }, icon('track'), t('Track')),
				h('button', { class: `btn alt ${isFav ? 'on' : ''}`, 'aria-label': t('Favorites'), onclick: () => {
					store.Update('favorites', (f) => {
						f.Journeys = isFav ? f.Journeys.filter((x) => !sameJourney(x, state)) : [{ From: state.From, To: state.To }, ...f.Journeys].slice(0, 12);
					});
					toast(isFav ? t('Removed') : t('Saved'));
					draw();
				} }, icon('star')),
			),
		);
	}

	const shownTrip = () => sortJourneys(state.Result?.Journeys ?? [])[Math.max(0, state.Open)] ?? null;
	let mapTurn = 0;
	let wayOnly = false;
	let stopFeed = () => {};

	// The shown trip on the map: each ride in the color of its line along the road it really takes, dots for
	// the stops on the way, a dotted line for walking. Where the operator gives no road (trains), only the dots.
	async function showOnMap() {
		const turn = ++mapTurn;
		const j = state.From && state.To ? shownTrip() : null;
		// The signs of other stations would cover the way. Zoomed in, all stops are still there.
		if (!!j !== wayOnly) {
			wayOnly = !!j;
			feed();
		}
		if (!j) return setRoute(null, []);
		const rides = j.Legs.filter((l) => l.Kind === 'ride');
		const point = spot;
		const walks = j.Legs.map((l, i) => (l.Kind === 'walk' ? l.Way ?? walkEnds(j, i, state.From, state.To) : null)).filter((w) => w?.[0] && w[1]);
		const show = (legs) => {
			const parts = [...walks.map((Shape) => ({ Kind: 'walk', Shape, Color: '' })), ...legs.flatMap((x) => (x.Path ?? []).map((Shape) => ({ Kind: 'ride', Shape, Color: lineColor(x.l.Line) })))];
			const stop = (l, s, label, more) => ({ Id: s.Id, Lat: s.Lat, Lon: s.Lon, Color: lineColor(l.Line), Name: s.Name, Label: label, ...more });
			setRoute(parts.length ? { Parts: parts } : null, [
				...legs.flatMap((x) => x.Between.map((s) => stop(x.l, s, '', { Mid: true }))),
				...rides.flatMap((l) => [stop(l, l.To, `${l.To.Name}\n${hm(l.Realtime.Arrival ?? l.End)}`), stop(l, l.From, `${l.From.Name}\n${l.Line.Name} · ${hm(l.Realtime.Departure ?? l.Start)}`)]),
			]);
			return parts;
		};
		show([]);
		const ends = [point(state.From), point(state.To), ...rides.flatMap((l) => [point(l.From), point(l.To)])].filter(Boolean);
		const legs = await Promise.all(rides.map((l) => api(`/api/trips/${l.Provider}/${encodeURIComponent(l.Trip)}`, { ttl: 600000, params: { static: 1 } }).then((x) => ({ l, ...legPath(x, l.FromSeq, l.ToSeq) }), () => ({ l, Path: null, Between: [] }))));
		if (turn !== mapTurn || !mounted) return;
		const parts = show(legs);
		await whenMap();
		if (turn === mapTurn && mounted) fit([...ends, ...parts.flatMap((x) => x.Shape)], 16);
	}

	function draw() {
		const r = state.Result;
		if (!state.From || !state.To) {
			const favs = store.Get('favorites').Journeys;
			const recent = store.Get('recent').Plans;
			const row = (j, ic) => h('button', { class: 'row', onclick: () => {
				state.From = j.From;
				state.To = j.To;
				fromIn.value = j.From.Label;
				toIn.value = j.To.Label;
				run();
			} }, icon(ic), h('div', { class: 'main' }, h('span', { class: 't1' }, `${j.From.Label} → ${j.To.Label}`)), icon('chev', 's'));
			const stops = modern ? store.Get('favorites').Stops.slice(0, 5) : [];
			const places = modern ? store.Get('recent').Places.filter((p) => !stops.some((f) => f.Name === p.Name)).slice(0, 4) : [];
			const pick = (ic, label, o) => h('button', { class: 'row', onclick: () => {
				active = state.From ? 'To' : 'From';
				choose({ Label: label, ...o });
			} }, icon(ic), h('div', { class: 'main' }, h('span', { class: 't1' }, label)), icon('chev', 's'));
			return patch(results,
				modern ? h('p', { class: 'plhint' }, t('PlanHint')) : null,
				modern ? h('section', { class: 'sec' }, h('h2', null, t(state.From ? 'To' : 'From')),
					h('div', null, state.From ? null : pick('locate', t('CurrentLocation'), { Current: true }), pick('map', t('PickOnMap'), { Pick: true }),
						stops.map((f) => pick('star', `${f.Name}${f.Dir ? ` · ${f.Dir}` : ''}`, { Spec: f.Ids[0], Lat: f.Lat, Lon: f.Lon })),
						places.map((p) => pick('history', p.Name, { Spec: p.Stops[0], Lat: p.Lat, Lon: p.Lon })))) : null,
				favs.length ? section(t('Favorites'), h('div', null, favs.map((j) => row(j, 'star')))) : null,
				recent.length ? section(t('Recent'), h('div', null, recent.map((j) => row(j, 'clock')))) : null,
			);
		}
		if (!r) return patch(results, skeleton(4));
		if (r.Error === 'no-stops-nearby' || !r.Journeys.length) return patch(results, pref('Planner.Direct') ? [empty(t('NoDirect')), h('button', { class: 'btn w', type: 'button', onclick: () => direct(false) }, icon('transfer'), t('WithChange'))] : empty(t('NoJourneys')), r.WalkOnly ? note(`${t('Walk')} ${dist(r.WalkOnly.Distance)}`, `${walkMin(r.WalkOnly.Distance)} ${t('Min')}`) : null);
		patch(results,
			r.WalkOnly && r.WalkOnly.Duration < 900 ? h('div', { class: 'row' }, icon('walk'), h('div', { class: 'main' }, h('span', { class: 't1' }, `${t('Walk')} ${dist(r.WalkOnly.Distance)}`)), h('span', { class: 'tm' }, `${walkMin(r.WalkOnly.Distance)} ${t('Min')}`)) : null,
			sortJourneys(r.Journeys).map((j, i) => {
				const first = j.Legs.find((l) => l.Kind === 'ride');
				const dep = first ? { Scheduled: first.Start, Predicted: first.Realtime.Departure, Delay: first.Realtime.Delay, Status: first.Realtime.Status, LiveAt: first.Realtime.LiveAt } : null;
				const fresh = dep ? resolve(dep) : null;
				const live = fresh?.Live ? fresh.At : null;
				const wrap = h('div');
				const row = h('button', { class: `jr ${i === Math.max(0, state.Open) ? 'shown' : ''}`.trim(), 'aria-expanded': state.Open === i ? 'true' : 'false', onclick: () => {
					state.Open = state.Open === i ? -1 : i;
					draw();
					buses.Now();
					showOnMap();
				} },
					h('div', { class: 'a' }, h('span', { class: 'tt' }, `${hm(j.Departure)} – ${hm(j.Arrival)}`), !i && pref('Planner.Sort') === 'time' && r.Journeys.length > 1 ? h('span', { class: 'tag best' }, t('PS_Best')) : null, dayLabel(j.Departure) ? h('span', { class: 'tm' }, dayLabel(j.Departure)) : null, h('span', { class: 'du' }, duration(j.Duration))),
					h('div', { class: 'jbar' }, timeBar(j)),
					h('div', { class: 'meta' },
						first ? h('span', null, live ? h('span', { class: 'livedot', 'aria-label': t('Live'), role: 'img' }) : icon('clock', 's'), `${hm(live ?? first.Start)} ${first.From.Name}`, (live ?? first.Start) - nowSec() < 3600 ? [' · ', countdownEl(dep, 'cd')] : null) : null,
						h('span', null, icon('transfer', 's'), j.Transfers ? `${j.Transfers} ${j.Transfers === 1 ? t('Transfer') : t('Transfers')}` : t('Direct')),
						j.Walk > 50 ? h('span', null, icon('walk', 's'), `${walkText(j.Walk)} ${t('Min')}`) : null,
						j.Cancelled ? h('span', { class: 'tag cancel' }, t('Cancelled')) : null,
						j.TransferAtRisk ? h('span', { class: 'tag warn' }, icon('alert', 's'), t('TransferRisk')) : null,
					),
				);
				patch(wrap, row, state.Open === i ? detail(j, i) : null);
				return wrap;
			}),
		);
	}

	mounted = () => {
		fromIn.value = placeLabel(state.From);
		toIn.value = placeLabel(state.To);
		drawPins();
		run(true);
	};

	async function run(fromRemote = false) {
		state.Open = -1;
		if (!state.From || !state.To) return draw();
		state.Result = null;
		mapTurn++;
		setRoute(null, []);
		draw();
		ctl?.abort();
		ctl = new AbortController();
		if (keepHistory()) store.Update('recent', (r) => {
			r.Plans = [{ From: state.From, To: state.To, At: Date.now() }, ...r.Plans.filter((p) => !sameJourney(p, state))].slice(0, 6);
		});
		try {
			if (!fromRemote) dispatchEvent(new CustomEvent('plan-changed', { detail: { From: state.From, To: state.To, Time: state.Time } }));
			const run = ctl.signal;
			const [fromWalk, toWalk] = await within(7000, Promise.all([stopsOnFoot(state.From, providers), stopsOnFoot(state.To, providers)]), ['', '']);
			if (run.aborted) return;
			state.Result = await api('/api/plan', { signal: run, params: { from: state.From.Spec, to: state.To.Spec, fromWalk: fromWalk || undefined, toWalk: toWalk || undefined, time: state.Time ?? undefined, providers, limit: 8, transfers: pref('Planner.Direct') ? 0 : pref('Planner.MaxTransfers'), walk: pref('Planner.MaxWalk'), pace: { slow: 1.3, fast: 0.8 }[pref('Planner.Pace')] ?? undefined, change: pref('Planner.Change'), modes: pref('Planner.Modes') } });
			// A ride that takes more walking than going on foot the whole way helps nobody.
			const r = state.Result, { From, To } = state, { signal } = ctl;
			state.Result = null;
			// The streets load from the network. A slow one must not keep the trips waiting for long.
			const [walked, foot] = await within(6000, Promise.all([Promise.all(r.Journeys.map((j) => onStreets(j, From, To))), r.WalkOnly && spot(From) && spot(To) ? walkRoute(spot(From), spot(To)) : null]), [r.Journeys, null]);
			const Journeys = walked.filter(Boolean);
			if (signal.aborted) return;
			if (foot?.None) r.WalkOnly = null;
			else if (r.WalkOnly && foot) r.WalkOnly = { Distance: Math.round(foot.Distance), Duration: onFoot(foot.Distance) };
			if (r.WalkOnly) r.Journeys = Journeys.filter((j) => (j.Walk ?? 0) < r.WalkOnly.Distance);
			else r.Journeys = Journeys;
			// Leaving now, a bus that cannot be reached on foot in time is no help.
			const soon = state.Time ?? nowSec();
			const reachable = r.Journeys.filter((j) => j.Legs[0].Kind !== 'walk' || j.Departure >= soon - 90);
			if (reachable.length) r.Journeys = reachable;
			const most = cfg('PlanCount');
			if (r.Journeys.length > most) {
				const top = best(r.Journeys);
				r.Journeys = [...new Set([top, ...r.Journeys])].slice(0, most).sort((a, b) => a.Departure - b.Departure);
			}
			state.Result = r;
		} catch (e) {
			if (isAbort(e)) return;
			state.Result = { Journeys: [], Error: 'failed' };
		}
		draw();
		showPlan();
	}

	// The whole way on the map, so the stops along it are in view.
	function showPlan() {
		buses.Now();
		const pts = [state.From, state.To].filter((p) => Number.isFinite(p?.Lat)).map((p) => [p.Lat, p.Lon]);
		showOnMap();
		if (!shownTrip()) {
			if (pts.length === 2) whenMap().then(() => fit(pts, 15));
			return;
		}
		// On a phone the list makes room, so the way can be seen.
		if (!matchMedia('(min-width:900px)').matches) ctx.setSnap?.('half');
	}

	// No traffic on this map: only the buses and trains of the trip that is shown.
	const buses = new LiveTask(async (signal) => {
		const list = state.From && state.To ? [shownTrip()].filter(Boolean) : [];
		const now = nowSec();
		const rides = list.flatMap((j) => j.Legs).filter((l) => l.Kind === 'ride' && provider(l.Provider)?.Capabilities.VehiclePositions && l.Start < now + 5400 && (l.Realtime?.Arrival ?? l.End) > now - 60);
		if (!rides.length) {
			setVehicles([]);
			return 60;
		}
		const trips = new Set(rides.map((l) => `${l.Provider}|${l.Trip}`));
		const la = rides.flatMap((l) => [l.From.Lat, l.To.Lat]), lo = rides.flatMap((l) => [l.From.Lon, l.To.Lon]);
		const box = [Math.min(...la) - .12, Math.min(...lo) - .18, Math.max(...la) + .12, Math.max(...lo) + .18];
		const r = await api('/api/vehicles', { signal, params: { bbox: box.map((x) => x.toFixed(4)), providers: [...new Set(rides.map((l) => l.Provider))], estimated: 0 } });
		setVehicles(r.Vehicles.filter((v) => v.Trip && trips.has(`${v.Provider}|${v.Trip}`)).map(vehicleItem));
		return r.Refresh ?? 15;
	}, { interval: 15, min: 5 });

	function feed() {
		stopFeed();
		const stops = stopsFeed(providers), major = wayOnly ? () => {} : majorFeed(providers);
		stopFeed = () => {
			stops();
			major();
		};
	}
	feed();

	if (state.From && state.To && (!state.Result || nowSec() - (state.Result.Time ?? 0) > 120)) run(true);
	else {
		draw();
		showOnMap();
	}

	const fromPoint = (p) => (p.Stop ? { Label: p.Stop.Name, Spec: p.Stop.Id, Lat: p.Lat, Lon: p.Lon } : { Label: t('MapPoint'), Spec: `${p.Lat.toFixed(5)},${p.Lon.toFixed(5)}`, Lat: p.Lat, Lon: p.Lon });
	whenMap().then(drawPins);
	on('point', (p) => {
		if (pickMode) {
			const key = pickMode;
			pickMode = null;
			setCursor('');
			ctx.setSnap?.('half');
			setPlace(key, fromPoint(p), true);
			return;
		}
		const place = fromPoint(p);
		const pick = (key) => {
			closePopup();
			setPlace(key, place, true);
		};
		popup(p.Lat, p.Lon, h('div', { class: 'mpop-in' },
			h('div', { class: 'mpop-t' }, place.Label),
			h('div', { class: 'mpop-b' },
				h('button', { class: 'chip', onclick: () => pick('From') }, h('span', { class: 'mk' }), t('From')),
				h('button', { class: 'chip', onclick: () => pick('To') }, h('span', { class: 'mk to' }), t('To')),
			),
		));
	});

	// On a phone the keyboard would cover the map, and tapping a stop there is the quicker way.
	if (fresh && matchMedia('(min-width:900px)').matches) setTimeout(() => el.isConnected && mounted && (state.From ? toIn : fromIn).focus(), 380);
	else if (fresh) ctx.setSnap?.('half');

	return () => {
		mounted = null;
		clearTimeout(wayTimer);
		ctl?.abort();
		buses.Stop();
		setVehicles([]);
		stopFeed();
		on('point', null);
		closePopup();
		setCursor('');
		setPin('from', null);
		setPin('to', null);
		setRoute(null, []);
	};
}
