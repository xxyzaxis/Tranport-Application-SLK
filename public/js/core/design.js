export const modern = !document.documentElement.classList.contains('legacy');

export const THEMES = [
	{ Id: 'light', Label: 'Light', Dark: false, Back: '#ffffff', Ink: '#171b24', Soft: '#687080', Line: '#e5e7eb', Accent: '#1769e8' },
	{ Id: 'white', Label: 'Theme_white', Dark: false, Back: '#ffffff', Ink: '#000000', Soft: '#4d4d4d', Line: '#e2e2e2', Accent: '#1769e8' },
	{ Id: 'sepia', Label: 'Sepia', Dark: false, Back: '#fbf6ec', Ink: '#33281c', Soft: '#665643', Line: '#e3d8c4', Accent: '#9c4b23' },
	{ Id: 'mint', Label: 'Theme_mint', Dark: false, Back: '#f2faf5', Ink: '#13261c', Soft: '#486353', Line: '#d0e4d8', Accent: '#0f7a53' },
	{ Id: 'rose', Label: 'Theme_rose', Dark: false, Back: '#fff5f6', Ink: '#2e161b', Soft: '#77515a', Line: '#f1d5da', Accent: '#c2334d' },
	{ Id: 'ice', Label: 'Theme_ice', Dark: false, Back: '#f1f7fc', Ink: '#0f2231', Soft: '#46637a', Line: '#cfe0ee', Accent: '#0b62a8' },
	{ Id: 'dim', Label: 'Dim', Dark: true, Back: '#1a1a1a', Ink: '#f2f2f2', Soft: '#b3b3b3', Line: '#333333', Accent: '#5aa5ff' },
	{ Id: 'dark', Label: 'Dark', Dark: true, Back: '#000000', Ink: '#f5f5f5', Soft: '#a8a8a8', Line: '#262626', Accent: '#4a9bff' },
	{ Id: 'midnight', Label: 'Theme_midnight', Dark: true, Back: '#0a1024', Ink: '#eaf0ff', Soft: '#a6b3d6', Line: '#222c50', Accent: '#7aa2ff' },
	{ Id: 'forest', Label: 'Theme_forest', Dark: true, Back: '#0c1510', Ink: '#e9f4ec', Soft: '#a5bcac', Line: '#213328', Accent: '#5fd08a' },
	{ Id: 'plum', Label: 'Theme_plum', Dark: true, Back: '#150e1c', Ink: '#f3ecf9', Soft: '#bcabcb', Line: '#30233c', Accent: '#c79bff' },
	{ Id: 'coffee', Label: 'Theme_coffee', Dark: true, Back: '#17110d', Ink: '#f7eee6', Soft: '#c5b2a1', Line: '#33281f', Accent: '#e8a868' },
	{ Id: 'contrast', Label: 'Theme_contrast', Dark: true, Back: '#000000', Ink: '#ffffff', Soft: '#ffffff', Line: '#8c8c8c', Accent: '#ffd60a' },
];

export const ACCENTS = { green: ['#167a45', '#3ccf7a'], orange: ['#c45e00', '#ff9f0a'], red: ['#c8243a', '#ff5b6e'], pink: ['#c92b66', '#ff6fa3'], purple: ['#7140d9', '#b28bff'], teal: ['#0b7f84', '#40c8e0'], indigo: ['#4f46e5', '#9593ff'], sky: ['#0277b8', '#38bdf8'], lime: ['#4d7c0f', '#a3e635'], amber: ['#a16207', '#facc15'], brown: ['#7c4a2d', '#cf9b78'], graphite: ['#3f3f46', '#d4d4d8'] };

// The colors of a theme as plain values, for things that cannot read the page's CSS (Android widgets).
export function paletteOf(id, accent) {
	const x = THEMES.find((y) => y.Id === id) ?? THEMES[0];
	return { Bg: x.Back, Ink: x.Ink, Ink2: x.Soft, Line: x.Line, Acc: ACCENTS[accent]?.[x.Dark ? 1 : 0] ?? x.Accent, Ok: x.Dark ? '#3ccf7a' : '#127040', Bad: x.Dark ? '#ff6b7c' : '#c83245' };
}
