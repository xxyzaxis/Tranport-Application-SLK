import { h, icon, patch } from '../core/dom.js';
import { t, lang, LANGUAGES } from '../core/i18n.js';
import { store } from '../core/store.js';
import { requestPosition } from '../core/location.js';
import { dropdown, themeSwitch } from '../ui/components.js';

export function providerList(catalog, cityId, selected, onChange) {
	const c = catalog.Cities.find((x) => x.Id === cityId);
	const groups = [['city', 'CityTransport'], ['rail', 'Rail'], ['regional', 'RegionalBuses']];
	return groups.map(([cat, label]) => {
		const list = catalog.Providers.filter((p) => p.Category === cat).sort((a, b) => {
			const sa = c?.Suggested.includes(a.Id) ? 0 : 1, sb = c?.Suggested.includes(b.Id) ? 0 : 1;
			return sa - sb || a.Name.localeCompare(b.Name, 'sk');
		});
		if (!list.length) return null;
		return h('section', { class: 'sec' }, h('h2', null, t(label)), list.map((p) => {
			const has = p.Capabilities.Schedule;
			const input = h('input', { type: 'checkbox', class: 'tg', checked: selected.has(p.Id) && has ? true : null, disabled: has ? null : true, 'aria-label': p.Name, onchange: (e) => {
				if (e.target.checked) selected.add(p.Id);
				else selected.delete(p.Id);
				onChange?.();
			} });
			const caps = [p.Capabilities.VehiclePositions || p.Capabilities.RealtimeDepartures ? t('Live') : null, p.Official?.RealtimeNote && p.Capabilities.RealtimeDepartures ? t('Unofficial') : null].filter(Boolean).join(' · ');
			return h('label', { class: `sw-row ${has ? '' : 'dis'}` }, h('div', { class: 'main' }, h('span', { class: 't1' }, p.Short === p.Name ? p.Name : `${p.Short} · ${p.Name}`), h('span', { class: 't2' }, has ? caps : t('NoData'))), input);
		}));
	});
}

export function runOnboarding(catalog) {
	const overlay = document.getElementById('overlay');
	overlay.hidden = false;
	const s = store.Get('settings');
	let step = 0;
	let cityId = s.City;
	let selected = new Set(s.Providers);

	return new Promise((resolve) => {
		const finish = () => {
			store.Update('settings', (x) => {
				x.City = cityId;
				x.Providers = [...selected];
				x.Onboarded = true;
				x.Scope = 2;
			});
			overlay.hidden = true;
			patch(overlay);
			resolve();
		};

		const render = () => {
			const steps = h('div', { class: 'steps' }, [0, 1, 2].map((i) => h('i', { class: i <= step ? 'on' : '' })));
			let content;
			if (step === 0) {
				content = [h('h1', null, t('Welcome')), h('p', null, t('WelcomeSub')), h('div', { class: 'grid' }, catalog.Cities.map((c) => h('button', { class: 'opt', 'aria-pressed': c.Id === cityId ? 'true' : 'false', onclick: () => {
					cityId = c.Id;
					selected = new Set(c.Suggested.filter((id) => catalog.Providers.find((p) => p.Id === id)?.Capabilities.Schedule));
					step = 1;
					render();
				} }, c.Name))), h('div', { style: { flex: 1 } }), h('div', { class: 'ob-prefs' },
					dropdown({ label: t('Language'), value: lang(), options: LANGUAGES.map(([code, name]) => [code, name]), onChange: (v) => {
						store.Update('settings', (x) => { x.Lang = v; });
						document.documentElement.lang = v;
						render();
					} }),
					themeSwitch(store.Get('settings').Theme, (v) => store.Update('settings', (x) => { x.Theme = v; })),
				)];
			} else if (step === 1) {
				content = [h('h1', null, t('ChooseProviders')), h('p', null, t('ChooseProvidersSub')), h('div', null, providerList(catalog, cityId, selected)), h('div', { style: { flex: 1 } }), h('button', { class: 'btn w', onclick: () => { step = 2; render(); } }, t('Continue'))];
			} else {
				content = [h('h1', null, t('EnableLocation')), h('p', null, t('EnableLocationSub')), h('div', { style: { display: 'grid', placeItems: 'center', padding: '40px 0', color: 'var(--acc)' } }, icon('locate', '').cloneNode(true)), h('div', { style: { flex: 1 } }),
					h('button', { class: 'btn w', onclick: async () => {
						store.Update('settings', (x) => { x.LocationAsked = true; });
						try { await requestPosition(); } catch {}
						finish();
					} }, t('LocationAllow')),
					h('button', { class: 'btn alt w', onclick: finish }, t('NotNow'))];
			}
			const hint = h('button', { class: 'scrollhint', type: 'button', 'aria-label': t('ScrollDown'), title: t('ScrollDown'), onclick: () => overlay.scrollBy({ top: overlay.clientHeight * 0.8, behavior: 'smooth' }) }, icon('down'), h('span', null, t('ScrollDown')));
			patch(overlay, h('div', { class: 'in fade' }, steps, step ? h('button', { class: 'ib', 'aria-label': t('Back'), onclick: () => { step--; render(); } }, icon('back')) : null, content), hint);
			overlay.scrollTop = 0;
			const svg = overlay.querySelector('.in > div svg.i');
			if (svg && step === 2) Object.assign(svg.style, { width: '64px', height: '64px', strokeWidth: '1.2' });
			const sync = () => hint.classList.toggle('show', overlay.scrollHeight - overlay.clientHeight - overlay.scrollTop > 24);
			overlay.onscroll = sync;
			requestAnimationFrame(sync);
			setTimeout(sync, 400);
		};
		addEventListener('resize', () => !overlay.hidden && overlay.onscroll?.());
		render();
	});
}
