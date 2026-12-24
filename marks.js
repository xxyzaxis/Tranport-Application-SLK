// What administrators put on the map: their own traffic events, changes to police events, and stops moved,
// renamed or hidden. Checked here, stored in the Hub, merged into the traffic data every app gets.
export const SIGNS = ['warn', 'works', 'cone', 'crash', 'jam', 'ice', 'flood', 'closed', 'oneway', 'area'];
const TYPES = { closed: 'closed', oneway: 'oneway', area: 'area', crash: 'accident', flood: 'flood', jam: 'slow' };

const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const time = (v) => (Number.isFinite(v) && v > 1.5e12 && v < 4.2e12 ? Math.round(v) : 0);
const inside = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && p[0] > 16 && p[0] < 23.5 && p[1] > 47.5 && p[1] < 50;
const EFFECTS = ['', 'pulse', 'glow', 'blink'];
// How an event is drawn: a sign or an uploaded icon, its size, and an effect around it in a color.
const look = (m) => ({ Icon: typeof m.Icon === 'string' && /^[a-f0-9]{18}$/.test(m.Icon) ? m.Icon : '', Size: Number.isFinite(m.Size) ? Math.round(Math.max(.4, Math.min(4, m.Size)) * 100) / 100 : 1, Effect: EFFECTS.includes(m.Effect) ? m.Effect : '', Color: typeof m.Color === 'string' && /^#[0-9a-f]{6}$/i.test(m.Color) ? m.Color.toLowerCase() : '#d8001c' });
const point = (p) => (inside(p) ? [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6] : null);

const ICON_NAMES = ['Bus2D', 'Train2D', 'Tram2D', 'Tram2DPantograph', 'BusIcon3D', 'TrolleybusIcon3D', 'TramIcon3D', 'TrainIcon3D', 'SmallBusCityStop', 'SmallSADStop', 'ZSSKStopSmall', 'BusStopCity', 'SADMainStation', 'TrainStation', 'TrafficCone', 'TrafficJam'];

export function cleanMark(m) {
	if (!m || typeof m !== 'object') return null;
	if (m.Kind === 'appicon') return ICON_NAMES.includes(m.Name) && typeof m.Icon === 'string' && /^[a-f0-9]{18}$/.test(m.Icon) ? { Kind: 'appicon', Name: m.Name, Icon: m.Icon } : null;
	if (m.Kind === 'road') {
		const Points = (Array.isArray(m.Points) ? m.Points : []).slice(0, 20).map(point).filter(Boolean);
		const Lines = (Array.isArray(m.Lines) ? m.Lines : []).slice(0, 10).map((l) => (Array.isArray(l) ? l.slice(0, 300).map(point).filter(Boolean) : [])).filter((l) => l.length > 1);
		const out = { Kind: 'road', Sign: SIGNS.includes(m.Sign) ? m.Sign : 'warn', Title: text(m.Title, 160), Text: text(m.Text, 1200), Place: text(m.Place, 120), Delay: Number.isInteger(m.Delay) && m.Delay > 0 && m.Delay < 600 ? m.Delay : 0, From: time(m.From), To: time(m.To), Points, Lines, ...look(m) };
		if (out.To && out.To <= Math.max(Date.now(), out.From)) return null;
		return (Points.length || Lines.length) && out.Title ? out : null;
	}
	if (m.Kind === 'police') {
		if (typeof m.Target !== 'string' || !/^police:\d{1,12}$/.test(m.Target)) return null;
		return { Kind: 'police', Target: m.Target, Label: text(m.Label, 160), Hidden: m.Hidden === true, Sign: SIGNS.includes(m.Sign) ? m.Sign : '', ...look(m) };
	}
	if (m.Kind === 'stop') {
		if (typeof m.Stop !== 'string' || !/^[a-z0-9-]{1,40}:[\w.:-]{1,80}$/.test(m.Stop)) return null;
		const at = point([m.Lon, m.Lat]);
		const out = { Kind: 'stop', Stop: m.Stop, Label: text(m.Label, 80), Lat: at ? at[1] : null, Lon: at ? at[0] : null, Name: text(m.Name, 80), Hidden: m.Hidden === true };
		return out.Lat !== null || out.Name || out.Hidden ? out : null;
	}
	return null;
}

// The police events with the administrators' changes, their own events, and the stop fixes.
export function merge(police, marks, now = Date.now()) {
	const edits = new Map(marks.filter((m) => m.Kind === 'police').map((m) => [m.Target, m]));
	const Events = police
		.filter((e) => !edits.get(e.Id)?.Hidden)
		.map((e) => {
			const m = edits.get(e.Id);
			if (!m) return e;
			return { ...e, ...(m.Sign ? { Sign: m.Sign } : {}), ...(m.Icon ? { Icon: m.Icon } : {}), ...(m.Size !== 1 ? { Size: m.Size } : {}), ...(m.Effect ? { Effect: m.Effect, Color: m.Color } : {}) };
		});
	for (const m of marks) {
		if (m.Kind !== 'road' || (m.To && m.To < now) || (m.From && m.From > now)) continue;
		Events.push({ Id: `admin:${m.Id}`, Type: TYPES[m.Sign] ?? 'situation', Sign: m.Sign, By: 'admin', Title: m.Title, Text: m.Text, Place: m.Place, Delay: m.Delay, Detour: '', From: m.From || m.At, To: m.To || null, Changed: m.Edited, Points: m.Points, Lines: m.Lines, Areas: [], ...(m.Icon ? { Icon: m.Icon } : {}), ...(m.Size && m.Size !== 1 ? { Size: m.Size } : {}), ...(m.Effect ? { Effect: m.Effect, Color: m.Color } : {}) });
	}
	const Stops = marks.filter((m) => m.Kind === 'stop').map((m) => ({ Stop: m.Stop, Lat: m.Lat, Lon: m.Lon, Name: m.Name, Hidden: m.Hidden }));
	const Icons = Object.fromEntries(marks.filter((m) => m.Kind === 'appicon').map((m) => [m.Name, m.Icon]));
	return { Events, Stops, Icons };
}
