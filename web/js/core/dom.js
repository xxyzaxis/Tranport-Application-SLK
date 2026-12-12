const paths = {
	bus: '<path d="M7 3h10a2.5 2.5 0 0 1 2.5 2.5V17a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1V5.5A2.5 2.5 0 0 1 7 3z"/><path d="M6.5 6.5h11v5h-11z"/><path d="M7.5 18v2.5M16.5 18v2.5M2.5 7v3M21.5 7v3"/><circle cx="8" cy="14.6" r=".35"/><circle cx="16" cy="14.6" r=".35"/>',
	trolleybus: '<path d="M9.5 5.5L6.5 1M13.5 5.5L10.5 1"/><path d="M7 5.5h10a2.5 2.5 0 0 1 2.5 2.5v9a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1V8A2.5 2.5 0 0 1 7 5.5z"/><path d="M6.5 8.5h11v4h-11z"/><path d="M7.5 18v2.5M16.5 18v2.5"/><circle cx="8" cy="15.2" r=".35"/><circle cx="16" cy="15.2" r=".35"/>',
	tram: '<path d="M9 1.5h6M12 1.5L9.5 5M12 1.5l2.5 3.5"/><path d="M8 5h8a3 3 0 0 1 3 3v8a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V8a3 3 0 0 1 3-3z"/><path d="M7 8h10v4H7z"/><path d="M9 18l-1.5 3M15 18l1.5 3M4 22.5h16"/><circle cx="8.5" cy="15" r=".35"/><circle cx="15.5" cy="15" r=".35"/>',
	train: '<path d="M12 2.5c4.4 0 7 1.6 7 4.5v9a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 16V7c0-2.9 2.6-4.5 7-4.5z"/><path d="M7 7.5c0-1 1.8-1.8 5-1.8s5 .8 5 1.8v3.5H7z"/><path d="M8.5 18.5L6 22M15.5 18.5L18 22M4 22h16"/><circle cx="8.5" cy="14.5" r=".35"/><circle cx="15.5" cy="14.5" r=".35"/>',
	metro: '<path d="M7 3h10a3 3 0 0 1 3 3v10a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16V6a3 3 0 0 1 3-3z"/><path d="M8.5 15.5V8l3.5 4 3.5-4v7.5"/><path d="M8 18.5L6 22M16 18.5l2 3.5"/>',
	ferry: '<path d="M3 17c2 2 4 2 6 0 2 2 4 2 6 0 2 2 4 2 6 0M5 14l1-5h12l1 5M9 9V5h6v4"/>',
	cable: '<path d="M3 4l18 4M12 6v4"/><rect x="7" y="10" width="10" height="9" rx="2"/>',
	walk: '<circle cx="13" cy="4" r="1.6"/><path d="M10 21l2-6 3 3v4M9 11l3-3 3 3 3 1M12 8l-2 7"/>',
	city: '<path d="M4 21V9l5-3v15M9 21V4l6 3v14M15 21V11l5 2v8M3 21h18"/>',
	route: '<circle cx="6" cy="6" r="2.4"/><circle cx="18" cy="18" r="2.4"/><path d="M8.4 6H15a3 3 0 0 1 0 6H9a3 3 0 0 0 0 6h6.6"/>',
	search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
	star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
	bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0"/>',
	gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
	back: '<path d="M15 5l-7 7 7 7"/>',
	close: '<path d="M6 6l12 12M18 6L6 18"/>',
	chev: '<path d="M9 5l7 7-7 7"/>',
	swap: '<path d="M7 4v16M3 8l4-4 4 4M17 20V4M21 16l-4 4-4-4"/>',
	locate: '<path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
	alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.01"/>',
	clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
	live: '<path d="M5 12a7 7 0 0 1 14 0M8.5 12a3.5 3.5 0 0 1 7 0"/><circle cx="12" cy="12" r="1"/>',
	pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
	track: '<path d="M4 12h3l3-7 4 14 3-7h3"/>',
	map: '<path d="M9 4l-6 2v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
	offline: '<path d="M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 12.6a10 10 0 0 1 4-2.3M19 12.6a10 10 0 0 0-2.5-1.8M2 8.8a15 15 0 0 1 4.2-2.7M22 8.8A15 15 0 0 0 11 5"/>',
	plus: '<path d="M12 5v14M5 12h14"/>',
	copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
	sync: '<path d="M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5"/>',
	trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
	info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>',
	down: '<path d="M6 9l6 6 6-6"/>',
	check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
	sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
	moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
	ticket: '<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/><path d="M14 6v12" stroke-dasharray="2 2"/>',
	lowfloor: '<circle cx="10" cy="4.5" r="1.8"/><path d="M10 7.5v6h6l2.5 5.5M10 10.5h5"/><path d="M7.5 10.2a5.5 5.5 0 1 0 7.8 6.6"/>',
	snow: '<path d="M12 2v20M4.5 6.5l15 11M19.5 6.5l-15 11M9.5 3.5L12 6l2.5-2.5M9.5 20.5L12 18l2.5 2.5M3.3 10.3l3.3.9-.9 3.3M20.7 13.7l-3.3-.9.9-3.3"/>',
	next: '<path d="M5 12h12M13 7l5 5-5 5"/><path d="M5 7v10"/>',
	list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
	auto: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none"/>',
};

export function iconPath(name) {
	return paths[name] ?? paths.bus;
}

export function icon(name, cls = '') {
	const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	s.setAttribute('viewBox', '0 0 24 24');
	s.setAttribute('class', `i ${cls}`.trim());
	s.setAttribute('aria-hidden', 'true');
	s.innerHTML = paths[name] ?? paths.bus;
	return s;
}

export function h(tag, props, ...children) {
	const el = document.createElement(tag);
	if (props) {
		for (const [k, v] of Object.entries(props)) {
			if (v === undefined || v === null || v === false) continue;
			if (k === 'class') el.className = v;
			else if (k === 'style' && typeof v === 'object') for (const [sk, sv] of Object.entries(v)) { if (sv == null) continue; if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
			else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
			else if (k === 'dataset') Object.assign(el.dataset, v);
			else if (k === 'text') el.textContent = v;
			else el.setAttribute(k, v === true ? '' : v);
		}
	}
	for (const c of children.flat(Infinity)) {
		if (c === null || c === undefined || c === false) continue;
		el.append(c instanceof Node ? c : document.createTextNode(String(c)));
	}
	return el;
}

export function clear(el) {
	while (el.firstChild) el.firstChild.remove();
	return el;
}

export function patch(el, ...children) {
	clear(el).append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
	return el;
}

let toastTimer = 0;

export function toast(text) {
	const el = document.getElementById('toast');
	el.textContent = text;
	el.hidden = false;
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => (el.hidden = true), 2600);
}
