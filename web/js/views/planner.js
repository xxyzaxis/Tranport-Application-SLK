import { h, icon, patch, toast } from '../core/dom.js';
import { modern } from '../core/design.js';
import { t, lang, locale } from '../core/i18n.js';
import { api, isAbort } from '../core/api.js';
import { findPlaces } from '../core/find.js';
import { store } from '../core/store.js';
import { city, provider } from '../core/catalog.js';
import { addWays, allWays, chosenWays, cityToOffer, cityWithoutBuses, setWays } from '../core/ways.js';
import { confirmDialog } from '../ui/dialog.js';
import { abroad, countryName, countryOf } from '../core/abroad.js';
import { LiveTask } from '../core/live.js';
import { legPath } from '../core/path.js';
import { keepStreets, releaseStreets, stopPlaces, walkMeters, walkRoute } from '../core/streets.js';
import { statusNotes } from './home.js';
import { currentPlan, dropPlan, newPlan, pickTrip, rivals } from '../core/plans.js';
import { lastPosition, requestPosition } from '../core/location.js';
import { hm, duration, dist, nowSec, delayText, walkMin, dayLabel } from '../core/format.js';
import { badge, section, skeleton, empty, topBar, iconButton, note, dropdown, lineColor, countdownEl, partialNote } from '../ui/components.js';
import { resolve } from '../core/arrival.js';
import { pref, setPref, keepHistory } from '../core/prefs.js';
import { setTrafficFocus, setRoute, setVehicles, fit, whenMap, on, popup, closePopup, setPin, setCursor } from '../ui/map.js';
import { majorFeed, openTrip, stopsFeed, vehicleItem } from './shared.js';
import { openVoice, voiceSupported } from '../ui/voice.js';
import { cfg } from '../core/remote.js';
import { eventsAlong, onTraffic } from '../core/traffic.js';
import { signOf, signUrl } from '../core/signs.js';

// Plan: the shared plan shown here. Want: the trip of it that was opened, on this or another device.
export const state = { From: null, To: null, Time: null, Result: null, Open: -1, Plan: '', Rev: 0, Want: null, Ways: null, Own: false };
let mounted = null;
addEventListener('mirror-plan', (e) => {
	const p = e.detail ?? {};
	state.From = p.From ?? null;
	state.To = p.To ?? null;
	state.Time = p.Time ?? null;
	Object.assign(state, { Result: null, Plan: '', Rev: 0, Want: null, Ways: null, Own: !!p.Own });
	mounted?.();
});

// Takes over the plan the devices share. Returns false when it is already the one shown.
function loadPlan(p) {
	if (!p || (p.Id === state.Plan && p.Rev <= state.Rev)) return false;
	const same = p.Id === state.Plan;
	Object.assign(state, { From: p.From, To: p.To, Time: p.Time ?? null, Plan: p.Id, Rev: p.Rev, Ways: p.Ways ?? null, Want: p.Pick && p.Trip ? { Key: p.Pick, Trip: p.Trip, At: p.Rev / 1000 } : null, Own: false });
	if (!same) state.Result = null;
	return true;
}

function placeLabel(p) {
	return p?.Label ?? '';
}

function sameJourney(a, b) {
	const same = (x, y) => x.Spec === y.Spec || (isHere(x) && isHere(y));
	return a && b && same(a.From, b.From) && same(a.To, b.To);
}

const WAY_ICON = { city: 'bus', rail: 'train', regional: 'coach' };

// Times are those of Slovakia, whatever the phone is set to.
const WALL = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Bratislava', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
function wall(sec) {
	const x = Object.fromEntries(WALL.formatToParts(new Date(sec * 1000)).map((p) => [p.type, Number(p.value)]));
	return { Day: Date.UTC(x.year, x.month - 1, x.day) / 86400000, Min: x.hour * 60 + x.minute };
}

function atWall(day, min) {
	const want = day * 86400 + min * 60;
	let sec = want;
	for (let i = 0; i < 2; i++) {
		const got = wall(sec);
		sec += want - (got.Day * 86400 + got.Min * 60);
	}
	return sec;
}

const isHere = (p) => !!p && (p.Current || p.Label === t('CurrentLocation'));

// "My location" means where the person is now, not where they were when it was picked or saved.
async function whereNow(p) {
	const last = lastPosition();
	const pos = last && Date.now() - last.At < 60000 ? last : await requestPosition({ timeout: 5000 }).catch(() => last);
	return pos ? { ...p, Current: true, Spec: `${pos.Lat.toFixed(5)},${pos.Lon.toFixed(5)}`, Lat: pos.Lat, Lon: pos.Lon } : p;
}

function defaultPlaces() {
	if (state.From || state.To) return;
	const pos = pref('Planner.From') === 'location' ? lastPosition() : null;
	if (pos) state.From = { Label: t('CurrentLocation'), Spec: `${pos.Lat.toFixed(5)},${pos.Lon.toFixed(5)}`, Lat: pos.Lat, Lon: pos.Lon, Icon: 'locate', Current: true };
	const to = pref('Planner.To');
	const fav = to ? store.Get('favorites').Stops.find((f) => f.Ids.join(',') === to) : null;
	if (fav) state.To = { Label: fav.Name, Spec: fav.Ids[0], Lat: fav.Lat, Lon: fav.Lon };
}

const pace = () => ({ slow: 1.3, fast: 0.8 }[pref('Planner.Pace')] ?? 1);
const onFoot = (meters) => Math.round(meters / 1.3 * pace());
const spot = (p) => (Number.isFinite(p?.Lat) ? [p.Lat, p.Lon] : null);

// The real places of stops, where the operator puts them some meters off.
const places = new Map();
const at = (p) => places.get(p?.Id) ?? spot(p);
const isRail = (id) => provider(String(id).split(':')[0])?.Category === 'rail';

async function learnPlaces(list) {
	for (const [id, p] of await stopPlaces(list.map((s) => ({ ...s, Rail: isRail(s.Id) })))) places.set(id, p);
}

// Signs of one station belong to different stops, so its neighbors are needed to tell them apart.
async function placeStops(stops) {
	await Promise.all(stops.filter((s) => s?.Id && spot(s) && !places.has(s.Id)).map(async (s) => {
		const r = await api('/api/stops/box', { ttl: 600000, params: { bbox: [s.Lat - .0025, s.Lon - .0035, s.Lat + .0025, s.Lon + .0035].map((x) => x.toFixed(4)), providers: [s.Id.split(':')[0]], children: 1 } }).catch(() => null);
		const list = r?.Stops ?? [];
		await learnPlaces(list.some((x) => x.Id === s.Id) ? list : [...list, s]);
	}));
}

// Where each walk of a trip starts and ends.
function walkEnds(j, i, from, to) {
	return [i ? at(j.Legs[i - 1].To) : spot(from), j.Legs[i + 1] ? at(j.Legs[i + 1].From) : spot(to)];
}

const NOWHERE = 'none:0~0';

// Which stops can be walked to from a place, and how far it really is: around a river, a railway or a
// motorway, not across. The engine then chooses only among these.
async function stopsOnFoot(p, providers, max) {
	const here = spot(p);
	if (!here) return '';
	const la = max / 110540, lo = max / (111320 * Math.cos(here[0] * Math.PI / 180));
	const r = await api('/api/stops/box', { ttl: 600000, params: { bbox: [here[0] - la, here[1] - lo, here[0] + la, here[1] + lo].map((x) => x.toFixed(4)), providers, children: 1 } }).catch(() => null);
	// No timetable could be read. That is not the same as no stop around here.
	if (r?.Errors?.length && !r.Stops.length) throw new Error('offline');
	const list = (r?.Stops ?? []).map((s) => ({ s, D: Math.hypot((s.Lat - here[0]) / la, (s.Lon - here[1]) / lo) })).filter((x) => x.D <= 1).sort((a, b) => a.D - b.D).slice(0, 400).map((x) => x.s);
	if (!r) return '';
	await learnPlaces(list);
	const meters = await walkMeters(here, list.map(at), max * 1.4);
	if (!meters) return '';
	// Even when no stop is in reach, the engine has to know that the streets were looked at.
	return list.map((s, i) => [s.Id, meters[i]]).filter((x) => Number.isFinite(x[1])).map(([id, m]) => `${id}~${Math.round(m)}`).join(',') || NOWHERE;
}

const tripKey = (j) => j.Legs.filter((l) => l.Kind === 'ride').map((l) => `${l.Provider}|${l.Trip}`).join(' ');

const within = (ms, job, otherwise) => Promise.race([job, new Promise((ok) => setTimeout(() => ok(otherwise), ms))]);

// The engine guesses walks from the straight distance. Here they get their real way along the streets,
// and with it the time to leave, the time of arrival, and whether a change can still be made.
async function onStreets(j, from, to) {
	await placeStops(j.Legs.flatMap((l, i) => (l.Kind === 'walk' ? [j.Legs[i - 1]?.To, j.Legs[i + 1]?.From] : [])).filter(Boolean));
	const ways = await Promise.all(j.Legs.map((l, i) => {
		if (l.Kind !== 'walk') return null;
		const [a, b] = walkEnds(j, i, from, to);
		return a && b ? walkRoute(a, b) : null;
	}));
	const Legs = j.Legs.map((l, i) => (l.Kind !== 'walk' ? l : { ...l, Distance: Math.round(ways[i]?.Distance ?? l.Distance), Way: ways[i]?.Path ?? null, Guess: !ways[i] }));
	const out = { ...j, Legs, Walk: Legs.reduce((n, l) => n + (l.Kind === 'walk' ? l.Distance : 0), 0), Dead: ways.some((w) => w?.None), Guess: Legs.some((l) => l.Guess) };
	const first = Legs[0], last = Legs.at(-1);
	const rides = Legs.filter((l) => l.Kind === 'ride');
	// A bus that runs early does not wait, one that runs late may catch up.
	out.Board = Math.min(rides[0].Start, rides[0].Realtime?.Departure ?? Infinity);
	out.Departure = first.Kind === 'walk' ? out.Board - onFoot(first.Distance) : j.Departure;
	out.Arrival = last.Kind === 'walk' ? (rides.at(-1).Realtime?.Arrival ?? rides.at(-1).End) + onFoot(last.Distance) : j.Arrival;
	out.Duration = out.Arrival - out.Departure;
	// Spare time at every change, after walking between the stops.
	out.Changes = rides.slice(1).map((b, n) => {
		const a = rides[n], k = Legs.indexOf(b) - 1;
		const walk = Legs[k].Kind === 'walk' ? Legs[k] : null;
		const Spare = Math.min(b.Start, b.Realtime?.Departure ?? Infinity) - Math.max(a.End, a.Realtime?.Arrival ?? 0) - (walk ? onFoot(walk.Distance) : 0);
		return { Key: `${a.To.Id}~${b.From.Id}`, Meters: !walk || walk.Guess ? null : ways[k].None ? -1 : walk.Distance, Spare };
	});
	out.Spare = Math.min(Infinity, ...out.Changes.map((c) => c.Spare));
	out.TransferAtRisk = out.Spare < 120;
	return out;
}

// The trip most people would take: early there, little walking, few changes. A minute on foot counts as
// two, a change as five more minutes, a tight change as four more, one that will likely fail or a canceled ride as a lot.
// Seconds of standing around at changes.
const waiting = (j) => j.Duration - j.Legs.reduce((n, l) => n + (l.Kind === 'walk' ? l.Duration ?? 0 : l.End - l.Start), 0);

function best(list) {
	const cost = (j) => j.Arrival + j.Duration * .2 + onFoot(j.Walk ?? 0) + 2 * onFoot(Math.max(0, (j.Walk ?? 0) - 400)) + j.Transfers * 300 + ((j.Spare ?? 120) < 45 ? 900 : j.TransferAtRisk ? 240 : 0) + (j.Cancelled ? 86400 : 0) + Math.max(0, waiting(j) - 2700);
	return list.reduce((a, b) => (a && cost(a) <= cost(b) ? a : b), null);
}

const linesOf = (j) => j.Legs.filter((l) => l.Kind === 'ride').map((l) => `${l.Provider}|${l.Line.Name}`).join(' ');

// The first trips to show: every combination of lines once, then the next departures of the same ones.
function variety(list, most) {
	const top = best(list), times = new Map();
	const rank = new Map(list.map((j) => {
		const n = times.get(linesOf(j)) ?? 0;
		times.set(linesOf(j), n + 1);
		return [j, j === top ? -1 : n];
	}));
	return [...list].sort((a, b) => rank.get(a) - rank.get(b) || a.Departure - b.Departure).slice(0, most);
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
	keepStreets();
	const fresh = sessionStorage.getItem('sp.newplan');
	sessionStorage.removeItem('sp.newplan');
	if (fresh) Object.assign(state, { From: null, To: null, Time: null, Result: null, Plan: '', Rev: 0, Want: null, Ways: null });
	else if (!state.Own) loadPlan(currentPlan());
	defaultPlaces();
	// A shared plan brings its own choice of how to go.
	const waysOf = () => state.Ways?.filter((id) => provider(id)) ?? [];
	let providers = waysOf().length ? waysOf() : chosenWays();
	const fromIn = h('input', { placeholder: t('From'), 'aria-label': t('From'), autocomplete: 'off', value: placeLabel(state.From) });
	const toIn = h('input', { placeholder: t('To'), 'aria-label': t('To'), autocomplete: 'off', value: placeLabel(state.To) });
	const sug = h('ul', { class: 'sug' });
	const pad = (n) => String(n).padStart(2, '0');
	const base = wall(state.Time ?? nowSec());
	const today = wall(nowSec()).Day;
	let dayOffset = Math.max(0, Math.min(6, base.Day - today));
	let hhmm = `${pad(Math.floor(base.Min / 60))}:${pad(Math.floor(base.Min % 60 / 10) * 10)}`;
	const dayOptions = Array.from({ length: 7 }, (_, i) => {
		const d = new Date((today + i) * 86400000);
		return [String(i), i === 0 ? t('Today') : i === 1 ? t('Tomorrow') : d.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' })];
	});
	const timeOptions = Array.from({ length: 144 }, (_, i) => {
		const v = `${pad(Math.floor(i / 6))}:${pad((i % 6) * 10)}`;
		return [v, v];
	});
	const apply = () => {
		const [hh, mm] = hhmm.split(':').map(Number);
		state.Time = atWall(today + dayOffset, hh * 60 + mm);
		// An hour that is over means the next day: at midnight nobody plans for the morning that was.
		if (state.Time < nowSec() - 1800) {
			state.Time = atWall(wall(nowSec()).Day, hh * 60 + mm);
			if (state.Time < nowSec() - 1800) state.Time = atWall(wall(nowSec()).Day + 1, hh * 60 + mm);
			Object.assign(state, { Result: null, Own: true });
			return ctx.Refresh();
		}
		nowChip.classList.remove('on');
		run();
	};
	const dayDd = dropdown({ label: t('Leave'), value: String(dayOffset), options: dayOptions, onChange: (v) => { dayOffset = +v; apply(); } });
	const timeDd = dropdown({ label: t('Leave'), value: hhmm, options: timeOptions, onChange: (v) => { hhmm = v; apply(); } });
	const timeIn = h('div', { style: { display: 'flex', gap: '6px', flex: 1, justifyContent: 'flex-end' } }, dayDd, timeDd);
	const nowChip = h('button', { class: `chip ${state.Time ? '' : 'on'}`, onclick: () => {
		// The day and time menus start again at now as well.
		Object.assign(state, { Time: null, Result: null, Own: true });
		ctx.Refresh();
	} }, icon('clock', 's'), t('LeaveNow'));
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
		state.Ways = null;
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
	const results = h('div', { class: 'multi plres' });
	const say = voiceSupported() ? iconButton('mic', t('PL_Say'), () => openVoice({ onRoute: (r) => openTrip(r, () => ctx.setSnap?.('list')), onText: (text) => {
		fold(false);
		const input = state.From ? toIn : fromIn;
		input.focus();
		input.value = text;
		input.dispatchEvent(new Event('input'));
	} })) : null;
	const clear = iconButton('close', t('PN_Clear'), () => {
		dropPlan();
		reset();
	});
	const twoBar = h('div');
	// On a phone the form folds into one line once both places are known, so the trips get the screen.
	const sum = h('div', { class: 'plsum' });
	const done = h('button', { class: 'btn w pldone', type: 'button', onclick: () => {
		if (state.From && state.To) {
			stopTyping();
			fold(true);
			ctx.setSnap?.('list');
			if (!state.Result) run();
		} else (state.From ? toIn : fromIn).focus();
	} }, icon('search'), t('Find'));
	// Two stops of one town: the town is not worth the little space.
	const brief = () => {
		const [a, b] = [state.From, state.To].map(placeLabel), town = a.split(',')[0];
		return a.includes(', ') && b.startsWith(`${town}, `) ? [a, b].map((x) => x.slice(town.length + 2)) : [a, b];
	};
	function fold(on) {
		el.classList.toggle('plfold', on);
		if (!on) return;
		patch(sum, h('button', { class: 'plsum-b', type: 'button', 'aria-label': `${t('PL_Edit')}: ${placeLabel(state.From)} → ${placeLabel(state.To)}`, onclick: () => {
			fold(false);
			ctx.setSnap?.('full');
			el.scrollTop = 0;
		} }, h('span', { class: 'main' }, h('b', null, h('span', null, brief()[0]), ' → ', h('span', null, brief()[1])), h('small', null, [state.Time ? `${dayLabel(state.Time)} ${hm(state.Time)}`.trim() : t('LeaveNow'), wayText(providers), pref('Planner.Direct') ? t('DirectOnly') : ''].filter(Boolean).join(' · '))), icon('sliders')), iconButton('close', t('PN_Clear'), () => {
			dropPlan();
			reset();
		}));
	}
	patch(el, topBar({ title: t('Planner'), actions: [say, clear] }), sum, twoBar, box, h('div', { class: 'pltime', style: { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '8px' } }, nowChip, timeIn), h('div', { class: 'plways' }, wayDd ? h('span', { class: 'lab' }, t('WaysTitle')) : null, wayDd, directChip), sug, done, results);

	// Suggestions while typing and the search for trips each have their own way to be stopped.
	let active = null, ctl = null, typed = null, picked = 0, entered = false, timer = 0, pickMode = null;

	function options(q) {
		const out = [];
		const pos = lastPosition();
		if (!q) {
			out.push({ Label: t('CurrentLocation'), Icon: 'locate', Current: true });
			out.push({ Label: t('PickOnMap'), Icon: 'map', Pick: true });
			out.push({ Label: t('PA_Abroad'), Sub: t('PA_Sub'), Icon: 'globe', Abroad: true });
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

	function stopTyping() {
		clearTimeout(timer);
		typed?.abort();
	}

	function setPlace(key, place, fromMap = false) {
		stopTyping();
		if (pickMode) {
			pickMode = null;
			setCursor('');
		}
		state[key] = { Label: place.Label, Spec: place.Spec, Lat: place.Lat, Lon: place.Lon, ...(place.Current ? { Current: true } : {}) };
		(key === 'From' ? fromIn : toIn).value = place.Label;
		patch(sug);
		results.classList.remove('hide');
		drawPins();
		if (key === 'From' && !state.To && !fromMap) return toIn.focus();
		if (key === 'To' && !state.From && !fromMap) return fromIn.focus();
		if (state.From && state.To) fold(true);
		run();
	}

	// Abroad: first the countries the chosen timetables reach, then the stations there.
	async function chooseAbroad(o) {
		const back = { Label: t('Back'), Icon: 'back', Abroad: !!o.Country };
		patch(sug, h('li', null, skeleton(3)));
		try {
			const list = await abroad([...new Set([...providers, ...allWays()])]);
			if (o.Country) {
				const c = list.find((x) => x.Code === o.Country);
				return showSug([back, ...(c?.Stops ?? []).slice(0, 40).map((s) => ({ Label: s.Name, Sub: c.Name, Spec: s.Id, Lat: s.Lat, Lon: s.Lon, Icon: s.Modes?.[0] ?? 'pin' }))]);
			}
			if (!list.length) return patch(sug, h('li', null, empty(t('PA_None'), 'globe')));
			showSug([{ ...back, Abroad: false, Home: true }, ...list.map((c) => ({ Label: c.Name, Sub: t('PA_Count', { n: c.Stops.length, top: c.Stops.slice(0, 3).map((s) => s.Name).join(', ') }), Icon: 'globe', Country: c.Code }))]);
		} catch {
			patch(sug, h('li', null, empty(t('Error'), 'alert')));
		}
	}

	async function choose(o) {
		// A second tap of the same finger would pick something from the list that just appeared.
		if (performance.now() - picked < 350) return;
		picked = performance.now();
		stopTyping();
		if (o.Home) return showSug(options(''));
		if (o.Abroad || o.Country) return chooseAbroad(o);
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
				if (!lastPosition()) await requestPosition();
				place = await whereNow({ Label: t('CurrentLocation') });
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
		input.addEventListener('keydown', (e) => {
			if (e.key !== 'Enter') return;
			e.preventDefault();
			const row = sug.querySelector('.row:not([data-pick])') ?? sug.querySelector('.row');
			// The list is still that of an older text or on its way: the first of the new one is taken.
			if (row && !sug.dataset.wait) row.click();
			else entered = true;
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
			entered = false;
			delete sug.dataset.wait;
			typed?.abort();
			if (q.length < 2) return showSug(options(''));
			sug.dataset.wait = '1';
			patch(sug, h('li', null, skeleton(3)));
			results.classList.add('hide');
			timer = setTimeout(async () => {
				typed?.abort();
				typed = new AbortController();
				const { signal } = typed;
				const pos = lastPosition();
				try {
					const r = await findPlaces(q, { signal, providers: [...new Set([...providers, ...allWays()])], pos, center: true });
					if (signal.aborted) return;
					delete sug.dataset.wait;
					showSug(r.Places.slice(0, 8).map((p) => {
						const land = countryOf(p.Lon, p.Lat);
						const lines = p.Modes?.[0] === 'train' ? t('Rail') : p.Lines?.slice(0, 6).map((l) => l.Name).join(' · ');
						return { Label: p.Name, Spec: p.Stops[0], Icon: p.Modes?.[0] ?? 'pin', Sub: land ? [countryName(land), lines].filter(Boolean).join(' · ') : lines, Lat: p.Lat, Lon: p.Lon };
					}));
					const lost = cityWithoutBuses(city());
					if (!r.Places.length || r.NotHere) sug.prepend(h('li', null, note(t(r.Places.length ? 'PL_NotHere' : 'NoResults', { city: city()?.Name ?? '' }), lost ? t('PL_NoCity', { city: lost.Name }) : null, 'warn')), h('li', null, h('button', { class: 'row', type: 'button', 'data-pick': '', onmousedown: (e) => e.preventDefault(), onclick: () => choose({ Pick: true }) }, icon('map'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('PickOnMap'))))));
					if (entered) {
						entered = false;
						sug.querySelector('.row:not([data-pick])')?.click();
					}
				} catch (e) {
					if (isAbort(e) || signal.aborted) return;
					delete sug.dataset.wait;
					patch(sug, h('li', null, note(t(navigator.onLine ? 'Error' : 'Offline'), null, 'warn')), h('li', null, h('button', { class: 'btn w', type: 'button', onmousedown: (e2) => e2.preventDefault(), onclick: () => input.dispatchEvent(new Event('input')) }, icon('sync'), t('Retry'))));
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
			h('div', { class: 'tway' }, wayNotes()),
			j.Legs.map((l, i) => {
				const next = j.Legs[i + 1], prev = j.Legs[i - 1];
				if (l.Kind === 'walk') return h('div', { class: 'lg' }, h('div', { class: 'ic' }, icon('walk', 's'), h('span', { class: 'ln walk' })),
					h('div', { class: 'h' }, next ? t('PS_WalkTo', { name: next.From.Name }) : t('PS_WalkEnd')), h('div', { class: 's' }, `${l.Guess ? '≈ ' : ''}${walkText(l.Distance)} ${t('Min')} · ${dist(l.Distance)}${!i ? ` · ${t('PS_Leave', { time: hm(j.Departure) })}` : ''}`));
				const before = prev?.Kind === 'ride' ? prev : prev && i > 1 ? j.Legs[i - 2] : null;
				const wait = before ? Math.round((l.Start - before.End - (prev.Kind === 'walk' ? walkTime(prev) : 0)) / 60) : 0;
				return [before ? h('div', { class: 'xfer' }, icon('transfer', 's'), [t('Change'), wait > 0 ? t('PS_Wait', { n: wait }) : ''].filter(Boolean).join(' · ')) : null,
					h('button', { class: 'lg ride', style: { '--c': legColor(l) }, onclick: () => ctx.go(`trip/${l.Provider}/${encodeURIComponent(l.Trip)}/${l.FromSeq}`) },
						h('div', { class: 'ic' }, h('span', { class: 'pt' }), h('span', { class: 'ln' }), h('span', { class: 'pt' })),
						h('div', { class: 's stp' }, h('b', null, hm(l.Realtime.Departure ?? l.Start)), h('span', null, h('small', null, t('PS_Board')), h('strong', null, l.From.Name), l.From.Approx ? h('small', null, t('PS_Approx')) : null), l.From.Platform ? h('span', { class: 'plt' }, `${t('Platform')} ${l.From.Platform}`) : null),
						h('div', { class: 'h' }, h('span', { class: 'mode' }, icon(l.Line.Mode, 's')), badge(l.Line), h('span', null, l.Headsign), h('span', { class: 'muted' }, `${t('StopsTitle')}: ${l.Stops} · ${Math.round((l.End - l.Start) / 60)} ${t('Min')}`), l.Realtime.Status === 'live' ? h('span', { class: 'livedot', 'aria-label': t('Live'), role: 'img' }) : null, l.Realtime.Status === 'cancelled' ? h('span', { class: 'tag cancel' }, t('Cancelled')) : l.Realtime.Delay >= 60 ? h('span', { class: `dl ${l.Realtime.Delay >= 300 ? 'bad' : ''}` }, icon('timer', 's'), delayText(l.Realtime.Delay)) : null),
						h('div', { class: 's stp' }, h('b', null, hm(l.Realtime.Arrival ?? l.End)), h('span', null, h('small', null, t('PS_Off')), h('strong', null, l.To.Name), l.To.Approx ? h('small', null, t('PS_Approx')) : null)),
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
	// Set on leaving: nothing that is still loading may draw on the map of another screen.
	let gone = false;
	let wayOnly = false;
	let stopFeed = () => {};

	// The shown trip on the map: each ride in the color of its line along the road it really takes, dots for
	// the stops on the way, a dotted line for walking. Where the operator gives no road (trains), only the dots.
	// Police traffic events that touch the shown way: closures, accidents, slow traffic.
	let wayParts = [];
	let wayHits = [];
	const wayNotes = () => wayHits.map((e) => h('button', { class: 'xfer warn', onclick: () => {
		const pts = [...e.Points, ...e.Lines.flat(), ...e.Areas.flat()].map(([lo, la]) => [la, lo]);
		if (pts.length) fit(pts, 16);
	} }, h('img', { src: signUrl(signOf(e)), alt: '' }), h('span', null, [t('Tr_onWay'), e.Title || t(`Tr_${e.Type}`), e.Place].filter(Boolean).join(' · '))));
	const situation = () => (wayHits.length ? h('span', { class: 'tag cancel' }, icon('alert', 's'), t('Tr_situation')) : null);
	function checkWay() {
		const seen = new Set();
		wayHits = wayParts.flatMap((x) => eventsAlong(x.Shape.map(([la, lo]) => [lo, la]), 60)).filter((e) => !seen.has(e.Id) && seen.add(e.Id));
		for (const el of document.querySelectorAll('.jdet .tway')) patch(el, wayNotes());
		for (const el of document.querySelectorAll('.jr.shown .jsit')) patch(el, situation());
		setTrafficFocus(gone ? [] : wayHits.map((e) => e.Id));
	}
	const offTraffic = onTraffic(() => checkWay());

	async function showOnMap() {
		if (gone) return;
		const turn = ++mapTurn;
		const j = state.From && state.To ? shownTrip() : null;
		// The signs of other stations would cover the way. Zoomed in, all stops are still there.
		if (!!j !== wayOnly) {
			wayOnly = !!j;
			feed();
		}
		if (!j) {
			wayParts = [];
			checkWay();
			return setRoute(null, []);
		}
		const rides = j.Legs.filter((l) => l.Kind === 'ride');
		const point = spot;
		const walks = j.Legs.map((l, i) => (l.Kind === 'walk' ? l.Way ?? walkEnds(j, i, state.From, state.To) : null)).filter((w) => w?.[0] && w[1]);
		const show = (legs) => {
			const parts = [...walks.map((Shape) => ({ Kind: 'walk', Shape, Color: '' })), ...legs.flatMap((x) => (x.Path ?? []).map((Shape) => ({ Kind: 'ride', Shape, Color: lineColor(x.l.Line) })))];
			const stop = (l, s, label, more) => ({ Id: s.Id, Lat: (at(s) ?? [0])[0], Lon: (at(s) ?? [0, 0])[1], Color: lineColor(l.Line), Name: s.Name, Label: label, ...more });
			setRoute(parts.length ? { Parts: parts } : null, [
				...legs.flatMap((x) => x.Between.map((s) => stop(x.l, s, '', { Mid: true }))),
				...rides.flatMap((l) => [stop(l, l.To, `${l.To.Name}\n${hm(l.Realtime.Arrival ?? l.End)}`), stop(l, l.From, `${l.From.Name}\n${l.Line.Name} · ${hm(l.Realtime.Departure ?? l.Start)}`)]),
			]);
			return parts;
		};
		show([]);
		const ends = [point(state.From), point(state.To), ...rides.flatMap((l) => [at(l.From), at(l.To)])].filter(Boolean);
		const legs = await Promise.all(rides.map((l) => api(`/api/trips/${l.Provider}/${encodeURIComponent(l.Trip)}`, { ttl: 600000, params: { static: 1 } }).then((x) => ({ l, ...legPath(x, l.FromSeq, l.ToSeq) }), () => ({ l, Path: null, Between: [] }))));
		if (turn !== mapTurn || gone) return;
		const parts = show(legs);
		wayParts = parts;
		checkWay();
		await whenMap();
		if (turn === mapTurn && !gone) fit([...ends, ...parts.flatMap((x) => x.Shape)], 16);
	}

	function draw() {
		drawHead();
		const r = state.Result;
		if (!state.From || !state.To) {
			const favs = store.Get('favorites').Journeys;
			const recent = store.Get('recent').Plans;
			const row = (j, ic) => h('button', { class: 'row', onclick: () => {
				state.From = j.From;
				state.To = j.To;
				fromIn.value = j.From.Label;
				toIn.value = j.To.Label;
				fold(true);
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
		const silent = cityWithoutBuses(state.From) ?? cityWithoutBuses(state.To);
		const soonest = Math.min(...r.Journeys.map((j) => j.Departure));
		const notes = [
			...statusNotes(providers.map((id) => provider(id)).filter(Boolean)),
			r.Missing?.length ? note(t('PS_Missing', { name: r.Missing.map((id) => provider(id)?.Short ?? id).join(', ') }), null, 'warn') : null,
			r.Wider ? note(t('PS_Wider')) : null,
			partialNote({ NotYet: r.NotYet }),
			r.Journeys.length ? null : partialNote({ Incomplete: r.Incomplete }),
			silent ? note(t('PL_NoCity', { city: silent.Name }), null, 'warn') : null,
			r.Added ? note(t('PS_Added', { name: r.Added.map((id) => provider(id)?.Short ?? id).join(', ') || t('Way_all') }), null, 'warn') : null,
			!silent && r.Journeys.length && soonest - (state.Time ?? nowSec()) > 5400 ? note(t('PL_First', { when: `${lang() === 'de' ? dayLabel(soonest) : dayLabel(soonest).toLowerCase()} ${hm(soonest)}`.trim() }), null, 'warn') : null,
		];
		// Late at night or far from everything: what to do when it is not safe to wait.
		const stranded = !r.Journeys.length || soonest - (state.Time ?? nowSec()) > 5400 ? h('a', { class: 'row wraptext sos', href: 'tel:112' }, icon('alert'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('PL_Stranded')), h('span', { class: 't2' }, t('PL_112'))), icon('chev', 's')) : null;
		const walkAll = r.WalkOnly && r.Journeys.length && (r.WalkOnly.Duration < 900 || (state.Time ?? nowSec()) + r.WalkOnly.Duration <= Math.min(...r.Journeys.map((j) => j.Arrival))) ? h('div', { class: 'row' }, icon('walk'), h('div', { class: 'main' }, h('span', { class: 't1' }, `${t('Walk')} ${dist(r.WalkOnly.Distance)}`)), h('span', { class: 'tm' }, `${Math.max(1, Math.round(r.WalkOnly.Duration / 60))} ${t('Min')}`)) : null;
		// A long way on foot is not the first thing to offer.
		const walkRow = (most) => (walkAll && (r.WalkOnly.Distance <= 1500) === (most === 1500) ? walkAll : null);
		if (r.Error === 'failed') return patch(results, empty(t('Error'), 'alert'), h('button', { class: 'btn w', type: 'button', onclick: () => run() }, icon('sync'), t('PS_Retry')));
		if (r.Near && r.WalkOnly) return patch(results, h('div', { class: 'row' }, icon('walk'), h('div', { class: 'main' }, h('span', { class: 't1' }, `${t('Walk')} ${dist(r.WalkOnly.Distance)}`)), h('span', { class: 'tm' }, `${Math.max(1, Math.round(r.WalkOnly.Duration / 60))} ${t('Min')}`)));
		if (!r.Journeys.length && r.Far) return patch(results, notes, empty(t('PS_NoStops', { name: r.Far }), 'pin'), r.WalkOnly ? note(`${t('Walk')} ${dist(r.WalkOnly.Distance)}`, `${Math.max(1, Math.round(r.WalkOnly.Duration / 60))} ${t('Min')}`) : null, stranded);
		if (!r.Journeys.length) return patch(results, notes, pref('Planner.Direct') ? [empty(t('NoDirect')), h('button', { class: 'btn w', type: 'button', onclick: () => direct(false) }, icon('transfer'), t('WithChange'))] : empty(t('NoJourneys')), r.WalkOnly ? note(`${t('Walk')} ${dist(r.WalkOnly.Distance)}`, `${Math.max(1, Math.round(r.WalkOnly.Duration / 60))} ${t('Min')}`) : null, stranded);
		patch(results, notes, stranded,
			walkRow(1500),
			sortJourneys(r.Journeys).map((j, i) => {
				const first = j.Legs.find((l) => l.Kind === 'ride');
				const dep = first ? { Scheduled: first.Start, Predicted: first.Realtime.Departure, Delay: first.Realtime.Delay, Status: first.Realtime.Status, LiveAt: first.Realtime.LiveAt } : null;
				const fresh = dep ? resolve(dep) : null;
				const live = fresh?.Live ? fresh.At : null;
				const wrap = h('div');
				const row = h('button', { class: `jr ${i === Math.max(0, state.Open) ? 'shown' : ''}`.trim(), 'aria-expanded': state.Open === i ? 'true' : 'false', onclick: () => {
					state.Open = state.Open === i ? -1 : i;
					state.Want = state.Open < 0 ? null : { Key: tripKey(j), Trip: j };
					if (state.Plan) {
						save(() => pickTrip(state.Plan, state.Want?.Key ?? '', j));
					}
					draw();
					results.querySelector('.jr[aria-expanded=true]')?.scrollIntoView({ block: 'start' });
					buses.Now();
					showOnMap();
				} },
					h('div', { class: 'a' }, h('span', { class: 'tt' }, `${hm(j.Departure)} – ${hm(j.Arrival)}`), !i && pref('Planner.Sort') === 'time' && r.Journeys.length > 1 ? h('span', { class: 'tag best' }, t('PS_Best')) : null, dayLabel(j.Departure) ? h('span', { class: 'tm' }, dayLabel(j.Departure)) : null, h('span', { class: 'du' }, duration(j.Duration))),
					h('div', { class: 'jbar' }, timeBar(j)),
					h('div', { class: 'meta' },
						first ? h('span', null, live ? h('span', { class: 'livedot', 'aria-label': t('Live'), role: 'img' }) : icon('clock', 's'), `${hm(live ?? first.Start)} ${first.From.Name}`, (live ?? first.Start) - nowSec() < 5400 ? [' · ', countdownEl(dep, 'cd')] : null) : null,
						j.Walk > 250 ? h('span', null, icon('walk', 's'), `${walkText(j.Walk)} ${t('Min')}`) : null,
						h('span', { class: 'chg' }, icon('transfer', 's'), h('b', null, j.Transfers === 1 ? `${t('Change')}: ${j.Legs.filter((l) => l.Kind === 'ride')[1].From.Name}` : j.Transfers ? `${j.Transfers} ${t('Transfers')}` : t('Direct'))),
						j.Cancelled ? h('span', { class: 'tag cancel' }, t('Cancelled')) : null,
						j.TransferAtRisk ? h('span', { class: 'tag warn' }, icon('alert', 's'), t('TransferRisk')) : null,
						h('span', { class: 'jsit' }, i === Math.max(0, state.Open) ? situation() : null),
					),
				);
				patch(wrap, row, state.Open === i ? detail(j, i) : null);
				return wrap;
			}),
			walkRow(Infinity),
			h('button', { class: 'btn alt w pllater', type: 'button', onclick: (e) => later(e.currentTarget) }, icon('clock'), t('PL_Later')),
			r.Guess ? note(t('PS_Guess'), null, 'warn') : null,
			partialNote({ Incomplete: r.Incomplete }),
		);
	}

	function reset() {
		ctl?.abort();
		mapTurn++;
		Object.assign(state, { From: null, To: null, Time: null, Result: null, Open: -1, Plan: '', Rev: 0, Want: null, Ways: null });
		ctx.Refresh();
	}

	const drawHead = () => {
		clear.hidden = !state.From && !state.To;
		done.hidden = !state.From || !state.To;
		patch(twoBar, rivals() ? h('button', { class: 'note warn twoplans', type: 'button', onclick: () => dispatchEvent(new CustomEvent('plan-ask')) }, icon('alert'), h('div', null, h('b', null, t('PN_Two')))) : null);
	};

	// Another device changed, replaced or removed the plan. A plan that is still in question stays as it is.
	let saving = false;
	const save = (fn) => {
		saving = true;
		try {
			fn();
		} finally {
			saving = false;
		}
		state.Rev = currentPlan()?.Rev ?? 0;
	};
	const offPlan = store.On('plan', () => {
		drawHead();
		if (saving || rivals()) return;
		const p = currentPlan();
		if (!p) {
			if (state.Plan) reset();
			return;
		}
		const same = p.Id === state.Plan && state.Result && (!p.Pick || state.Result.Journeys.some((j) => tripKey(j) === p.Pick));
		if (!loadPlan(p)) return;
		// Another plan: the whole screen starts again with its places, time and way to go.
		if (!same) {
			state.Result = null;
			return ctx.Refresh();
		}
		pin();
		draw();
		buses.Now();
		showOnMap();
	});

	// Opens the wanted trip among the results.
	function pin() {
		const list = state.Result?.Journeys;
		if (!list) return;
		const { Want } = state;
		if (!Want) {
			state.Open = -1;
			return;
		}
		// The other device may have newer live times of it. The way on foot is the one drawn here.
		const k = list.findIndex((j) => tripKey(j) === Want.Key);
		if (k >= 0 && Want.At > (state.Result.Time ?? 0)) {
			const old = list[k];
			list[k] = { ...Want.Trip, Legs: Want.Trip.Legs.map((l, i) => (l.Kind === 'walk' && old.Legs[i]?.Kind === 'walk' ? { ...l, Way: old.Legs[i].Way, Guess: old.Legs[i].Guess } : l)) };
		}
		state.Open = sortJourneys(list).findIndex((j) => tripKey(j) === Want.Key);
		if (state.Open < 0) state.Want = null;
	}

	mounted = () => {
		fromIn.value = placeLabel(state.From);
		toIn.value = placeLabel(state.To);
		nowChip.classList.toggle('on', !state.Time);
		if (state.From && state.To) fold(true);
		drawPins();
		run(!state.Own);
		state.Own = false;
	};

	const limits = () => ({ limit: 12, transfers: pref('Planner.Direct') ? 0 : pref('Planner.MaxTransfers'), pace: { slow: 1.3, fast: 0.8 }[pref('Planner.Pace')] ?? undefined, change: pref('Planner.Change'), modes: pref('Planner.Modes') });

	// Asks the engine and checks every trip it offers. A change that cannot be walked is told back to the
	// engine, which then looks for another one. Only trips that really work are returned.
	// The operators a search uses: the chosen ones, and always those of a stop picked as start or end.
	// Someone who picks a railway station wants trains, whatever was chosen before.
	const opOf = (p) => (p?.Spec && /^[a-z][\w-]*:/.test(p.Spec) ? p.Spec.split(':')[0] : '');
	const usedWays = () => [...new Set([...providers, ...[state.From, state.To].map(opOf).filter((id) => id && provider(id))])];

	async function find(signal, reach, start = state.Time ?? nowSec(), ways = state.Result?.Ways ?? usedWays(), free = false) {
		const { From, To } = state;
		const soon = start;
		const [fromWalk, toWalk] = await within(left(), Promise.all([stopsOnFoot(From, ways, reach), stopsOnFoot(To, ways, reach)]), ['', '']);
		signal.throwIfAborted();
		const changes = new Map();
		let r = null, trips = [];
		for (let turn = 0; turn < 5; turn++) {
			const changeWalk = [...changes].slice(-60).map(([k, m]) => `${k}~${m}`).join(',');
			r = await api('/api/plan', { signal, params: { from: From.Spec, to: To.Spec, fromWalk: fromWalk || undefined, toWalk: toWalk || undefined, changeWalk: changeWalk || undefined, time: soon, providers: ways, walk: reach, ...limits(), ...(free ? { modes: undefined } : {}) } });
			trips = await within(left(), Promise.all((r.Journeys ?? []).map((j) => onStreets(j, From, To))), null) ?? r.Journeys.map((j) => ({ ...j, Guess: true, Legs: j.Legs.map((l) => (l.Kind === 'walk' ? { ...l, Guess: true } : l)) }));
			signal.throwIfAborted();
			let again = false;
			for (const c of trips.flatMap((j) => j.Changes ?? [])) {
				if (c.Meters === null || changes.has(c.Key)) continue;
				changes.set(c.Key, c.Meters);
				if (c.Meters < 0 || c.Spare < 0) again = true;
			}
			if (!again) break;
		}
		const foot = r.WalkOnly && spot(From) && spot(To) ? await within(left(), walkRoute(spot(From), spot(To)), null) : null;
		signal.throwIfAborted();
		const WalkOnly = !r.WalkOnly || foot?.None ? null : foot ? { Distance: Math.round(foot.Distance), Duration: onFoot(foot.Distance), Way: foot.Path } : { ...r.WalkOnly, Guess: true };
		const works = trips.filter((j) => !j.Dead && [j.Legs[0], j.Legs.at(-1)].every((l) => l.Kind !== 'walk' || l.Guess || l.Distance <= reach * 1.2) && (j.Spare ?? 0) >= 0 && j.Departure >= soon - 60 && (j.Board ?? j.Departure) >= soon - 30 && !(WalkOnly && !WalkOnly.Guess && (j.Walk ?? 0) >= WalkOnly.Distance));
		const running = works.filter((j) => !j.Cancelled);
		let Journeys = running.length ? running : works;
		const most = cfg('PlanCount');
		Journeys.sort((a, b) => a.Departure - b.Departure);
		if (Journeys.length > most) Journeys = variety(Journeys, most).sort((a, b) => a.Departure - b.Departure);
		return {
			Time: r.Time, Error: r.Error, WalkOnly, Journeys,
			Guess: Journeys.some((j) => j.Guess) || !!WalkOnly?.Guess,
			Far: fromWalk === NOWHERE ? From.Label : toWalk === NOWHERE ? To.Label : '',
			Missing: ways.filter((id) => r.Providers && !r.Providers.includes(id)),
			Incomplete: r.Incomplete,
			NotYet: r.NotYet,
			Ways: ways,
			Reach: reach,
			Free: free,
			Near: !!r.Near,
		};
	}

	let finding = false;
	// All waiting for the street map in one search together. After that walks are estimated.
	let streetsUntil = 0;
	const left = () => Math.max(250, streetsUntil - performance.now());

	async function later(button) {
		streetsUntil = performance.now() + 5000;
		ctl ??= new AbortController();
		const { signal } = ctl, r = state.Result;
		button.disabled = true;
		finding = true;
		try {
			const known = new Set(r.Journeys.map(tripKey));
			// From where the list of the most frequent way ends, so nothing in between is skipped.
			const ends = new Map();
			for (const j of r.Journeys) ends.set(linesOf(j), { N: (ends.get(linesOf(j))?.N ?? 0) + 1, At: j.Departure });
			const often = [...ends.values()].sort((a, b) => b.N - a.N || a.At - b.At)[0].At;
			let fresh = [];
			for (const from of new Set([often, Math.max(...r.Journeys.map((j) => j.Departure))])) {
				fresh = (await find(signal, r.Reach, from + 60, undefined, r.Free)).Journeys.filter((j) => !known.has(tripKey(j)));
				if (signal.aborted || state.Result !== r) return;
				if (fresh.length) break;
			}
			if (!fresh.length) return toast(t('PL_NoLater'));
			const open = state.Open >= 0 ? tripKey(shownTrip()) : '';
			r.Journeys = [...r.Journeys, ...fresh].sort((a, b) => a.Departure - b.Departure);
			r.Later = true;
			state.Open = open ? sortJourneys(r.Journeys).findIndex((j) => tripKey(j) === open) : -1;
			draw();
		} catch (e) {
			if (!isAbort(e)) toast(t('Error'));
		} finally {
			finding = false;
			button.disabled = false;
		}
	}

	// quiet: the same trip is looked up again while its results stay on the screen.
	// A trip to or from a city with its own transport that is not turned on: asked once per session whether
	// to use it, for now or for good.
	const ASKED = 'sp.askedcity';
	async function offerCity() {
		const offer = cityToOffer(state.To) ?? cityToOffer(state.From);
		if (!offer) return;
		// Somebody who picked one of its stops has already answered.
		if ([state.From, state.To].some((p) => offer.Ids.includes(opOf(p)))) {
			addWays(offer.Ids, true);
			providers = [...new Set([...providers, ...offer.Ids])];
			return;
		}
		const asked = JSON.parse(sessionStorage.getItem(ASKED) ?? '[]');
		if (asked.includes(offer.City.Id)) return;
		sessionStorage.setItem(ASKED, JSON.stringify([...asked, offer.City.Id]));
		const box = h('input', { type: 'checkbox', checked: true });
		const ops = offer.Ids.map((id) => provider(id)?.Short ?? id).join(', ');
		const yes = await confirmDialog({ title: t('PC_Ask', { city: offer.City.Name }), text: t('PC_Why', { city: offer.City.Name, ops }), body: h('label', { class: 'dlg-check' }, box, h('span', null, t('PC_Session'))), ok: t('PC_On'), cancel: t('PC_Off') });
		if (!yes) return;
		addWays(offer.Ids, box.checked);
		providers = [...new Set([...providers, ...offer.Ids])];
		drawHead();
	}

	async function run(fromRemote = false, quiet = false) {
		if (!state.From || !state.To) {
			state.Open = -1;
			fold(false);
			return draw();
		}
		if (!quiet && !fromRemote) {
			for (const key of ['From', 'To']) if (isHere(state[key])) state[key] = await whereNow(state[key]);
			if (gone) return;
			drawPins();
			await offerCity();
		}
		if (gone) return;
		// A search made here is a new plan of its own.
		if (!quiet && !fromRemote) Object.assign(state, { Plan: '', Rev: 0, Want: null });
		const open = quiet && state.Open >= 0 ? tripKey(shownTrip()) : '';
		const shown = quiet && shownTrip() ? tripKey(shownTrip()) : '';
		ctl?.abort();
		ctl = new AbortController();
		const { signal } = ctl;
		if (!quiet) {
			state.Open = -1;
			state.Result = null;
			mapTurn++;
			setRoute(null, []);
			draw();
			if (keepHistory()) store.Update('recent', (r) => {
				r.Plans = [{ From: state.From, To: state.To, At: Date.now() }, ...r.Plans.filter((p) => !sameJourney(p, state))].slice(0, 6);
			});
			if (!fromRemote) dispatchEvent(new CustomEvent('plan-changed', { detail: { From: state.From, To: state.To, Time: state.Time } }));
		}
		finding = true;
		streetsUntil = performance.now() + 6000;
		try {
			const reach = pref('Planner.MaxWalk');
			const ways = usedWays();
			let r = await find(signal, reach, undefined, ways);
			if (!r.Journeys.length && r.Far && reach < 3000) {
				const wider = await find(signal, 3000, undefined, ways);
				if (wider.Journeys.length) r = { ...wider, Wider: true };
			}
			// Only a longer walk gets there soon, or at all today: offered, but never before a short one.
			const soon = (x) => Math.min(Infinity, ...x.Journeys.map((j) => j.Arrival));
			if (!r.Wider && reach < 1500 && soon(r) - (state.Time ?? nowSec()) > 7200) {
				const wider = await find(signal, 1500, undefined, ways);
				if (soon(wider) < soon(r) - 2700) r = { ...wider, Wider: true };
			}
			// Nothing with the chosen operators or modes: everything that serves the city is tried, and the
			// trips say what was added. A trip to Bratislava is not hidden because trains were switched off.
			const every = [...new Set([...ways, ...allWays()])];
			if (!r.Journeys.length && r.Error !== 'failed' && (every.length > ways.length || pref('Planner.Modes').length)) {
				const more = await find(signal, r.Wider ? 3000 : reach, undefined, every, true);
				if (more.Journeys.length) r = { ...more, Wider: r.Wider, Added: every.filter((id) => !ways.includes(id)) };
			}
			state.Result = r;
			if (state.Want) {
				// The opened trip may be beyond this search: already under way, or later. It is looked up again,
				// so a canceled or missed one is not kept.
				const { Trip, Key } = state.Want;
				const mine = (j) => tripKey(j) === Key;
				if (!r.Journeys.some(mine) && Trip.Arrival > nowSec()) {
					const going = Trip.Departure <= nowSec() + 60;
					const found = going ? await within(6000, onStreets(Trip, state.From, state.To), null) : (await find(signal, r.Wider ? 3000 : reach, Trip.Departure - 180, undefined, r.Free)).Journeys.find(mine);
					signal.throwIfAborted();
					if (found && !found.Dead) r.Journeys = [...r.Journeys, found].sort((a, b) => a.Departure - b.Departure);
				}
				const had = !!state.Want;
				pin();
				if (had && !state.Want) toast(t('PS_Gone'));
			}
		} catch (e) {
			if (signal.aborted || isAbort(e) || quiet) return;
			// Without a connection the trip that was found before is worth more than an error.
			const kept = currentPlan();
			const mine = kept?.Trip && sameJourney(kept, state) && kept.Trip.Arrival > nowSec();
			state.Result = mine ? { Time: nowSec(), Journeys: [kept.Trip], Ways: usedWays(), Reach: pref('Planner.MaxWalk') } : { Journeys: [], Error: 'failed' };
		} finally {
			if (ctl.signal === signal) finding = false;
		}
		if (quiet && !state.Want) {
			state.Open = open ? sortJourneys(state.Result.Journeys).findIndex((j) => tripKey(j) === open) : -1;
			if (open && state.Open < 0) toast(t('PS_Gone'));
		}
		if (!quiet && !fromRemote && state.Result.Journeys.length) {
			save(() => { state.Plan = newPlan({ From: state.From, To: state.To, Time: state.Time, Ways: providers, Pick: '', Trip: shownTrip() }); });
		}
		draw();
		if (!quiet) showPlan();
		else if (!shownTrip() || tripKey(shownTrip()) !== shown) showOnMap();
	}

	// A trip that is under way stays, but its times, delays and canceled rides have to be the present ones.
	async function freshen(j) {
		const r = state.Result, key = tripKey(j);
		const Legs = await Promise.all(j.Legs.map(async (l) => {
			if (l.Kind !== 'ride' || (l.Realtime?.Arrival ?? l.End) < nowSec() - 60) return l;
			const x = await api(`/api/trips/${l.Provider}/${encodeURIComponent(l.Trip)}`, { quiet: true });
			const [a, b] = [l.FromSeq, l.ToSeq].map((q) => x.Stops.find((s) => s.Seq === q));
			if (!a || !b) return l;
			const off = x.Cancelled || [a, b].some((s) => ['cancelled', 'skipped'].includes(s.Status));
			return { ...l, Realtime: { ...l.Realtime, Departure: a.PredDep, Arrival: b.PredArr, Delay: a.Dep > nowSec() ? a.Delay ?? b.Delay : b.Delay ?? a.Delay, Status: off ? 'cancelled' : a.PredDep || b.PredArr ? 'live' : 'scheduled' } };
		}));
		const next = await onStreets({ ...j, Legs }, state.From, state.To);
		if (gone || state.Result !== r) return;
		const i = r.Journeys.findIndex((x) => tripKey(x) === key);
		if (i < 0) return;
		r.Journeys[i] = { ...next, Cancelled: Legs.some((l) => l.Realtime?.Status === 'cancelled') };
		state.Open = sortJourneys(r.Journeys).findIndex((x) => tripKey(x) === key);
		draw();
	}

	// Trips for "now" get old: buses leave, run late or are canceled. A trip someone is already on stays.
	const keeper = new LiveTask(async () => {
		if (state.Time || !state.From || !state.To || !state.Result || finding || [fromIn, toIn].includes(document.activeElement)) return 30;
		const j = shownTrip();
		const going = state.Open >= 0 && j && j.Departure <= nowSec() && j.Arrival > nowSec() - 60;
		if (going) await freshen(j).catch(() => {});
		if (!going && !(state.Result.Later && nowSec() - state.Result.Time < 300) && nowSec() - (state.Result.Time ?? 0) > 55) run(true, true);
		return 30;
	}, { interval: 30, min: 10, immediate: false });

	// The whole way on the map, so the stops along it are in view.
	function showPlan() {
		if (gone) return;
		buses.Now();
		const pts = [state.From, state.To].filter((p) => Number.isFinite(p?.Lat)).map((p) => [p.Lat, p.Lon]);
		showOnMap();
		if (!shownTrip()) {
			if (pts.length === 2) whenMap().then(() => fit(pts, 15));
			return;
		}
		// On a phone the list makes room, so the way can be seen.
		if (!matchMedia('(min-width:900px)').matches && el.classList.contains('plfold')) ctx.setSnap?.('list');
	}

	// No traffic on this map: only the buses and trains of the trip that is shown.
	const buses = new LiveTask(async (signal) => {
		if (gone) return 60;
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
		if (gone) return 60;
		setVehicles(r.Vehicles.filter((v) => v.Trip && trips.has(`${v.Provider}|${v.Trip}`)).map(vehicleItem));
		return r.Refresh ?? 15;
	}, { interval: 15, min: 5 });

	function feed() {
		stopFeed();
		if (gone) return;
		const stops = stopsFeed(providers), major = wayOnly ? () => {} : majorFeed(providers);
		stopFeed = () => {
			stops();
			major();
		};
	}
	feed();
	fold(!!(state.From && state.To));

	if (state.From && state.To && (!state.Result || nowSec() - (state.Result.Time ?? 0) > 120)) {
		run(!!state.Plan && !state.Own);
		state.Own = false;
	}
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
		gone = true;
		releaseStreets();
		offTraffic();
		setTrafficFocus([]);
		mapTurn++;
		clearTimeout(wayTimer);
		stopTyping();
		ctl?.abort();
		buses.Stop();
		keeper.Stop();
		offPlan();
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
