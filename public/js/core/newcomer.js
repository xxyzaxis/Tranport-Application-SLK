import { cfg, ITEMS } from './remote.js';
import { store } from './store.js';

// What the admin panel chose for people who open the app for the first time. Nobody's own choice is ever changed.
const PATHS = {
	DefTheme: 'Theme', DefAccent: 'Accent', DefDensity: 'Density', DefText: 'TextSize',
	DefTab: 'StartTab', DefTime: 'TimeFormat', DefClock: 'Clock', DefRefresh: 'Refresh', DefSort: 'Dep.Sort',
	DefMapStyle: 'Map.Style', DefColors: 'Map.Colors', DefLabels: 'Map.Labels', DefBuildings: 'Map.Buildings', DefRoutes: 'Map.Routes',
	DefPlatforms: 'Map.Platforms', DefFavStars: 'Map.FavStars', DefFollow: 'Map.Follow', DefRotate: 'Map.Rotate', DefLate: 'Map.LateMin',
	DefShowVia: 'Dep.ShowVia', DefShowPlatform: 'Dep.ShowPlatform', DefShowCancelled: 'Dep.ShowCancelled', DefHighlight: 'Dep.HighlightFav',
	DefVibrate: 'Vibrate', DefMirror: 'Mirror',
};

export function seedNewcomer() {
	const chosen = Object.entries(PATHS).filter(([key]) => cfg(key) !== ITEMS.get(key).def);
	if (!chosen.length) return;
	store.Update('settings', (x) => {
		for (const [key, path] of chosen) {
			const [a, b] = path.split('.');
			const v = key === 'DefLate' ? Number(cfg(key)) : cfg(key);
			if (b) x[a] = { ...x[a], [b]: v };
			else x[a] = v;
		}
	});
}
