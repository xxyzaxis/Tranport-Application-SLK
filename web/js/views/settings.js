import { cfg } from '../core/remote.js';
import { openExternal } from './update.js';
import { POLICY } from './account.js';
import { h, icon, patch, patchSmooth, toast } from '../core/dom.js';
import { t, lang } from '../core/i18n.js';
import { store } from '../core/store.js';
import { getCatalog, loadCatalog, enabled } from '../core/catalog.js';
import { requestPosition, permissionState } from '../core/location.js';
import { dateLabel, ago } from '../core/format.js';
import { section, topBar, badge, dropdown, themeSwitch, searchField, highlight, note } from '../ui/components.js';
import { providerList } from './onboarding.js';
import { sync, notificationsSupported } from './notify.js';
import { api, post, inBrowser } from '../core/api.js';
import { APP_VERSION } from '../core/version.js';
import { checkForUpdate, isNative } from './update.js';
import { widgetsSupported, listWidgets, widgetName, typeOf } from '../core/widgets.js';
import { pref, setPref, PRESETS, applyPreset, matchPreset } from '../core/prefs.js';
import { clockOffsetSec } from '../core/clock.js';
import { normalize } from '../core/text.js';
import { CATEGORIES, ITEMS, itemValue, setItem, quickEligible } from './settings-items.js';

const MAX_QUICK = 7;
const pushAvailable = () => !inBrowser && notificationsSupported();

function categories() {
	return CATEGORIES.filter((c) => (c.Only !== 'widgets' || widgetsSupported()) && (c.Only !== 'lab' || cfg('ShowLab')));
}

function visible(it, s) {
	if (it.When && !it.When(s)) return false;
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
	const cat = categories().some((c) => c.Id === args[0]) ? args[0] : '';
	const focusId = args[1] ?? '';
	const flashUntil = focusId ? Date.now() + 2000 : 0;
	const wideMq = matchMedia('(min-width:900px)');
	let wide = wideMq.matches;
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

	const search = searchField({ placeholder: t('S_SearchPh'), label: t('S_SearchPh'), onInput: (v) => {
		query = v;
		drawBody();
	} });
	const head = h('div');
	const navList = h('div', { class: 'setx-navlist' });
	const nav = h('nav', { class: 'setx-nav', 'aria-label': t('Settings') });
	const searchSlot = h('div', { class: 'setx-search' });
	const body = h('div', { class: 'setx-body' });
	const main = h('div', { class: 'setx-main' }, searchSlot, body);
	patch(el, head, h('div', { class: 'setx' }, nav, main));

	const go = (c, id) => ctx.go(['settings', c, id].filter(Boolean).join('/'), { replace: wide && !!cat });

	function layout() {
		wide = wideMq.matches;
		const title = cat && !wide ? t(CATEGORIES.find((c) => c.Id === cat).Label) : t('Settings');
		const back = cat && !wide ? ctx.back : ctx.Tab === 'settings' ? null : ctx.back;
		patch(head, topBar({ title, back }));
		if (wide) {
			patch(nav, search.el, navList);
			patch(searchSlot);
		} else {
			patch(nav);
			patch(searchSlot, cat ? null : search.el);
		}
		nav.hidden = !wide;
		drawNav();
		drawBody();
	}

	function drawNav() {
		if (!wide) return;
		patch(navList, [{ Id: '', Icon: 'zap', Label: 'S_Overview' }, ...categories()].map((c) => h('button', {
			class: 'setx-navitem', 'aria-current': c.Id === cat && !query ? 'page' : null,
			onclick: () => {
				query = '';
				search.input.value = '';
				go(c.Id);
			},
		}, icon(c.Icon, 's'), h('span', null, t(c.Label)))));
	}

	function onChanged(it) {
		if (it.Push || it.Path?.startsWith('Notify.')) sync(false).catch(() => {});
	}

	function control(it, s) {
		const v = itemValue(it, s);
		const disabled = it.Disabled?.() ?? false;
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
				return h('div', { class: 'accents', role: 'radiogroup', 'aria-label': t('Accent') }, ['blue', 'green', 'orange', 'red', 'pink', 'purple', 'teal'].map((a) => h('button', { type: 'button', role: 'radio', class: `acc-dot a-${a}`, 'aria-checked': (v ?? 'blue') === a ? 'true' : 'false', 'aria-label': t(`Accent_${a}`), title: t(`Accent_${a}`), onclick: () => set(a) })));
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
		const desc = it.Desc ? (q ? highlight(t(it.Desc), q) : t(it.Desc)) : null;
		const disabled = it.Disabled?.() ?? false;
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
					h('div', { class: 'sw-row' }, h('span', { class: 'pill' }, t('Scheduled')), h('div', { class: 'main' }, h('span', { class: 't2' }, t('LegendSched')))),
				);
			case 'notify':
				if (!pushAvailable()) return note(t('Notifications'), inBrowser && notificationsSupported() ? t('S_NotifyServerOnly') : t('NotifyUnsupported'));
				return h('label', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('Notifications'))), h('input', { type: 'checkbox', class: 'tg', checked: s.Notify.Enabled ? true : null, 'aria-label': t('Notifications'), onchange: async (e) => {
					const v = e.target.checked;
					setPref('Notify.Enabled', v);
					const ok = await sync(v).catch(() => false);
					if (v && !ok) {
						setPref('Notify.Enabled', false);
						toast(t('NotifyBlocked'));
					}
				} }));
			case 'widgets':
				if (!widgets) return h('div', { class: 'empty' }, t('Loading'));
				return h('div', null, h('div', { class: 'sub-h' }, t('S_WidgetList')), widgets.length ? widgets.map((w) => h('button', { class: 'row', onclick: () => ctx.go(`widget/${w.Id}`) }, icon({ next: 'timer', departures: 'list', route: 'route', nearby: 'locate', favorites: 'star', alerts: 'alert' }[typeOf(w)] ?? 'list'), h('div', { class: 'main' }, h('span', { class: 't1' }, widgetName(typeOf(w))), h('span', { class: 't2' }, w.Config?.Title || (w.Config?.From && w.Config?.To ? `${w.Config.From.Name} → ${w.Config.To.Name}` : '') || w.Config?.Stop?.Name || (['favorites', 'nearby', 'alerts'].includes(typeOf(w)) ? '' : t('WidgetPickStop')))), icon('chev', 's'))) : h('div', { class: 'note' }, icon('info'), h('div', null, t('WidgetNone'))), h('div', { class: 'sub-h' }, t('S_WDefaults'), h('span', { class: 't2' }, t('S_WDefaultsDesc'))));
			case 'favorites':
				return favorites();
			case 'clearRecent':
				return h('button', { class: 'row', onclick: () => {
					store.Set('recent', { Places: [], Plans: [] });
					toast(t('S_Cleared'));
				} }, icon('history'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('S_ClearRecent'))));
			case 'location':
				return perm === 'granted'
					? h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('Location'))), icon('locate', 's'))
					: perm === 'denied'
						? h('div', { class: 'sw-row dis' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('LocationDenied'))))
						: h('button', { class: 'row', onclick: async () => { try { await requestPosition(); } catch {} perm = await permissionState(); drawBody(); } }, icon('locate'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('LocationAllow'))));
			case 'sync':
				return h('a', { class: 'row', href: '#sync', style: { textDecoration: 'none', color: 'inherit' } }, icon('sync'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('Sync')), h('span', { class: 't2' }, store.Get('sync')?.Token ? `${t('SyncOn')} · ${store.Get('sync').Email}` : store.Get('sync')?.Code ? `${t('SyncOn')} · ${store.Get('sync').Code.slice(0, 4)}-…` : t('A_Choose'))), icon('chev', 's'));
			case 'policy':
				return h('button', { class: 'row', onclick: () => openExternal(POLICY) }, icon('shield'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('A_Policy'))), icon('chev', 's'));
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
				return h('div', null, h('div', { class: 'sub-h' }, t('S_SourcesStatus')), enabled().map((p) => {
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

	function favorites() {
		const fav = store.Get('favorites');
		const del = (fn) => (e) => {
			e.preventDefault();
			store.Update('favorites', fn);
			toast(t('Removed'));
		};
		const bin = (fn) => h('button', { class: 'ib', 'aria-label': t('Remove'), title: t('Remove'), onclick: del(fn) }, icon('trash'));
		const group = (title, list, render) => h('div', null, h('div', { class: 'sub-h' }, title), list.length ? list.map(render) : h('div', { class: 't2 pad' }, t('S_NoneYet')));
		return h('div', null,
			group(t('S_FavStops'), fav.Stops, (f) => h('div', { class: 'sw-row' }, icon('star', 's'), h('div', { class: 'main' }, h('span', { class: 't1' }, f.Name)), bin((x) => { x.Stops = x.Stops.filter((y) => y.Ids.join() !== f.Ids.join()); }))),
			group(t('S_FavLines'), fav.Lines, (l) => h('div', { class: 'sw-row' }, badge(l), h('div', { class: 'main' }, h('span', { class: 't1' }, (l.Destinations ?? []).join(' ↔ '))), bin((x) => { x.Lines = x.Lines.filter((y) => !(y.Provider === l.Provider && y.Id === l.Id)); }))),
			group(t('S_FavTrips'), fav.Trips ?? [], (x) => h('div', { class: 'sw-row' }, badge(x.Line), h('div', { class: 'main' }, h('span', { class: 't1' }, `${x.From} → ${x.Headsign}`), h('span', { class: 't2' }, x.Number ? `${t('TrainNo')} ${x.Number}` : x.Time)), bin((y) => { y.Trips = (y.Trips ?? []).filter((z) => !(z.Provider === x.Provider && z.TripId === x.TripId)); }))),
			group(t('S_FavJourneys'), fav.Journeys, (j) => h('div', { class: 'sw-row' }, icon('route', 's'), h('div', { class: 'main' }, h('span', { class: 't1' }, `${j.From.Label} → ${j.To.Label}`)), bin((x) => { x.Journeys = x.Journeys.filter((y) => !(y.From.Spec === j.From.Spec && y.To.Spec === j.To.Spec)); }))),
		);
	}

	async function deleteAll() {
		if (!confirm(t('DeleteConfirm'))) return;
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
			wide ? null : section(t('Settings'), h('div', null, categories().map((c) => h('button', { class: 'row', onclick: () => go(c.Id) }, h('span', { class: 'cat-ic' }, icon(c.Icon)), h('div', { class: 'main' }, h('span', { class: 't1' }, t(c.Label)), h('span', { class: 't2' }, t(c.Sub))), icon('chev', 's'))))),
			h('div', { class: 'setx-foot t2' }, `Spoje ${APP_VERSION}`),
		];
	}

	function category(s) {
		const items = ITEMS.filter((it) => it.Cat === cat && visible(it, s));
		const basic = items.filter((it) => !it.Adv);
		const adv = items.filter((it) => it.Adv);
		const groups = [];
		let current = null;
		for (const it of basic) {
			const g = it.Group ?? '';
			if (!current || current.Key !== g) groups.push(current = { Key: g, Items: [] });
			current.Items.push(it);
		}
		const c = CATEGORIES.find((x) => x.Id === cat);
		return [
			wide ? h('h2', { class: 'setx-title' }, icon(c.Icon), t(c.Label)) : null,
			groups.map((g) => h('div', { class: 'sec' }, g.Key && cat !== 'widgets' ? h('div', { class: 'sub-h' }, t(g.Key)) : null, g.Items.map((it) => row(it, s)))),
			adv.length ? h('div', { class: 'sec' },
				h('button', { class: 'advtoggle', type: 'button', 'aria-expanded': showAdv ? 'true' : 'false', onclick: () => { showAdv = !showAdv; drawBody(); } }, icon(showAdv ? 'minus' : 'plus', 's'), showAdv ? t('S_HideAdvanced') : t('S_ShowAdvanced')),
				showAdv ? adv.map((it) => row(it, s)) : null,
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

	let focused = false;

	function drawBody() {
		const s = store.Get('settings');
		const scroll = el.scrollTop;
		patchSmooth(body, query.trim() ? results(s) : cat ? category(s) : overview(s));
		drawNav();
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
	wideMq.addEventListener('change', layout);
	layout();

	permissionState().then((p) => { perm = p; redraw(); });
	if (cat === 'advanced') api('/api/status', { params: { providers: store.Get('settings').Providers } }).then((r) => { status = r; redraw(); }, () => {});
	if (cat === 'privacy') measureStorage();
	if (widgetsSupported() && cat === 'widgets') listWidgets().then((w) => { widgets = w; redraw(); });
	if (!getCatalog()) loadCatalog().then(redraw, () => {});

	return () => {
		cancelAnimationFrame(pending);
		offSettings();
		offFav();
		offSync();
		wideMq.removeEventListener('change', layout);
		root.classList.remove('wide-settings');
	};
}
