import { api } from './api.js';
import { store } from './store.js';

let catalog = null;

export async function loadCatalog(force = false) {
	if (catalog && !force) return catalog;
	try {
		catalog = await api('/api/catalog');
		try { localStorage.setItem('sp.catalog', JSON.stringify(catalog)); } catch {}
	} catch (e) {
		const raw = localStorage.getItem('sp.catalog');
		if (!raw) throw e;
		catalog = JSON.parse(raw);
	}
	return catalog;
}

export function getCatalog() {
	return catalog;
}

export function provider(id) {
	return catalog?.Providers.find((p) => p.Id === id) ?? null;
}

export function city() {
	const id = store.Get('settings').City;
	return catalog?.Cities.find((c) => c.Id === id) ?? null;
}

export function enabled(category) {
	const ids = store.Get('settings').Providers;
	return (catalog?.Providers ?? []).filter((p) => ids.includes(p.Id) && (!category || p.Category === category));
}

export function usable(category) {
	return enabled(category).filter((p) => p.Capabilities.Schedule);
}

export function usableIds(category) {
	return usable(category).map((p) => p.Id);
}
