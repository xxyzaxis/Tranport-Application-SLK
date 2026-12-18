import { iconSrc } from './iconset.js';

// Road signs for traffic events, drawn like the Slovak ones: warning triangles with a red edge, the two
// no-entry discs and a striped barrier. Each is a 24 × 24 SVG with a white halo so it reads on any map.
const RED = '#d8001c';
const INK = '#16181d';
const WATER = '#0b62c4';
const T = 'M12 2.6 22.4 20.6H1.6Z';

const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 24 24">${body}</svg>`;
const triangle = (inside) => svg(`<path d="${T}" fill="#fff" stroke="#fff" stroke-width="3.4" stroke-linejoin="round"/><path d="${T}" fill="#fff" stroke="${RED}" stroke-width="2.1" stroke-linejoin="round"/>${inside}`);
const car = (x, flip) => `<g transform="translate(${x} 0)${flip ? ' scale(-1 1)' : ''}"><path d="M-2.9 17.4v-1.5l.9-1.5h2.5l1.2 1.4.9.2v1.4z" fill="${INK}"/><path d="M-1.7 14.8h1l.7.9h-2.2z" fill="#fff"/><circle cx="-1.6" cy="17.6" r=".75" fill="${INK}" stroke="#fff" stroke-width=".35"/><circle cx="1" cy="17.6" r=".75" fill="${INK}" stroke="#fff" stroke-width=".35"/></g>`;

export const SIGNS = {
	cone: '',
	warn: triangle(`<path d="M12 8.9v5.2" stroke="${INK}" stroke-width="2.1" stroke-linecap="round"/><circle cx="12" cy="17" r="1.2" fill="${INK}"/>`),
	works: triangle(`<circle cx="9.7" cy="9.9" r="1.15" fill="${INK}"/><path d="M10.2 11.6l1.1 3.3M11.3 14.9l-1.4 2.9M11.3 14.9l1.6 2.8M10.5 12.5l2.6 1.4" stroke="${INK}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/><path d="M12.4 11.9l2.5 4.4" stroke="${INK}" stroke-width=".8" stroke-linecap="round"/><path d="M14.3 16.1l1.3-.7.6 1.2-1.3.6z" fill="${INK}"/><path d="M13.6 18.2c.8-1.9 1.9-2.6 3-2.6s2 .9 2.4 2.6z" fill="${INK}"/>`),
	crash: triangle(`<g transform="rotate(-8 9 17)">${car(9, true)}</g><g transform="rotate(8 15 17)">${car(15, false)}</g><path d="M12 10.1v1.5M10.4 10.9l.9 1.1M13.6 10.9l-.9 1.1" stroke="${RED}" stroke-width=".9" stroke-linecap="round"/>`),
	jam: triangle(`${car(9.4, false)}${car(14.9, false)}<path d="M8.6 12.6h6.8" stroke="${INK}" stroke-width="1.1" stroke-linecap="round"/><path d="M8.6 12.6l1.4-1.1M8.6 12.6l1.4 1.1" stroke="${INK}" stroke-width="1.1" stroke-linecap="round"/>`),
	ice: triangle(`<g stroke="${INK}" stroke-width="1.15" stroke-linecap="round" transform="translate(12 14.3)"><path d="M0-3.4V3.4M-2.95-1.7 2.95 1.7M-2.95 1.7 2.95-1.7"/><path d="M-.9-2.6 0-1.7.9-2.6M-.9 2.6 0 1.7.9 2.6M-2.7-.5-1.5-.85-1.8-2.05M2.7.5 1.5.85 1.8 2.05M-2.7.5-1.5.85-1.8 2.05M2.7-.5 1.5-.85 1.8-2.05" stroke-width=".8" fill="none"/></g>`),
	flood: triangle(`<path d="M7 13.6c.83-.9 1.67-.9 2.5 0s1.67.9 2.5 0 1.67-.9 2.5 0 1.67.9 2.5 0M7 16.6c.83-.9 1.67-.9 2.5 0s1.67.9 2.5 0 1.67-.9 2.5 0 1.67.9 2.5 0" fill="none" stroke="${WATER}" stroke-width="1.35" stroke-linecap="round"/>`),
	closed: svg(`<circle cx="12" cy="12" r="10.6" fill="#fff"/><circle cx="12" cy="12" r="8.6" fill="#fff" stroke="${RED}" stroke-width="2.6"/>`),
	oneway: svg(`<circle cx="12" cy="12" r="10.6" fill="#fff"/><circle cx="12" cy="12" r="9.6" fill="${RED}"/><rect x="5.6" y="10.2" width="12.8" height="3.6" rx=".5" fill="#fff"/>`),
	area: svg(`<defs><clipPath id="b"><rect x="2.6" y="7.2" width="18.8" height="6.6" rx="1.1"/></clipPath></defs><path d="M5.6 13.4v6.2M18.4 13.4v6.2" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/><path d="M5.6 13.4v6.2M18.4 13.4v6.2" stroke="${INK}" stroke-width="1.5" stroke-linecap="round"/><rect x="1.6" y="6.2" width="20.8" height="8.6" rx="2" fill="#fff"/><g clip-path="url(#b)"><rect x="2.6" y="7.2" width="18.8" height="6.6" fill="#fff"/><path d="M1 15.4 6.6 5.6M5.8 15.4 11.4 5.6M10.6 15.4 16.2 5.6M15.4 15.4 21 5.6M20.2 15.4 25.8 5.6" stroke="${RED}" stroke-width="2.4"/></g><rect x="2.6" y="7.2" width="18.8" height="6.6" rx="1.1" fill="none" stroke="${RED}" stroke-width="1"/>`),
};

// What the police report is shown with the road signs drawn above. Queues and lane closures, which the
// reports rarely name, use the pictures from the app's own icon set.
const PICTURES = { jam: 'TrafficJam', cone: 'TrafficCone' };
const LANE = /jazdn[ýy] pruh|pruh[ua]? |z[úu][žz]en|kužel|ku[žz]e[ľl]/i;

const WORKS = /pr[áa]c[ea]|rekon[sš]truk|oprav|v[ýy]stavb|stavebn|fr[ée]zov|asfalt|v[ýy]kop/i;
const ICE = /po[ľl]adov|n[áa]mraz|sneh|[šs]mykľ|k[ĺl]zav|zľadovaten/i;

// Which sign an event gets: closures by their kind, the rest by what the report says.
export function signOf(e) {
	if (e.Sign && SIGNS[e.Sign]) return e.Sign;
	if (e.Type === 'closed') return 'closed';
	if (e.Type === 'oneway') return 'oneway';
	if (e.Type === 'area') return 'area';
	if (e.Type === 'accident') return 'crash';
	if (e.Type === 'flood') return 'flood';
	const text = `${e.Title} ${e.Text}`;
	if (ICE.test(text)) return 'ice';
	if (LANE.test(text) && !/uzavret[áa] cesta|neprejazdn/i.test(text)) return 'cone';
	if (WORKS.test(text)) return 'works';
	if (e.Type === 'slow') return 'jam';
	return 'warn';
}

export const signUrl = (key) => (PICTURES[key] ? iconSrc(PICTURES[key]) : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SIGNS[key] || SIGNS.warn)}`);

// Pictures are larger than the drawn signs; both are shown at the same size.
export const signPx = (img) => Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height) / 32;
