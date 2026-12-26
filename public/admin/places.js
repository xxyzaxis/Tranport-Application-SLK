import { SIGNS, signOf, signPx, signUrl } from '/js/core/signs.js';
import { h, icon, when, ask, seg, panel, rows } from './ui.js';
import { ICON_NAMES } from '/js/core/iconset.js';

const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const SIGN_NAMES = { warn: 'Danger', works: 'Roadworks', cone: 'Lane closed', crash: 'Accident', jam: 'Queue', ice: 'Ice or snow', flood: 'Flood', closed: 'Road closed', oneway: 'Closed one way', area: 'Closed area' };
const FAILED = 'That did not work. Nothing was changed. Try again.';
const WHY = { gone: 'Someone else deleted this in the meantime.', full: 'There are too many map changes. Delete some old ones first.', 'bad-body': 'Something is missing: a title and at least one point on the map.' };
const local = (ms) => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
const stamp = (v) => (v ? new Date(v).getTime() || 0 : 0);
const BASE = window.__TAURI_INTERNALS__ || !location.protocol.startsWith('http') ? 'https://slovaktransit.xyz' : '';

let lib = null;

function loadLib(root) {
	root.append(h('link', { rel: 'stylesheet', href: '/vendor/maplibre-gl.css' }));
	if (lib || window.maplibregl) return Promise.resolve(lib = window.maplibregl);
	return new Promise((resolve, reject) => {
		const s = document.createElement('script');
		s.src = '/vendor/maplibre-gl.js';
		s.onload = () => resolve(lib = window.maplibregl);
		s.onerror = reject;
		document.head.append(s);
	});
}

const LOOK = { Icon: '', Size: 1, Effect: '', Color: '#d8001c' };
const ICON_USE = {
	Bus2D: 'Buses in lists, tabs and buttons', Train2D: 'Trains in lists, tabs and buttons', Tram2D: 'Metro in lists', Tram2DPantograph: 'Trams in lists',
	BusIcon3D: 'Buses on the map', TrolleybusIcon3D: 'Trolleybuses on the map', TramIcon3D: 'Trams on the map', TrainIcon3D: 'Trains on the map',
	SmallBusCityStop: 'City stops on the map', SmallSADStop: 'SAD stops on the map', ZSSKStopSmall: 'Railway stops on the map',
	BusStopCity: 'Main city stops, zoomed out', SADMainStation: 'Main bus stations, zoomed out', TrainStation: 'Railway stations, zoomed out',
	TrafficCone: 'Traffic: lane closed', TrafficJam: 'Traffic: queue',
};

const blank = () => ({ Id: '', Sign: 'works', Title: '', Text: '', Place: '', Delay: 0, From: '', To: '', Points: [], ...LOOK });
const EFFECT_NAMES = [['', 'None'], ['pulse', 'Warning pulse'], ['glow', 'Glow'], ['blink', 'Blink']];
const iconUrl = (id) => `${BASE}/up/icon/${id}`;

// A picture from the computer becomes a 128 × 128 PNG: small, and nothing in it can run.
async function toPng(file) {
	if (file.size > 8 * 1024 * 1024) throw new Error('big');
	const bitmap = await createImageBitmap(file).catch(async () => {
		const img = new Image();
		img.src = URL.createObjectURL(file);
		await img.decode();
		return img;
	});
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = 128;
	const k = Math.min(128 / bitmap.width, 128 / bitmap.height);
	const w = bitmap.width * k, h = bitmap.height * k;
	canvas.getContext('2d').drawImage(bitmap, (128 - w) / 2, (128 - h) / 2, w, h);
	const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let bin = '';
	for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
	return btoa(bin);
}

// Traffic events the team places themselves, changes to police events, and stops moved, renamed or hidden.
// Saved changes reach every open app within seconds.
export function placesPage({ call, put, toast, root }) {
	const el = h('div', { class: 'places' });
	let marks = [];
	let events = [];
	let mode = 'traffic';
	let form = null;
	let stop = null;
	let map = null;
	let drag = null;
	let stopsShown = [];
	let icons = [];
	const api = import('/js/core/api.js').catch(() => null);

	const lists = h('div');
	const editor = h('div');
	const mapEl = h('div', { class: 'pl-map' });
	const hint = h('p', { class: 'muted pl-hint' });

	async function load() {
		try {
			marks = (await call('marks')).body.List ?? [];
			icons = (await call('icons')).body.List ?? [];
			const r = await fetch(`${BASE}/up/traffic`, { cache: 'no-store' }).then((x) => x.json());
			events = r.Events ?? [];
		} catch {
			toast(FAILED, true);
		}
		paint();
	}

	async function send(body, done) {
		const r = await put('marks', body).catch(() => null);
		if (!r || r.body.Error) {
			toast(WHY[r?.body.Error] ?? FAILED, true);
			return false;
		}
		marks = r.body.List;
		toast(done);
		setTimeout(load, 1500);
		return true;
	}

	const mine = () => marks.filter((m) => m.Kind === 'road');
	const policeEdit = (id) => marks.find((m) => m.Kind === 'police' && m.Target === id);
	const stopEdit = (id) => marks.find((m) => m.Kind === 'stop' && m.Stop === id);

	function draw() {
		if (!map?.getSource('ev')) return;
		const shown = [...events.filter((e) => !(form?.Id && e.Id === `admin:${form.Id}`))];
		const look = (e) => ({ sign: signOf(e), icon: e.Icon ?? '', size: e.Size ?? 1 });
		const feats = shown.flatMap((e) => [
			...e.Lines.map((l) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: l }, properties: look(e) })),
			...e.Points.map((p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: look(e) })),
		]);
		if (form) {
			if (form.Points.length > 1) feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: form.Points }, properties: { ...look(form), draft: 1 } });
			if (form.Points.length) feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: form.Points[0] }, properties: { ...look(form), draft: 1 } });
		}
		map.getSource('ev').setData({ type: 'FeatureCollection', features: feats });
		const fixes = new Map(marks.filter((m) => m.Kind === 'stop').map((m) => [m.Stop, m]));
		map.getSource('stops').setData({ type: 'FeatureCollection', features: mode === 'stops' ? stopsShown.map((s) => {
			const f = fixes.get(s.Id);
			return { type: 'Feature', geometry: { type: 'Point', coordinates: [s.Lon, s.Lat] }, properties: { id: s.Id, name: f?.Name || s.Name, fixed: f ? 1 : 0, hidden: f?.Hidden ? 1 : 0, sel: stop?.Id === s.Id ? 1 : 0 } };
		}) : [] });
	}

	async function loadStops() {
		if (mode !== 'stops' || !map || map.getZoom() < 14.5) {
			stopsShown = [];
			return draw();
		}
		const m = await api;
		if (!m?.inBrowser) return;
		const b = map.getBounds();
		const settings = JSON.parse(localStorage.getItem('sp.settings') ?? '{}');
		try {
			const r = await m.api('/api/stops/box', { params: { bbox: [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map((x) => x.toFixed(4)), providers: settings.Providers ?? [], children: 1 } });
			stopsShown = r.Stops ?? [];
		} catch {
			stopsShown = [];
		}
		draw();
	}

	async function startMap() {
		try {
			await loadLib(root());
		} catch {
			mapEl.replaceChildren(h('p', { class: 'muted' }, 'The map could not be loaded.'));
			return;
		}
		map = new lib.Map({ container: mapEl, style: STYLE, center: [18.74, 49.223], zoom: 12.5, attributionControl: { compact: true } });
		map.addControl(new lib.NavigationControl({ showCompass: false }), 'top-right');
		map.on('load', async () => {
			await Promise.all(Object.keys(SIGNS).map((k) => new Promise((resolve) => {
				const img = new Image();
				img.onload = () => {
					if (!map.hasImage(`s-${k}`)) map.addImage(`s-${k}`, img, { pixelRatio: signPx(img) });
					resolve();
				};
				img.onerror = resolve;
				img.src = signUrl(k);
			})));
			map.addSource('ev', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
			map.addSource('stops', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
			map.addLayer({ id: 'ev-line', type: 'line', source: 'ev', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['case', ['==', ['get', 'draft'], 1], '#0a63d1', '#d8001c'], 'line-width': 5, 'line-opacity': .85 } });
			map.addLayer({ id: 'ev', type: 'symbol', source: 'ev', filter: ['==', ['geometry-type'], 'Point'], layout: { 'icon-image': ['case', ['!=', ['get', 'icon'], ''], ['concat', 'icon-', ['get', 'icon']], ['concat', 's-', ['get', 'sign']]], 'icon-size': ['*', .8, ['get', 'size']], 'icon-allow-overlap': true } });
			map.addLayer({ id: 'stops', type: 'circle', source: 'stops', paint: { 'circle-radius': ['case', ['==', ['get', 'sel'], 1], 9, 6], 'circle-color': ['case', ['==', ['get', 'hidden'], 1], '#8b8f99', ['==', ['get', 'fixed'], 1], '#0a7d3e', '#0a63d1'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
			map.addLayer({ id: 'stop-names', type: 'symbol', source: 'stops', minzoom: 15.5, layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top' }, paint: { 'text-color': '#1c1c1e', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });
			draw();
		});
		map.on('moveend', loadStops);
		map.on('styleimagemissing', (e) => {
			if (!/^icon-[a-f0-9]{18}$/.test(e.id)) return;
			fetch(iconUrl(e.id.slice(5))).then((r) => r.blob()).then(createImageBitmap).then((img) => !map.hasImage(e.id) && map.addImage(e.id, img, { pixelRatio: 2 })).catch(() => {});
		});
		map.on('click', (e) => {
			if (mode === 'traffic' && form) {
				form.Points.push([+e.lngLat.lng.toFixed(6), +e.lngLat.lat.toFixed(6)]);
				paintEditor();
				return draw();
			}
			if (mode !== 'stops') return;
			const hit = map.queryRenderedFeatures([[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]], { layers: ['stops'] })[0];
			const s = hit && stopsShown.find((x) => x.Id === hit.properties.id);
			if (s) pickStop(s);
		});
		map.on('mouseenter', 'stops', () => (map.getCanvas().style.cursor = 'pointer'));
		map.on('mouseleave', 'stops', () => (map.getCanvas().style.cursor = ''));
	}

	function pickStop(s) {
		const f = stopEdit(s.Id);
		stop = { Id: s.Id, Name: s.Name, Lat: f?.Lat ?? s.Lat, Lon: f?.Lon ?? s.Lon, Rename: f?.Name ?? '', Hidden: !!f?.Hidden, Moved: f?.Lat !== null && f?.Lat !== undefined, Was: [s.Lat, s.Lon] };
		drag?.remove();
		drag = new lib.Marker({ color: '#0a7d3e', draggable: true }).setLngLat([stop.Lon, stop.Lat]).addTo(map);
		drag.on('dragend', () => {
			const p = drag.getLngLat();
			stop.Lat = +p.lat.toFixed(6);
			stop.Lon = +p.lng.toFixed(6);
			stop.Moved = true;
			paintEditor();
		});
		paintEditor();
		draw();
	}

	function signPicker() {
		return h('div', { class: 'pl-signs', role: 'radiogroup', 'aria-label': 'Sign' }, Object.keys(SIGNS).map((k) => h('button', { type: 'button', role: 'radio', 'aria-checked': form.Sign === k ? 'true' : 'false', title: SIGN_NAMES[k], onclick: () => {
			form.Sign = k;
			paintEditor();
			draw();
		} }, h('img', { src: signUrl(k), alt: '', width: 34, height: 34 }), h('span', null, SIGN_NAMES[k]))));
	}

	// Sign or own icon, its size, and an effect around it.
	function lookControls(f, redraw) {
		const upload = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/svg+xml,image/gif', hidden: true, onchange: async (e) => {
			const file = e.target.files[0];
			if (!file) return;
			try {
				const Png = await toPng(file);
				const r = await put('icons', { Png });
				if (r.body.Error) throw new Error(r.body.Error);
				icons = r.body.List;
				f.Icon = icons[0]?.Id ?? '';
				toast('Uploaded. It can be used on any event.');
			} catch (err) {
				toast(err.message === 'full' ? 'There are too many icons. Delete some first.' : 'That picture could not be used. Try a PNG, JPG or SVG under 8 MB.', true);
			}
			redraw();
		} });
		const gallery = h('div', { class: 'pl-icons' },
			h('button', { type: 'button', class: 'pl-icon', 'aria-pressed': f.Icon ? 'false' : 'true', title: 'Use the road sign', onclick: () => { f.Icon = ''; redraw(); } }, h('img', { src: signUrl(f.Sign || 'warn'), alt: '' }), h('span', null, 'Sign')),
			icons.map((x) => h('div', { class: 'pl-icon-w' },
				h('button', { type: 'button', class: 'pl-icon', 'aria-pressed': f.Icon === x.Id ? 'true' : 'false', onclick: () => { f.Icon = x.Id; redraw(); } }, h('img', { src: iconUrl(x.Id), alt: '' })),
				h('button', { type: 'button', class: 'pl-icon-x', title: 'Delete this icon', 'aria-label': 'Delete this icon', onclick: async () => {
					if (!await ask(root(), { title: 'Delete this icon?', text: 'Events that use it show their road sign instead.', ok: 'Delete', danger: true })) return;
					const r = await put('icons', { Op: 'delete', Id: x.Id }).catch(() => null);
					if (r?.body.List) icons = r.body.List;
					if (f.Icon === x.Id) f.Icon = '';
					redraw();
				} }, '×'))),
			h('button', { type: 'button', class: 'pl-icon add', onclick: () => upload.click() }, icon('plus'), h('span', null, 'Upload')), upload);
		const size = h('output', null, `${Math.round(f.Size * 100)} %`);
		const slider = h('input', { type: 'range', min: .4, max: 4, step: .05, value: f.Size, 'aria-label': 'Size', oninput: (e) => {
			f.Size = +e.target.value;
			size.textContent = `${Math.round(f.Size * 100)} %`;
			e.target.style.setProperty('--p', `${((f.Size - .4) / 3.6) * 100}%`);
			draw();
		} });
		slider.style.setProperty('--p', `${((f.Size - .4) / 3.6) * 100}%`);
		return h('div', { class: 'pl-look' },
			h('h3', null, 'Look'),
			gallery,
			h('div', { class: 'pl-row' }, h('label', null, 'Size '), slider, size),
			h('div', { class: 'pl-row' }, seg(EFFECT_NAMES, f.Effect, (v) => { f.Effect = v; redraw(); }, 'Effect'),
				f.Effect ? h('label', null, 'Color ', h('input', { type: 'color', value: f.Color, oninput: (e) => { f.Color = e.target.value; } })) : null),
			f.Effect ? h('p', { class: 'muted' }, 'The effect shows in the apps around the sign or icon.') : null);
	}

	function policeEditor() {
		const f = form;
		return panel(`Look of “${f.Label || f.Target}”`,
			h('p', { class: 'muted' }, 'Only how it looks changes. The text stays as the police wrote it.'),
			h('div', { class: 'pl-row' }, h('label', null, 'Sign '), h('select', { onchange: (e) => { f.Sign = e.target.value; paintEditor(); draw(); } }, h('option', { value: '' }, 'From the report'), Object.keys(SIGNS).map((k) => h('option', { value: k, selected: f.Sign === k }, SIGN_NAMES[k])))),
			lookControls(f, () => { paintEditor(); draw(); }),
			h('div', { class: 'pl-row' }, h('span', { style: 'flex:1' }),
				h('button', { class: 'btn', type: 'button', onclick: () => { form = null; paint(); } }, 'Cancel'),
				h('button', { class: 'btn main', type: 'button', onclick: async () => {
					const plain = !f.Sign && !f.Icon && f.Size === 1 && !f.Effect;
					const done = plain ? (f.Id ? await send({ Op: 'delete', Id: f.Id }, 'It looks as reported again.') : true) : await send({ Op: 'save', Mark: { Kind: 'police', Target: f.Target, Label: f.Label, Hidden: false, Sign: f.Sign, Icon: f.Icon, Size: f.Size, Effect: f.Effect, Color: f.Color } }, 'Saved. Every open app shows it in a few seconds.');
					if (done) {
						form = null;
						paint();
					}
				} }, 'Save')));
	}

	const field = (label, input) => h('div', { class: 'item wide' }, h('div', { class: 'txt' }, h('label', null, label)), input);

	function trafficEditor() {
		const f = form;
		let save = null;
		const check = () => save && (save.disabled = !f.Points.length || !f.Title.trim());
		const out = panel(f.Id ? 'Edit traffic event' : 'New traffic event',
			h('p', { class: 'muted' }, 'Click the map where it is. One click puts a sign there; more clicks draw the stretch of road, from its start to its end.'),
			signPicker(),
			lookControls(f, () => { paintEditor(); draw(); }),
			field('Title, shown big', h('input', { type: 'text', maxLength: 160, value: f.Title, placeholder: 'Uzávierka Hálkovej ulice', oninput: (e) => { f.Title = e.target.value; check(); } })),
			field('What happens and what to do', h('textarea', { rows: 3, maxLength: 1200, value: f.Text, oninput: (e) => { f.Text = e.target.value; } })),
			field('Place', h('input', { type: 'text', maxLength: 120, value: f.Place, placeholder: 'Žilina, Hálkova', oninput: (e) => { f.Place = e.target.value; } })),
			h('div', { class: 'pl-row' },
				h('label', null, 'From ', h('input', { type: 'datetime-local', value: f.From, oninput: (e) => { f.From = e.target.value; } })),
				h('label', null, 'Until ', h('input', { type: 'datetime-local', value: f.To, oninput: (e) => { f.To = e.target.value; } })),
				h('label', null, 'Delay (min) ', h('input', { type: 'number', min: 0, max: 600, value: f.Delay || '', style: 'width:6em', oninput: (e) => { f.Delay = Math.max(0, Math.min(600, Math.round(+e.target.value || 0))); } }))),
			h('p', { class: 'muted' }, f.Points.length ? `${f.Points.length} ${f.Points.length === 1 ? 'point: a sign' : 'points: a line along them'}` : 'No point yet. Click the map.'),
			h('div', { class: 'pl-row' },
				h('button', { class: 'btn', type: 'button', disabled: !f.Points.length, onclick: () => { f.Points.pop(); paintEditor(); draw(); } }, 'Undo last point'),
				h('button', { class: 'btn', type: 'button', disabled: !f.Points.length, onclick: () => { f.Points = []; paintEditor(); draw(); } }, 'Clear points'),
				h('span', { style: 'flex:1' }),
				h('button', { class: 'btn', type: 'button', onclick: () => { form = null; paint(); } }, 'Cancel'),
				save = h('button', { class: 'btn main', type: 'button', disabled: !f.Points.length || !f.Title.trim(), onclick: async () => {
					const Mark = { Kind: 'road', Sign: f.Sign, Icon: f.Icon, Size: f.Size, Effect: f.Effect, Color: f.Color, Title: f.Title, Text: f.Text, Place: f.Place, Delay: f.Delay, From: stamp(f.From), To: stamp(f.To), Points: f.Points.length === 1 ? f.Points : [f.Points[0]], Lines: f.Points.length > 1 ? [f.Points] : [] };
					if (await send({ Op: 'save', Id: f.Id || undefined, Mark }, 'Saved. Every open app shows it in a few seconds.')) {
						form = null;
						paint();
					}
				} }, 'Save')));
		return out;
	}

	function stopEditor() {
		const s = stop;
		const f = stopEdit(s.Id);
		let save = null;
		const check = () => save && (save.disabled = !s.Moved && !s.Rename.trim() && !s.Hidden && !f);
		const out = panel(s.Name,
			h('p', { class: 'muted' }, `${s.Id}. Drag the green pin to where the stop really is.`),
			s.Moved ? h('p', null, `New place: ${s.Lat.toFixed(6)}, ${s.Lon.toFixed(6)}`) : null,
			field('Name shown in the app (empty keeps the timetable name)', h('input', { type: 'text', maxLength: 80, value: s.Rename, placeholder: s.Name, oninput: (e) => { s.Rename = e.target.value; check(); } })),
			h('label', { class: 'pl-check' }, h('input', { type: 'checkbox', checked: s.Hidden, onchange: (e) => { s.Hidden = e.target.checked; check(); } }), ' Hide this stop on the map'),
			h('div', { class: 'pl-row' },
				f ? h('button', { class: 'btn bad', type: 'button', onclick: async () => {
					if (await ask(root(), { title: 'Undo all changes to this stop?', text: 'It goes back to the place and name from the timetable.', ok: 'Undo', danger: true }) && await send({ Op: 'delete', Id: f.Id }, 'The stop is back as in the timetable.')) closeStop();
				} }, 'Undo changes') : null,
				h('span', { style: 'flex:1' }),
				h('button', { class: 'btn', type: 'button', onclick: closeStop }, 'Close'),
				save = h('button', { class: 'btn main', type: 'button', disabled: !s.Moved && !s.Rename.trim() && !s.Hidden && !f, onclick: async () => {
					const Mark = { Kind: 'stop', Stop: s.Id, Label: s.Name, Lat: s.Moved ? s.Lat : null, Lon: s.Moved ? s.Lon : null, Name: s.Rename, Hidden: s.Hidden };
					if (!Mark.Lat && !Mark.Name.trim() && !Mark.Hidden) {
						if (f && await send({ Op: 'delete', Id: f.Id }, 'The stop is back as in the timetable.')) closeStop();
						return;
					}
					if (await send({ Op: 'save', Mark }, 'Saved. Every open app uses it in a few seconds.')) closeStop();
				} }, 'Save')));
		return out;
	}

	function closeStop() {
		stop = null;
		drag?.remove();
		drag = null;
		paint();
	}

	function paintEditor() {
		editor.replaceChildren(mode === 'traffic' && form?.Kind === 'police' ? policeEditor() : mode === 'traffic' && form ? trafficEditor() : mode === 'stops' && stop ? stopEditor() : '');
		hint.textContent = mode === 'traffic' ? (form ? 'Click the map to place the event.' : 'Signs show every event the apps get right now.') : mode === 'icons' ? 'Replace any picture the app uses, whenever you want.' : 'Zoom in to see the stops. Click one to move, rename or hide it.';
	}

	function trafficLists() {
		const act = (text, fn, bad) => h('button', { class: `btn${bad ? ' bad' : ''}`, type: 'button', onclick: fn }, text);
		const own = mine();
		const police = events.filter((e) => e.By !== 'admin');
		const hidden = marks.filter((m) => m.Kind === 'police' && m.Hidden);
		const fly = (e) => {
			const p = e.Points[0] ?? e.Lines[0]?.[0];
			if (p) map?.flyTo({ center: p, zoom: 15 });
		};
		const row = (e, ...buttons) => h('div', { class: 'row pl-ev' }, h('img', { src: signUrl(signOf(e)), alt: '', width: 28, height: 28 }), h('button', { class: 'pl-t', type: 'button', onclick: () => fly(e) }, h('strong', null, e.Title || SIGN_NAMES[signOf(e)]), h('small', { class: 'muted' }, [e.Place, e.To ? `until ${when(e.To)}` : 'no end set'].filter(Boolean).join(' · '))), ...buttons);
		return [
			panel('Your events',
				h('div', { class: 'pl-row' }, h('button', { class: 'btn main', type: 'button', onclick: () => { form = blank(); form.From = local(Date.now()); paint(); } }, icon('plus'), ' New event')),
				rows(own.map((m) => row({ ...m, Lines: m.Lines, Points: m.Points },
					act('Edit', () => { form = { ...LOOK, Id: m.Id, Sign: m.Sign, Icon: m.Icon ?? '', Size: m.Size ?? 1, Effect: m.Effect ?? '', Color: m.Color ?? LOOK.Color, Title: m.Title, Text: m.Text, Place: m.Place, Delay: m.Delay, From: local(m.From), To: local(m.To), Points: m.Lines[0] ? [...m.Lines[0]] : [...m.Points] }; paint(); }),
					act('Delete', async () => {
						if (await ask(root(), { title: 'Delete this event?', text: 'It disappears from every app in a few seconds.', ok: 'Delete', danger: true })) send({ Op: 'delete', Id: m.Id }, 'Deleted.');
					}, true))), 'None yet.')),
			panel('From the police',
				h('p', { class: 'muted' }, 'Read from the police map every 5 minutes. You can give an event another sign or hide it from the apps.'),
				rows(police.map((e) => {
					const edit = policeEdit(e.Id);
					const pick = h('select', { 'aria-label': 'Sign', onchange: (ev) => (ev.target.value ? send({ Op: 'save', Mark: { Kind: 'police', Target: e.Id, Label: e.Title || e.Place, Hidden: false, Sign: ev.target.value } }, 'The sign is changed for everybody.') : edit && send({ Op: 'delete', Id: edit.Id }, 'The sign follows the report again.')) },
						h('option', { value: '' }, 'Sign from the report'), Object.keys(SIGNS).map((k) => h('option', { value: k, selected: edit?.Sign === k }, SIGN_NAMES[k])));
					return row(e, pick, act('Look…', () => { form = { ...LOOK, Kind: 'police', Id: edit?.Id ?? '', Target: e.Id, Label: e.Title || e.Place, Sign: edit?.Sign ?? '', Icon: edit?.Icon ?? '', Size: edit?.Size ?? 1, Effect: edit?.Effect ?? '', Color: edit?.Color ?? LOOK.Color, Points: [] }; paint(); }), act('Hide', () => send({ Op: 'save', Mark: { Kind: 'police', Target: e.Id, Label: e.Title || e.Place, Hidden: true, Sign: edit?.Sign ?? '' } }, 'Hidden from every app.'), true));
				}), 'The police report nothing right now.'),
				hidden.length ? h('details', null, h('summary', null, `${hidden.length} hidden`), rows(hidden.map((m) => h('div', { class: 'row' }, h('span', null, m.Label || m.Target), act('Show again', () => send({ Op: 'delete', Id: m.Id }, 'It is shown again.')))))) : null),
		];
	}

	// Every picture the app uses, each replaceable by an upload and back to the original with one click.
	function iconLists() {
		const own = new Map(marks.filter((m) => m.Kind === 'appicon').map((m) => [m.Name, m]));
		const replace = (name) => {
			const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/svg+xml,image/gif', hidden: true, onchange: async (e) => {
				const file = e.target.files[0];
				if (!file) return;
				try {
					const r = await put('icons', { Png: await toPng(file) });
					if (r.body.Error) throw new Error(r.body.Error);
					icons = r.body.List;
					await send({ Op: 'save', Mark: { Kind: 'appicon', Name: name, Icon: icons[0].Id } }, 'Replaced. Every open app uses it in a few seconds.');
				} catch (err) {
					toast(err.message === 'full' ? 'There are too many icons. Delete some first.' : 'That picture could not be used. Try a PNG, JPG or SVG under 8 MB.', true);
				}
			} });
			input.click();
		};
		return [panel('App icons',
			h('p', { class: 'muted' }, 'Upload a picture to use it instead. Use one with a transparent background: pictures for lists and tabs take the color of the text around them and pictures in the vehicle circles on the map are shown in white, so only their shape counts. Stop and traffic pictures keep their colors. Traffic events from the police keep their drawn road signs.'),
			h('div', { class: 'pl-appicons' }, ICON_NAMES.map((name) => {
				const m = own.get(name);
				return h('div', { class: 'pl-appicon' },
					h('div', { class: 'pl-pics' }, h('img', { src: `${BASE}/icons/set/light/${name}.png`, alt: '', title: 'Original' }), m ? [h('span', null, '→'), h('img', { src: iconUrl(m.Icon), alt: '', title: 'In use' })] : null),
					h('strong', null, name), h('small', { class: 'muted' }, ICON_USE[name] ?? ''),
					h('div', { class: 'pl-row' },
						h('button', { class: 'btn', type: 'button', onclick: () => replace(name) }, m ? 'Replace again' : 'Replace'),
						m ? h('button', { class: 'btn bad', type: 'button', onclick: async () => {
							if (await ask(root(), { title: 'Use the original again?', text: 'Every app goes back to the picture that came with it.', ok: 'Use the original', danger: true })) send({ Op: 'delete', Id: m.Id }, 'The original is back.');
						} }, 'Original') : null));
			})))];
	}

	function stopLists() {
		const list = marks.filter((m) => m.Kind === 'stop');
		return [panel('Changed stops',
			rows(list.map((m) => h('div', { class: 'row' }, h('span', null, h('strong', null, m.Name || m.Label || m.Stop), h('small', { class: 'muted' }, ` ${[m.Lat !== null ? 'moved' : '', m.Name ? 'renamed' : '', m.Hidden ? 'hidden' : ''].filter(Boolean).join(', ')}`)),
				h('button', { class: 'btn', type: 'button', onclick: () => {
					if (m.Lat !== null) map?.flyTo({ center: [m.Lon, m.Lat], zoom: 17 });
				} }, 'Show'),
				h('button', { class: 'btn bad', type: 'button', onclick: async () => {
					if (await ask(root(), { title: 'Undo all changes to this stop?', text: 'It goes back to the place and name from the timetable.', ok: 'Undo', danger: true })) send({ Op: 'delete', Id: m.Id }, 'The stop is back as in the timetable.');
				} }, 'Undo'))), 'No stop is changed.'))];
	}

	function paint() {
		lists.replaceChildren(...(mode === 'traffic' ? trafficLists() : mode === 'icons' ? iconLists() : stopLists()));
		mapEl.hidden = mode === 'icons';
		paintEditor();
		draw();
	}

	const modes = seg([['traffic', 'Traffic events'], ['stops', 'Stops'], ['icons', 'App icons']], mode, (m) => {
		mode = m;
		form = null;
		closeStop();
		loadStops();
	}, 'What to edit');

	el.append(h('div', { class: 'pl-top' }, modes, hint), mapEl, editor, lists);
	paintEditor();

	return {
		el,
		ready: () => {
			startMap();
			load();
		},
		update: () => {},
		leave: () => {
			map?.remove();
			map = null;
		},
	};
}
