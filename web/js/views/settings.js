import { h, icon, patch, toast } from '../core/dom.js';
import { t, lang, LANGUAGES } from '../core/i18n.js';
import { store } from '../core/store.js';
import { getCatalog, loadCatalog, enabled } from '../core/catalog.js';
import { requestPosition, permissionState } from '../core/location.js';
import { dateLabel, ago } from '../core/format.js';
import { section, topBar, badge, dropdown, themeSwitch } from '../ui/components.js';
import { providerList } from './onboarding.js';
import { sync, notificationsSupported } from './notify.js';
import { api, post } from '../core/api.js';
import { MAP_STYLES } from '../ui/map.js';
import { APP_VERSION } from '../core/version.js';
import { checkForUpdate, isNative } from './update.js';
import { widgetsSupported, listWidgets, widgetName, typeOf } from '../core/widgets.js';

export function mount(el, args, ctx) {
	const catalog = getCatalog();
	const draw = async () => {
		const s = store.Get('settings');
		const fav = store.Get('favorites');
		const selRow = (label, value, opts, onChange) => h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, label)), dropdown({ label, value, options: opts, onChange }));
		const tgRow = (label, sub, checked, onChange, disabled) => h('label', { class: `sw-row ${disabled ? 'dis' : ''}` }, h('div', { class: 'main' }, h('span', { class: 't1' }, label), sub ? h('span', { class: 't2' }, sub) : null), h('input', { type: 'checkbox', class: 'tg', checked: checked ? true : null, disabled: disabled ? true : null, onchange: (e) => onChange(e.target.checked) }));
		const selected = new Set(s.Providers);
		const perm = await permissionState();
		const status = await api('/api/status', { params: { providers: s.Providers } }).catch(() => []);
		const statusOf = (id) => status.find((x) => x.Id === id);
		const widgets = widgetsSupported() ? await listWidgets() : null;

		patch(el,
			topBar({ title: t('Settings'), back: ctx.Tab === 'settings' ? null : ctx.back }),
			section(t('Sync'), h('div', null,
				h('a', { class: 'row', href: '#sync', style: { textDecoration: 'none', color: 'inherit' } }, icon('sync'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('Sync')), h('span', { class: 't2' }, store.Get('sync')?.Code ? `${t('SyncOn')} · ${store.Get('sync').Code.slice(0, 4)}-…` : t('SyncSub'))), icon('chev', 's')),
				tgRow(t('Mirror'), store.Get('sync')?.Code ? t('MirrorAll') : t('MirrorNeedsSync'), !!s.Mirror, (v) => store.Update('settings', (x) => { x.Mirror = v; }), !store.Get('sync')?.Code),
			)),
			section(t('CityAndProviders'), h('div', null,
				selRow(t('City'), s.City, catalog.Cities.map((c) => [c.Id, c.Name]), (v) => {
					const c = catalog.Cities.find((x) => x.Id === v);
					store.Update('settings', (x) => {
						x.City = v;
						x.Providers = c.Suggested.filter((id) => catalog.Providers.find((p) => p.Id === id)?.Capabilities.Schedule);
					});
					draw();
				}),
				providerList(catalog, s.City, selected, () => store.Update('settings', (x) => { x.Providers = [...selected]; })),
			)),
			section(t('Theme'), h('div', null,
				h('div', { class: 'sw-row' }, themeSwitch(s.Theme, (v) => store.Update('settings', (x) => { x.Theme = v; }))),
				h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('Accent'))), h('div', { class: 'accents', role: 'radiogroup', 'aria-label': t('Accent') }, ['blue', 'green', 'orange', 'red', 'pink', 'purple', 'teal'].map((a) => h('button', { type: 'button', role: 'radio', class: `acc-dot a-${a}`, 'aria-checked': (s.Accent ?? 'blue') === a ? 'true' : 'false', 'aria-label': t(`Accent_${a}`), title: t(`Accent_${a}`), onclick: () => { store.Update('settings', (x) => { x.Accent = a; }); draw(); } })))),
				selRow(t('Language'), lang(), LANGUAGES.map(([code, name]) => [code, name]), (v) => {
					store.Update('settings', (x) => { x.Lang = v; });
					location.reload();
				}),
			)),
			section(t('Map'), h('div', null,
				selRow(t('MapStyle'), s.Map.Style, MAP_STYLES.map((k) => [k, t(`Style_${k}`)]), (v) => store.Update('settings', (x) => { x.Map.Style = v; })),
				tgRow(t('Buildings3D'), t('Buildings3DSub'), s.Map.Buildings, (v) => store.Update('settings', (x) => { x.Map.Buildings = v; })),
				selRow(t('VehicleColors'), s.Map.Colors, [['line', t('ColorsLine')], ['mode', t('ColorsMode')], ['mono', t('ColorsMono')]], (v) => store.Update('settings', (x) => { x.Map.Colors = v; })),
				tgRow(t('VehicleLabels'), null, s.Map.Labels, (v) => store.Update('settings', (x) => { x.Map.Labels = v; })),
				selRow(t('LateHighlight'), String(s.Map.LateMin), [['0', t('Off')], ...[3, 5, 10, 15].map((n) => [String(n), t('FromMin', { n })])], (v) => store.Update('settings', (x) => { x.Map.LateMin = +v; })),
			)),
			widgets ? section(t('Widgets'), h('div', null, widgets.length ? widgets.map((w) => h('button', { class: 'row', onclick: () => ctx.go(`widget/${w.Id}`) }, icon({ next: 'timer', departures: 'list', route: 'route', nearby: 'locate', favorites: 'star', alerts: 'alert' }[typeOf(w)] ?? 'list'), h('div', { class: 'main' }, h('span', { class: 't1' }, widgetName(typeOf(w))), h('span', { class: 't2' }, w.Config?.Title || (w.Config?.From && w.Config?.To ? `${w.Config.From.Name} → ${w.Config.To.Name}` : '') || w.Config?.Stop?.Name || (['favorites', 'nearby', 'alerts'].includes(typeOf(w)) ? '' : t('WidgetPickStop')))), icon('chev', 's'))) : h('div', { class: 'note' }, icon('info'), h('div', null, t('WidgetNone'))))) : null,
			section(t('Display'), h('div', null,
				selRow(t('TimeFormat'), s.TimeFormat, [['relative', t('TimeRelative')], ['clock', t('TimeClock')]], (v) => store.Update('settings', (x) => { x.TimeFormat = v; })),
				selRow(t('ClockFormat'), s.Clock ?? '24', [['24', t('Clock24')], ['12', t('Clock12')]], (v) => store.Update('settings', (x) => { x.Clock = v; })),
				selRow(t('StartScreen'), s.StartTab, [['city', t('City')], ['trains', t('Trains')], ['sad', t('SAD')], ['planner', t('Planner')]], (v) => store.Update('settings', (x) => { x.StartTab = v; })),
				selRow(t('TextSize'), s.TextSize, [['normal', t('TextNormal')], ['large', t('TextLarge')]], (v) => store.Update('settings', (x) => { x.TextSize = v; })),
			)),
			section(t('Location'), h('div', null, perm === 'granted' ? h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('Location'))), icon('locate', 's')) : perm === 'denied' ? h('div', { class: 'sw-row dis' }, h('div', { class: 'main' }, h('span', { class: 't1' }, t('LocationDenied')))) : h('button', { class: 'row', onclick: async () => { try { await requestPosition(); } catch {} draw(); } }, icon('locate'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('LocationAllow')))))),
			section(t('Notifications'), h('div', null,
				!notificationsSupported() ? h('div', { class: 'note' }, icon('info'), h('div', null, t('NotifyUnsupported'))) : null,
				tgRow(t('Notifications'), null, s.Notify.Enabled, async (v) => {
					store.Update('settings', (x) => { x.Notify.Enabled = v; });
					if (v) {
						const ok = await sync(true).catch(() => false);
						if (!ok) {
							store.Update('settings', (x) => { x.Notify.Enabled = false; });
							toast(t('NotifyBlocked'));
						}
					} else {
						await sync(false).catch(() => {});
					}
					draw();
				}, !notificationsSupported()),
				tgRow(t('NotifyDelays'), null, s.Notify.Delays, (v) => { store.Update('settings', (x) => { x.Notify.Delays = v; }); sync(false).catch(() => {}); }, !s.Notify.Enabled),
				tgRow(t('NotifyDisruptions'), null, s.Notify.Disruptions, (v) => { store.Update('settings', (x) => { x.Notify.Disruptions = v; }); sync(false).catch(() => {}); }, !s.Notify.Enabled),
				selRow(t('NotifyThreshold'), String(s.Notify.Threshold), [3, 5, 10, 15].map((n) => [String(n), `${n} ${t('Min')}`]), (v) => { store.Update('settings', (x) => { x.Notify.Threshold = +v; }); sync(false).catch(() => {}); }),
			)),
			section(t('Refresh'), h('div', null,
				selRow(t('Refresh'), s.Refresh, [['auto', t('RefreshAuto')], ['saver', t('RefreshSaver')], ['fast', t('RefreshFast')]], (v) => store.Update('settings', (x) => { x.Refresh = v; })),
				tgRow(t('ShowEstimated'), t('LegendEst'), s.ShowEstimated, (v) => store.Update('settings', (x) => { x.ShowEstimated = v; })),
				tgRow(t('ExtraMode'), t('ExtraModeSub'), !!s.Extra, (v) => store.Update('settings', (x) => { x.Extra = v; })),
				'vibrate' in navigator ? tgRow(t('Vibration'), t('VibrationSub'), s.Vibrate !== false, (v) => store.Update('settings', (x) => { x.Vibrate = v; })) : null,
				tgRow(t('Debug'), t('DebugSub'), !!s.Debug, (v) => store.Update('settings', (x) => { x.Debug = v; })),
			)),
			section(t('ManageFavorites'), h('div', null,
				fav.Stops.map((f) => h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, f.Name)), h('button', { class: 'ib', 'aria-label': 'Remove', onclick: () => { store.Update('favorites', (x) => { x.Stops = x.Stops.filter((y) => y.Ids.join() !== f.Ids.join()); }); draw(); } }, icon('trash')))),
				fav.Lines.map((l) => h('div', { class: 'sw-row' }, badge(l), h('div', { class: 'main' }, h('span', { class: 't1' }, (l.Destinations ?? []).join(' ↔ '))), h('button', { class: 'ib', 'aria-label': 'Remove', onclick: () => { store.Update('favorites', (x) => { x.Lines = x.Lines.filter((y) => !(y.Provider === l.Provider && y.Id === l.Id)); }); draw(); } }, icon('trash')))),
				(fav.Trips ?? []).map((x) => h('div', { class: 'sw-row' }, badge(x.Line), h('div', { class: 'main' }, h('span', { class: 't1' }, `${x.From} → ${x.Headsign}`), h('span', { class: 't2' }, x.Number ? `${t('TrainNo')} ${x.Number}` : x.Time)), h('button', { class: 'ib', 'aria-label': t('Remove'), onclick: () => { store.Update('favorites', (y) => { y.Trips = (y.Trips ?? []).filter((z) => !(z.Provider === x.Provider && z.TripId === x.TripId)); }); draw(); } }, icon('trash')))),
				fav.Journeys.map((j) => h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, `${j.From.Label} → ${j.To.Label}`)), h('button', { class: 'ib', 'aria-label': 'Remove', onclick: () => { store.Update('favorites', (x) => { x.Journeys = x.Journeys.filter((y) => !(y.From.Spec === j.From.Spec && y.To.Spec === j.To.Spec)); }); draw(); } }, icon('trash')))),
				!fav.Stops.length && !fav.Lines.length && !fav.Journeys.length && !(fav.Trips ?? []).length ? h('div', { class: 'empty' }, '—') : null,
			)),
			window.__TAURI_INTERNALS__ ? null : section(t('InstallApp'), h('div', null,
				h('a', { class: 'row', href: '/install/', style: { textDecoration: 'none', color: 'inherit' } }, icon('plus'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('InstallApp')), h('span', { class: 't2' }, t('InstallAppSub'))), icon('chev', 's')),
			)),
			section(t('YourData'), h('div', null,
				h('div', { class: 'note' }, icon('info'), h('div', null, t('DataPrivacy'))),
				h('button', { class: 'row', onclick: async () => {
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
				} }, icon('trash'), h('div', { class: 'main' }, h('span', { class: 't1', style: { color: 'var(--bad)' } }, t('DeleteData')), h('span', { class: 't2' }, t('DeleteDataSub')))),
			)),
			section(t('About'), h('div', null,
				h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, `Spoje ${APP_VERSION}`)), isNative() ? h('button', { class: 'btn alt', style: { height: '34px', padding: '0 12px', fontSize: '13px' }, onclick: () => checkForUpdate({ manual: true }) }, t('CheckUpdates')) : null),
				h('div', { class: 'sw-row' }, h('span', { class: 'pill live' }, h('span', { class: 'livedot' }), t('Live')), h('div', { class: 'main' }, h('span', { class: 't2' }, t('LegendLive')))),
				h('div', { class: 'sw-row' }, h('span', { class: 'pill est' }, t('Estimated')), h('div', { class: 'main' }, h('span', { class: 't2' }, t('LegendEst')))),
				h('div', { class: 'sw-row' }, h('span', { class: 'pill' }, t('Scheduled')), h('div', { class: 'main' }, h('span', { class: 't2' }, t('LegendSched')))),
			)),
			section(t('DataSources'), h('div', null, enabled().map((p) => {
				const st = statusOf(p.Id);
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
			}))),
		);
	};
	draw();
	return () => {};
}
