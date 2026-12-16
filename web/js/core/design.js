export const modern = !document.documentElement.classList.contains('legacy');

export const THEMES = [
	{ Id: 'light', Label: 'Light', Dark: false, Back: '#ffffff', Ink: '#171b24', Accent: '#1769e8' },
	{ Id: 'white', Label: 'Theme_white', Dark: false, Back: '#ffffff', Ink: '#000000', Accent: '#1769e8' },
	{ Id: 'sepia', Label: 'Sepia', Dark: false, Back: '#fbf6ec', Ink: '#33281c', Accent: '#9c4b23' },
	{ Id: 'mint', Label: 'Theme_mint', Dark: false, Back: '#f2faf5', Ink: '#13261c', Accent: '#0f7a53' },
	{ Id: 'rose', Label: 'Theme_rose', Dark: false, Back: '#fff5f6', Ink: '#2e161b', Accent: '#c2334d' },
	{ Id: 'ice', Label: 'Theme_ice', Dark: false, Back: '#f1f7fc', Ink: '#0f2231', Accent: '#0b62a8' },
	{ Id: 'dim', Label: 'Dim', Dark: true, Back: '#1a1a1a', Ink: '#f2f2f2', Accent: '#5aa5ff' },
	{ Id: 'dark', Label: 'Dark', Dark: true, Back: '#000000', Ink: '#f5f5f5', Accent: '#4a9bff' },
	{ Id: 'midnight', Label: 'Theme_midnight', Dark: true, Back: '#0a1024', Ink: '#eaf0ff', Accent: '#7aa2ff' },
	{ Id: 'forest', Label: 'Theme_forest', Dark: true, Back: '#0c1510', Ink: '#e9f4ec', Accent: '#5fd08a' },
	{ Id: 'plum', Label: 'Theme_plum', Dark: true, Back: '#150e1c', Ink: '#f3ecf9', Accent: '#c79bff' },
	{ Id: 'coffee', Label: 'Theme_coffee', Dark: true, Back: '#17110d', Ink: '#f7eee6', Accent: '#e8a868' },
	{ Id: 'contrast', Label: 'Theme_contrast', Dark: true, Back: '#000000', Ink: '#ffffff', Accent: '#ffd60a' },
];
