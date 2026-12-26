import { favKey } from '../core/favorites.js';
import { FIXED_TABS, homeParts, ordered, switchPart, tabOn } from '../core/layout.js';
import { sorter } from '../ui/sorter.js';
import { confirmDialog } from '../ui/dialog.js';
import { reapply } from '../ui/sheet.js';
import { signOut } from '../core/account.js';
import { cfg } from '../core/remote.js';
import { openExternal } from './update.js';
import { policyUrl } from './account.js';
import { h, icon, patch, patchSmooth, toast, motionOk } from '../core/dom.js';
import { t, lang } from '../core/i18n.js';
import { store } from '../core/store.js';
import { getCatalog, loadCatalog, enabled } from '../core/catalog.js';
import { requestPosition, permissionState } from '../core/location.js';
import { flyTo, setMe, whenMap } from '../ui/map.js';
import { dateLabel, ago } from '../core/format.js';
import { section, topBar, badge, dropdown, themeSwitch, searchField, highlight, note, skeleton } from '../ui/components.js';
import { providerList } from './onboarding.js';
import { sync, notificationsSupported } from './notify.js';
import { api, post, inBrowser } from '../core/api.js';
import { APP_VERSION } from '../core/version.js';
import { checkForUpdate, isNative } from './update.js';
import { widgetsSupported, listWidgets, widgetName, typeOf } from '../core/widgets.js';
import { DEFAULTS, pref, setPref, PRESETS, applyPreset, matchPreset } from '../core/prefs.js';
import { clockOffsetSec } from '../core/clock.js';
import { normalize } from '../core/text.js';
import { CATEGORIES, ITEMS, itemValue, setItem, quickEligible } from './settings-items.js';

const MAX_QUICK = 7;
const pushAvailable = () => !inBrowser && notificationsSupported();

function categories() {
	return CATEGORIES.filter((c) => (c.Only !== 'widgets' || widgetsSupported()) && (c.Only !== 'lab' || cfg('ShowLab')));
}

function visible(it, s, soft = false) {
	if (it.When && !it.When(s) && (!soft || !it.When.length)) return false;
	if (it.Push && it.Id !== 'Vibrate' && !pushAvailable()) return false;
	if (it.Cat === 'widgets' && !widgetsSupported()) return false;
	return true;
}

function searchText(it) {
	const keys = [it.Label, it.Desc, ...(it.Keys ?? '').split(' ').filter(Boolean)];
	const cat = CATEGORIES.find((c) => c.Id === it.Cat);
	return normalize([...keys.map((k) => t(k)), t(cat.Label)].join(' '));
}

export function mount(el, args, ctx) {
	let cat = categories().some((c) => c.Id === args[0]) ? args[0] : '';
	let focusId = args[1] ?? '';
	let flashUntil = focusId ? Date.now() + 2000 : 0;
	const wideMq = matchMedia('(min-width:900px)');
	let wide = wideMq.matches;
	let focused = false;
	let loading = false;
	let query = '';
	let editQuick = false;
	let showAdv = !!ITEMS.find((it) => it.Id === focusId)?.Adv;
	let perm = 'prompt';
	let status = [];
	let widgets = null;
	let diag = null;
	let storage = null;
	const root = document.documentElement;
	root.classList.add('wide-settings');
	reapply();

	const search = searchField({ placeholder: t('S_SearchPh'), label: t('S_SearchPh'), onInput: (v) => {
		query = v;
		drawBody();
	} });
	const head = h('div');
	const navList = h('div', { class: 'setx-navlist' });
	const nav = h('nav', { class: 'setx-nav', 'aria-label': t('Settings') });
	const meSlot = h('div', { class: 'setx-me' });
	const searchSlot = h('div', { class: 'setx-search' });
	const body = h('div', { class: 'setx-body multi' });
	const main = h('div', { class: 'setx-main' }, body);
	patch(el, head, h('div', { class: 'setx' }, nav, main));

	function go(c, id = '') {
		const path = ['settings', c, id].filter(Boolean).join('/');
		if (!wide) return ctx.go(path);
		history.replaceState(history.state, '', `#${path}`);
		const same = c === cat;
		cat = c;
		focusId = id;
		focused = false;
		flashUntil = id ? Date.now() + 2000 : 0;
		showAdv = !!ITEMS.find((it) => it.Id === id)?.Adv;
		el.scrollTop = 0;
		if (!same) patch(body);
		load();
		drawBody();
		if (!same && motionOk()) body.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
	}

	function layout() {
		wide = wideMq.matches;
		const title = cat && !wide ? t(CATEGORIES.find((c) => c.Id === cat).Label) : t('Settings');
		const back = cat && !wide ? ctx.back : ctx.Tab === 'settings' ? null : ctx.back;
		patch(head, topBar({ title, back }));
		patch(nav);
		for (const x of [meSlot, searchSlot]) x.remove();
		patch(searchSlot, search.el);
		if (wide) nav.append(meSlot, searchSlot, navList);
		else if (!cat) main.prepend(meSlot, searchSlot);
		nav.hidden = !wide;
		drawBody();
	}

	function attention(c, s) {
		if (c.Id === 'general' && !s.Providers?.length) return t('S_PickOps');
		if (c.Id === 'notifications' && s.Notify?.Enabled && typeof Notification !== 'undefined' && Notification.permission === 'denied') return t('NotifyBlocked');
		if (c.Id === 'privacy' && pref('UseLocation', s) && perm === 'denied') return t('LocationDenied');
		return '';
	}

	function openAccount(mode) {
		sessionStorage.setItem('sp.syncway', 'account');
		if (mode) sessionStorage.setItem('sp.accmode', mode);
		ctx.go('sync');
	}

	async function askSignOut() {
		if (!await confirmDialog({ title: t('S_OutAsk'), text: t('S_OutText'), ok: t('A_SignOut'), cancel: t('Cancel') })) return;
		await signOut();
	}

	function drawMe() {
		const st = store.Get('sync');
		const key = `${st?.Token ? st.Email : st?.Code ?? ''}|${st?.Role ?? ''}|${navigator.onLine}|${lang()}`;
		if (meSlot.dataset.key === key) return;
		const first = meSlot.dataset.key === undefined;
		meSlot.dataset.key = key;
		const state = h('span', { class: `me-state ${navigator.onLine ? '' : 'off'}` }, navigator.onLine ? t('SyncOn') : t('Offline'), st?.Role ? ` · ${t('A_Admin')}` : '');
		patch(meSlot, st?.Token
			? h('section', { class: 'me-card in', 'aria-label': t('S_AccTitle') }, h('span', { class: 'me-pic' }, st.Email[0].toUpperCase()), h('div', { class: 'me-text' }, h('b', null, st.Email), state),
				h('div', { class: 'me-do' }, h('button', { class: 'btn alt sm', type: 'button', onclick: () => openAccount() }, t('S_Manage')), h('button', { class: 'btn alt sm', type: 'button', onclick: askSignOut }, t('A_SignOut'))))
			: h('section', { class: 'me-card', 'aria-label': t('S_AccTitle') }, h('span', { class: 'me-pic' }, icon(st?.Code ? 'sync' : 'user')), h('div', { class: 'me-text' }, h('b', null, t(st?.Code ? 'S_CodeSync' : 'S_AccTitle')), st?.Code ? state : h('span', null, t('S_AccWhy'))),
				h('div', { class: 'me-do' }, st?.Code ? h('button', { class: 'btn sm', type: 'button', onclick: () => ctx.go('sync') }, t('S_Manage')) : [h('button', { class: 'btn sm', type: 'button', onclick: () => openAccount('in') }, t('A_SignIn')), h('button', { class: 'btn alt sm', type: 'button', onclick: () => openAccount('up') }, t('A_SignUp'))])));
		if (!first && motionOk()) meSlot.firstChild.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220 });
	}

	function drawNav(s) {
		if (!wide) return;
		const list = [{ Id: '', Icon: 'grid', Label: 'S_Overview' }, ...categories()];
		if (navList.children.length !== list.length) patch(navList, list.map((c) => h('button', { class: 'setx-navitem', onclick: () => {
			query = '';
			search.input.value = '';
			go(c.Id);
		} }, icon(c.Icon, 's'), h('span', null, t(c.Label)), h('i', { class: 'warn-dot' }))));
		list.forEach((c, i) => {
			const b = navList.children[i];
			const why = c.Id ? attention(c, s) : '';
			if (c.Id === cat && !query) b.setAttribute('aria-current', 'page');
			else b.removeAttribute('aria-current');
			b.classList.toggle('warn', !!why);
			b.title = why;
		});
	}

	function onChanged(it) {
		if (it.Push || it.Path?.startsWith('Notify.')) sync(false).catch(() => {});
	}

	function control(it, s) {
		const v = itemValue(it, s);
		const disabled = (it.Disabled?.() ?? false) || (it.Needs && !it.Needs());
		const set = (x) => {
			setItem(it, x);
			onChanged(it);
		};
		const options = it.Options?.() ?? [];
		switch (it.Kind) {
			case 'toggle':
				return h('input', { type: 'checkbox', class: 'tg', checked: v ? true : null, disabled: disabled ? true : null, 'aria-label': t(it.Label), onchange: (e) => set(e.target.checked) });
			case 'select':
				return dropdown({ label: t(it.Label), value: String(v ?? ''), options: options.map(([a, b]) => [String(a), b]), onChange: (x) => set(it.Num ? Number(x) : x) });
			case 'seg':
				return h('div', { class: 'seg sm', role: 'radiogroup', 'aria-label': t(it.Label) }, options.map(([a, b]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(a) === String(v) ? 'true' : 'false', onclick: () => set(a) }, b)));
			case 'theme':
				return themeSwitch(v ?? 'system', (x) => set(x));
			case 'accent':
				return h('div', { class: 'accents', role: 'radiogroup', 'aria-label': t('Accent') }, ['blue', 'sky', 'teal', 'green', 'lime', 'amber', 'orange', 'brown', 'red', 'pink', 'purple', 'indigo', 'graphite'].map((a) => h('button', { type: 'button', role: 'radio', class: `acc-dot a-${a}`, 'aria-checked': (v ?? 'blue') === a ? 'true' : 'false', 'aria-label': t(`Accent_${a}`), title: t(`Accent_${a}`), onclick: () => set(a) })));
			case 'range': {
				const out = h('span', { class: 't2 rv' }, it.Unit ? it.Unit(v) : String(v));
				const input = h('input', { type: 'range', min: String(it.Min), max: String(it.Max), step: String(it.Step), value: String(v), 'aria-label': t(it.Label), oninput: (e) => { out.textContent = it.Unit ? it.Unit(+e.target.value) : e.target.value; }, onchange: (e) => set(Number(e.target.value)) });
				return h('div', { class: 'rangebox' }, input, out);
			}
			case 'time':
				return h('input', { type: 'time', class: 'textin timein', value: v ?? '', 'aria-label': t(it.Label), onchange: (e) => e.target.value && set(e.target.value) });
			case 'multi': {
				const all = options.map((o) => o[0]);
				const on = new Set(v?.length ? v : all);
				return h('div', { class: 'chips wrap' }, options.map(([a, b]) => h('button', { type: 'button', class: `chip ${on.has(a) ? 'on' : ''}`, 'aria-pressed': on.has(a) ? 'true' : 'false', onclick: () => {
					if (on.has(a)) {
						if (on.size === 1) return;
						on.delete(a);
					} else on.add(a);
					set(on.size === all.length ? [] : all.filter((x) => on.has(x)));
				} }, b)));
			}
			default:
				return null;
		}
	}

	function row(it, s, q = '') {
		const label = q ? highlight(t(it.Label), q) : t(it.Label);
		const missing = it.Needs && !it.Needs();
		const desc = missing ? t('S_NotHere') : it.Desc ? (q ? highlight(t(it.Desc), q) : t(it.Desc)) : null;
		const disabled = missing || (it.Disabled?.() ?? false);
		if (it.Kind === 'note') return h('div', { class: 'note', 'data-sid': it.Id }, icon('info'), h('div', null, it.Desc ? h('b', null, label) : label, desc ? h('div', null, desc) : null));
		if (it.Kind === 'link') return h('a', { class: 'row', href: it.Href, 'data-sid': it.Id, style: { textDecoration: 'none', color: 'inherit' } }, icon(it.Icon ?? 'chev'), h('div', { class: 'main' }, h('span', { class: 't1' }, label), desc ? h('span', { class: 't2' }, desc) : null), icon('chev', 's'));
		if (it.Kind === 'custom') return h('div', { class: 'cust', 'data-sid': it.Id }, custom(it, s));
		const col = ['seg', 'theme', 'accent', 'multi', 'range'].includes(it.Kind);
		const flash = it.Id === focusId && Date.now() < flashUntil ? 'flash' : '';
		const main = h('div', { class: 'main' }, h('span', { class: 't1' }, label), desc ? h('span', { class: 't2' }, desc) : null);
		const tag = it.Kind === 'toggle' ? 'label' : 'div';
		return h(tag, { class: `sw-row ${col ? 'col' : ''} ${disabled ? 'dis' : ''} ${flash}`.trim(), 'data-sid': it.Id }, main, control(it, s));
	}

	function custom(it, s) {
		const catalog = getCatalog();
		switch (it.Render) {
			case 'city':
				return h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('City')), h('span', { class: 't2' }, t('S_CityDesc'))), dropdown({ label: t('City'), value: s.City, options: catalog.Cities.map((c) => [c.Id, c.Name]), onChange: (v) => {
					const c = catalog.Cities.find((x) => x.Id === v);
					store.Update('settings', (x) => {
						x.City = v;
						x.Providers = c.Suggested.filter((id) => catalog.Providers.find((p) => p.Id === id)?.Capabilities.Schedule);
					});
				} }));
			case 'providers': {
				const selected = new Set(s.Providers);
				return h('div', null, h('div', { class: 'sub-h' }, t('Operators'), h('span', { class: 't2' }, t('S_ProvidersDesc'))), providerList(catalog, s.City, selected, () => store.Update('settings', (x) => { x.Providers = [...selected]; })));
			}
			case 'legend':
				return h('div', null,
					h('div', { class: 'sub-h' }, t('S_DataStates')),
					h('div', { class: 'sw-row' }, h('span', { class: 'pill live' }, h('span', { class: 'livedot' }), t('Live')), h('div', { class: 'main' }, h('span', { class: 't2' }, t('LegendLive')))),
					h('div', { class: 'sw-row' }, h('span', { class: 'pill est' }, t('Estimated')), h('div', { class: 'main' }, h('span', { class: 't2' }, t('LegendEst')))),
					h('div', { class: 'sw-row' }, h('span', { class: 'pill sched' }, t('Scheduled')), h('div', { class: 'main' }, h('span', { class: 't2' }, t('LegendSched')))),
				);
			case 'notify':
				if (!pushAvailable()) return note(t('Notifications'), inBrowser && notificationsSupported() ? t('S_NotifyServerOnly') : t('NotifyUnsupported'));
				return h('label', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('Notifications')), h('span', { class: 't2' }, t('D_Notify'))), h('input', { type: 'checkbox', class: 'tg', checked: s.Notify.Enabled ? true : null, 'aria-label': t('Notifications'), onchange: async (e) => {
					const v = e.target.checked;
					setPref('Notify.Enabled', v);
					const ok = await sync(v).catch(() => false);
					if (v && !ok) {
						setPref('Notify.Enabled', false);
						toast(t('NotifyBlocked'));
					}
				} }));
			case 'widgets':
				if (!widgets) return skeleton(3);
				return h('div', null, h('div', { class: 'sub-h' }, t('S_WidgetList')), widgets.length ? widgets.map((w) => h('button', { class: 'row', onclick: () => ctx.go(`widget/${w.Id}`) }, icon({ next: 'timer', departures: 'list', route: 'route', nearby: 'locate', favorites: 'star', alerts: 'alert' }[typeOf(w)] ?? 'list'), h('div', { class: 'main' }, h('span', { class: 't1' }, widgetName(typeOf(w))), h('span', { class: 't2' }, w.Config?.Title || (w.Config?.From && w.Config?.To ? `${w.Config.From.Name} → ${w.Config.To.Name}` : '') || w.Config?.Stop?.Name || (['favorites', 'nearby', 'alerts'].includes(typeOf(w)) ? '' : t('WidgetPickStop')))), icon('chev', 's'))) : h('div', { class: 'note' }, icon('info'), h('div', null, t('WidgetNone'))), h('div', { class: 'sub-h' }, t('S_WDefaults'), h('span', { class: 't2' }, t('S_WDefaultsDesc'))));
			case 'homeOrder':
				return h('div', null, h('div', { class: 'sub-h' }, t('L_Home'), h('span', { class: 't2' }, t('L_HomeDesc'))), order(homeParts(), 'Layout.Home', 'Layout.HomeOff'));
			case 'tabOrder': {
				const list = [['city', 'city', 'City'], ['trains', 'train', 'Trains', 'TabTrains'], ['sad', 'coach', 'SAD', 'TabSad'], ['planner', 'route', 'Planner', 'TabPlanner'], ['settings', 'gear', 'Settings']];
				const tabs = list.filter((x) => !x[3] || cfg(x[3])).map(([Id, Icon, Label]) => ({ Id, Icon, Label, On: tabOn(Id), Fixed: FIXED_TABS.includes(Id) }));
				return h('div', null, h('div', { class: 'sub-h' }, t('L_Tabs'), h('span', { class: 't2' }, t('L_TabsDesc'))), order(ordered(tabs, pref('Layout.Tabs', s)), 'Layout.Tabs', 'Layout.TabsOff'));
			}
			case 'layoutReset':
				return h('button', { class: 'row', type: 'button', onclick: () => setPref('Layout', structuredClone(DEFAULTS.Layout)) }, icon('sync'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('L_Reset'))));
			case 'favorites':
				return favorites();
			case 'clearRecent':
				return h('button', { class: 'row', onclick: async () => {
					if (!await confirmDialog({ title: t('S_ClearAsk'), text: t('S_ClearText'), ok: t('S_ClearOk'), cancel: t('Cancel'), danger: true })) return;
					store.Set('recent', { Places: [], Plans: [] });
					toast(t('S_Cleared'));
				} }, icon('history'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('S_ClearRecent')), h('span', { class: 't2' }, t('D_ClearRecent'))));
			case 'location':
				return perm === 'granted'
					? h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('Location'))), icon('locate', 's'))
					: perm === 'denied'
						? h('div', { class: 'sw-row dis' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('LocationDenied'))))
						: h('button', { class: 'row', onclick: async () => { try { const p = await requestPosition(); setMe(p); whenMap().then(() => flyTo(p.Lat, p.Lon, 15)); } catch {} perm = await permissionState(); drawBody(); } }, icon('locate'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('LocationAllow'))));
			case 'sync':
				return h('a', { class: 'row', href: '#sync', style: { textDecoration: 'none', color: 'inherit' } }, icon('sync'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('Sync')), h('span', { class: 't2' }, store.Get('sync')?.Token ? `${t('SyncOn')} · ${store.Get('sync').Email}` : store.Get('sync')?.Code ? `${t('SyncOn')} · ${store.Get('sync').Code.slice(0, 4)}-…` : t('A_Choose'))), icon('chev', 's'));
			case 'policy':
				return h('button', { class: 'row', onclick: () => openExternal(policyUrl()) }, icon('shield'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('A_Policy'))), icon('chev', 's'));
			case 'storage':
				return h('div', null,
					h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('S_Storage')), h('span', { class: 't2' }, storage == null ? '…' : t('S_StorageUsed', { size: storage }))),
						h('button', { class: 'btn alt sm', type: 'button', onclick: async () => {
							try {
								for (const k of await caches.keys()) if (k.startsWith('api')) await caches.delete(k);
							} catch {}
							await measureStorage();
							toast(t('S_Cleared'));
						} }, t('S_ClearCache'))),
					h('div', { class: 't2 pad' }, t('S_ClearCacheDesc')),
				);
			case 'delete':
				return h('button', { class: 'row', onclick: deleteAll }, icon('trash'), h('div', { class: 'main' }, h('span', { class: 't1', style: { color: 'var(--bad)' } }, t('DeleteData')), h('span', { class: 't2' }, t('DeleteDataSub'))));
			case 'diagnostics':
				return h('div', null,
					h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('S_Diagnostics'))), h('button', { class: 'btn alt sm', type: 'button', disabled: diag === 'running' ? true : null, onclick: runDiagnostics }, t('S_RunCheck'))),
					Array.isArray(diag) ? diag.map((d) => h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t(d.Label))), h('span', { class: `pill ${d.Ok ? 'live' : 'bad'}` }, d.Ok ? t('S_DiagOk', { ms: d.Ms }) : t('S_DiagFail')))) : null,
				);
			case 'sources':
				return h('div', null, h('div', { class: 'sub-h' }, t('S_SourcesStatus')), !status.length && loading ? skeleton(4) : enabled().map((p) => {
					const st = status.find((x) => x.Id === p.Id);
					const rt = Object.entries(st?.Realtime ?? {}).filter(([, v]) => v);
					return h('div', { class: 'sw-row' }, h('div', { class: 'main' },
						h('span', { class: 't1' }, p.Short),
						h('span', { class: 't2' }, [
							st?.ValidTo ? t('ValidUntil', { date: dateLabel(st.ValidTo) }) : st?.State === 'unconfigured' ? t('NoData') : null,
							st?.Stale ? t('Offline') : null,
							rt.length ? `${t('Live')}${p.Official?.RealtimeNote ? ` (${t('Unofficial')})` : ''}${rt[0][1].FetchedAt ? ' · ' + ago(rt[0][1].FetchedAt) : ''}` : null,
							p.License || null,
						].filter(Boolean).join(' · ')),
						p.Attribution ? h('span', { class: 't2' }, p.Attribution) : null,
					));
				}));
			case 'dev': {
				const kv = (k, v) => h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't2' }, k)), h('span', { class: 'mono' }, v));
				return h('div', null,
					h('div', { class: 'sub-h' }, t('S_DevInfo')),
					h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, `Spoje ${APP_VERSION}`)), isNative() ? h('button', { class: 'btn alt sm', type: 'button', onclick: () => checkForUpdate({ manual: true }) }, t('CheckUpdates')) : null),
					kv(t('S_Engine'), inBrowser ? t('S_EngineBrowser') : t('S_EngineServer')),
					kv(t('S_ClockOffset'), `${clockOffsetSec() > 0 ? '+' : ''}${clockOffsetSec()} s`),
					kv(t('Language'), lang()),
					kv(t('Operators'), String(enabled().length)),
					kv(t('S_Device'), navigator.userAgent.replace(/\s*\(.*?\)\s*/, ' ').slice(0, 80)),
				);
			}
			default:
				return null;
		}
	}

	const order = (list, path, off) => sorter(list.map((x) => ({
		Key: x.Id, Name: t(x.Label), Body: [icon(x.Icon, 's'), h('div', { class: 'main' }, h('span', { class: 't1' }, t(x.Label)))],
		End: x.Fixed ? null : h('input', { type: 'checkbox', class: 'tg', checked: x.On ? true : null, 'aria-label': t(x.Label), onchange: (e) => switchPart(off, x.Id, e.target.checked) }),
	})), (keys) => setPref(path, keys));

	function favorites() {
		const fav = store.Get('favorites');
		const del = (fn) => (e) => {
			e.preventDefault();
			store.Update('favorites', fn);
			toast(t('Removed'));
		};
		const bin = (fn) => h('button', { class: 'ib', 'aria-label': t('Remove'), title: t('Remove'), onclick: del(fn) }, icon('trash'));
		// Dragging means "my order", so it also switches the sorting of the city screen to it.
		const group = (title, name, key, body, text) => {
			const list = fav[name] ?? [];
			return h('div', null, h('div', { class: 'sub-h' }, title), list.length ? sorter(list.map((x) => ({ Key: key(x), Name: text(x), Body: body(x), End: bin((y) => { y[name] = y[name].filter((z) => key(z) !== key(x)); }) })), (keys) => {
				store.Update('favorites', (y) => { y[name] = ordered(y[name], keys, key); });
				if (name === 'Stops') setPref('Layout.FavSort', 'own');
			}) : h('div', { class: 't2 pad' }, t('S_NoneYet')));
		};
		return h('div', null,
			group(t('S_FavStops'), 'Stops', favKey, (f) => [icon('star', 's'), h('div', { class: 'main' }, h('span', { class: 't1' }, f.Name), f.Dir ? h('span', { class: 't2' }, f.Dir) : null)], (f) => f.Name),
			group(t('S_FavLines'), 'Lines', (l) => `${l.Provider}|${l.Id}`, (l) => [badge(l), h('div', { class: 'main' }, h('span', { class: 't1' }, (l.Destinations ?? []).join(' ↔ ')))], (l) => l.Name),
			group(t('S_FavTrips'), 'Trips', (x) => `${x.Provider}|${x.TripId}`, (x) => [badge(x.Line), h('div', { class: 'main' }, h('span', { class: 't1' }, `${x.From} → ${x.Headsign}`), h('span', { class: 't2' }, x.Number ? `${t('TrainNo')} ${x.Number}` : x.Time))], (x) => x.Headsign),
			group(t('S_FavJourneys'), 'Journeys', (j) => `${j.From.Spec}|${j.To.Spec}`, (j) => [icon('route', 's'), h('div', { class: 'main' }, h('span', { class: 't1' }, `${j.From.Label} → ${j.To.Label}`))], (j) => `${j.From.Label} → ${j.To.Label}`),
		);
	}

	async function deleteAll() {
		if (!await confirmDialog({ title: t('DeleteData'), text: t('DeleteConfirm'), ok: t('S_ClearOk'), cancel: t('Cancel'), danger: true })) return;
		try {
			const reg = await navigator.serviceWorker?.getRegistration();
			const sub = await reg?.pushManager?.getSubscription();
			if (sub) {
				await post('/api/push/unsubscribe', { Endpoint: sub.endpoint }).catch(() => {});
				await sub.unsubscribe();
			}
		} catch {}
		for (const k of Object.keys(localStorage)) if (k.startsWith('sp.')) localStorage.removeItem(k);
		sessionStorage.clear();
		try {
			for (const k of await caches.keys()) await caches.delete(k);
		} catch {}
		location.replace('/');
	}

	async function measureStorage() {
		try {
			const e = await navigator.storage?.estimate?.();
			storage = e?.usage != null ? (e.usage > 1e6 ? `${(e.usage / 1e6).toFixed(1)} MB` : `${Math.round(e.usage / 1e3)} kB`) : '—';
		} catch {
			storage = '—';
		}
		drawBody();
	}

	async function runDiagnostics() {
		diag = 'running';
		drawBody();
		const probe = async (Label, fn) => {
			const t0 = performance.now();
			try {
				const ok = await fn();
				return { Label, Ok: ok !== false, Ms: Math.round(performance.now() - t0) };
			} catch {
				return { Label, Ok: false, Ms: 0 };
			}
		};
		const base = inBrowser && location.protocol.startsWith('http') && !window.__TAURI_INTERNALS__ ? '' : 'https://slovaktransit.xyz';
		const get = (url) => fetch(url, { cache: 'no-store', signal: AbortSignal.timeout?.(8000) });
		const liveOk = async () => {
			const list = await api('/api/status', { quiet: true, params: { providers: ['dpmz'] } });
			const rt = Object.values(list?.[0]?.Realtime ?? {}).filter(Boolean);
			return rt.length > 0 && rt.some((r) => r.Ok);
		};
		diag = await Promise.all([
			probe('S_DiagTime', async () => (inBrowser ? (await get(`${base}/up/time`)).ok : !!(await api('/api/health', { quiet: true })).Time)),
			probe('S_DiagEngine', async () => !!(await api('/api/health', { quiet: true }))),
			probe('S_DiagLive', async () => (inBrowser ? (await get(`${base}/up/mybus/Home/GetRouteList?ttId=0`)).ok : await liveOk())),
			probe('S_DiagSync', async () => [200, 404].includes((await get(`${base}/sync/spoje-check-code-10`)).status)),
			probe('S_DiagData', async () => (await fetch('https://raw.githubusercontent.com/xxyzaxis/Tranport-Application-SLK/data/dpmz.zip', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout?.(8000) })).ok),
		]);
		drawBody();
	}

	function overview(s) {
		const quick = pref('Quick', s).map((id) => ITEMS.find((it) => it.Id === id)).filter((it) => it && visible(it, s));
		const preset = s.Preset ?? matchPreset(s);
		return [
			wide ? null : h('div', { class: 'hub-list' }, categories().map((c) => h('button', { class: 'row', onclick: () => go(c.Id) }, h('span', { class: 'cat-ic' }, icon(c.Icon)), h('div', { class: 'main' }, h('span', { class: 't1' }, t(c.Label)), attention(c, s) ? h('span', { class: 't2 warn' }, attention(c, s)) : h('span', { class: 't2' }, t(c.Sub))), attention(c, s) ? icon('alert', 's att') : null, icon('chev', 's')))),
			section(t('S_Quick'), editQuick
				? h('div', null, h('div', { class: 't2 pad' }, t('S_QuickHint')), h('div', { class: 'chips wrap' }, ITEMS.filter((it) => quickEligible(it) && visible(it, s)).map((it) => {
					const on = pref('Quick', s).includes(it.Id);
					return h('button', { type: 'button', class: `chip ${on ? 'on' : ''}`, 'aria-pressed': on ? 'true' : 'false', onclick: () => {
						const list = pref('Quick');
						if (on) setPref('Quick', list.filter((x) => x !== it.Id));
						else if (list.length < MAX_QUICK) setPref('Quick', [...list, it.Id]);
						else toast(t('S_QuickHint'));
					} }, t(it.Label));
				})))
				: h('div', null, quick.map((it) => row(it, s))),
			{ Label: editQuick ? t('S_QuickDone') : t('S_QuickEdit'), onClick: () => { editQuick = !editQuick; drawBody(); } }),
			section(t('S_Presets'), h('div', null,
				h('div', { class: 'chips wrap presets' }, Object.keys(PRESETS).map((name) => h('button', { type: 'button', class: `chip ${preset === name ? 'on' : ''}`, 'aria-pressed': preset === name ? 'true' : 'false', onclick: () => {
					applyPreset(name);
					toast(t('S_PresetApplied', { name: t(`S_Preset_${name}`) }));
				} }, t(`S_Preset_${name}`))), preset === 'custom' ? h('span', { class: 'chip ghost' }, t('S_Preset_custom')) : null),
				h('div', { class: 't2 pad' }, t('S_PresetsSub')),
			)),
			h('div', { class: 'setx-foot t2' }, `Spoje ${APP_VERSION}`),
		];
	}

	function category(s) {
		const items = ITEMS.filter((it) => it.Cat === cat && visible(it, s, true));
		const basic = items.filter((it) => !it.Adv);
		const adv = items.filter((it) => it.Adv);
		const groups = [];
		for (const it of basic) {
			const last = groups.at(-1);
			if (last && last.Key === (it.Group ?? '')) last.Items.push(it);
			else groups.push({ Key: it.Group ?? '', Items: [it] });
		}
		const fold = (id, on, ...kids) => h('div', { class: `fold ${on ? 'open' : ''}`.trim(), 'data-sid': id, inert: on ? null : true }, h('div', null, ...kids));
		const one = (it) => (it.When?.length ? fold(`fold-${it.Id}`, it.When(s), row(it, s)) : row(it, s));
		const some = (list) => list.some((it) => !it.When?.length || it.When(s));
		const c = CATEGORIES.find((x) => x.Id === cat);
		const part = (g) => [g.Key && cat !== 'widgets' ? h('h3', { class: 'set-h' }, t(g.Key)) : null, h('div', { class: 'set-list' }, g.Items.map(one))];
		return [
			wide ? h('h2', { class: 'setx-title' }, t(c.Label)) : null,
			groups.map((g) => (g.Items.every((it) => it.When?.length) ? fold(`group-${g.Key}`, some(g.Items), ...part(g)) : h('section', { class: 'set-group' }, ...part(g)))),
			adv.length ? h('section', { class: 'set-group' },
				h('button', { class: 'advtoggle', type: 'button', 'data-sid': 'advtoggle', 'aria-expanded': showAdv ? 'true' : 'false', onclick: () => { showAdv = !showAdv; drawBody(); } }, icon('down', 's'), showAdv ? t('S_HideAdvanced') : t('S_ShowAdvanced')),
				fold('adv', showAdv, h('div', { class: 'set-list' }, adv.map(one))),
			) : null,
		];
	}

	function results(s) {
		const q = normalize(query.trim());
		const hits = ITEMS.filter((it) => visible(it, s) && it.Kind !== 'note' && searchText(it).includes(q));
		if (!hits.length) return h('div', { class: 'empty' }, t('S_NoMatch'));
		return hits.map((it) => {
			const c = CATEGORIES.find((x) => x.Id === it.Cat);
			return h('button', { class: 'row', onclick: () => {
				query = '';
				search.input.value = '';
				go(it.Cat, it.Id);
			} }, h('span', { class: 'cat-ic' }, icon(c.Icon)), h('div', { class: 'main' }, h('span', { class: 't1' }, highlight(t(it.Label), query.trim())), h('span', { class: 't2' }, [t(c.Label), it.Desc ? t(it.Desc) : ''].filter(Boolean).join(' · '))), icon('chev', 's'));
		});
	}

	function drawBody() {
		const s = store.Get('settings');
		const scroll = el.scrollTop;
		patchSmooth(body, query.trim() ? results(s) : cat ? category(s) : overview(s));
		drawNav(s);
		drawMe();
		if (focusId && !focused) {
			focused = true;
			const target = body.querySelector(`[data-sid="${CSS.escape(focusId)}"]`);
			if (target) requestAnimationFrame(() => target.scrollIntoView({ block: 'center' }));
		} else {
			el.scrollTop = scroll;
		}
	}

	let pending = 0;
	const redraw = () => {
		cancelAnimationFrame(pending);
		pending = requestAnimationFrame(() => {
			if (document.activeElement?.type === 'range') return;
			drawBody();
		});
	};
	const offSettings = store.On('settings', redraw);
	const offFav = store.On('favorites', redraw);
	const offSync = store.On('sync', redraw);
	const net = () => drawMe();
	addEventListener('online', net);
	addEventListener('offline', net);
	wideMq.addEventListener('change', layout);

	function load() {
		if (cat === 'advanced') {
			loading = true;
			api('/api/status', { params: { providers: store.Get('settings').Providers } }).then((r) => { status = r; }, () => {}).finally(() => { loading = false; redraw(); });
		}
		if (cat === 'privacy') measureStorage();
		if (widgetsSupported() && cat === 'widgets') listWidgets().then((w) => { widgets = w; redraw(); });
	}
	layout();
	load();

	permissionState().then((p) => { perm = p; redraw(); });
	if (!getCatalog()) loadCatalog().then(redraw, () => {});

	return () => {
		cancelAnimationFrame(pending);
		offSettings();
		offFav();
		offSync();
		wideMq.removeEventListener('change', layout);
		removeEventListener('online', net);
		removeEventListener('offline', net);
		root.classList.remove('wide-settings');
		reapply();
	};
}
