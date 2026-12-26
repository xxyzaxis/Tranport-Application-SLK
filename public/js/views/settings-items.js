import { cfg } from '../core/remote.js';
import { THEMES } from '../core/design.js';
import { store } from '../core/store.js';
import { t, known, LANGUAGES } from '../core/i18n.js';
import { enabled } from '../core/catalog.js';
import { pref, setPref } from '../core/prefs.js';
import { MAP_STYLES } from '../ui/map.js';

export const widgetThemes = () => [['app', t('WidgetAsApp')], ['auto', t('System')], ...THEMES.map((x) => [x.Id, t(x.Label)])];

export const CATEGORIES = [
	{ Id: 'general', Icon: 'sliders', Label: 'S_General', Sub: 'S_General_Sub' },
	{ Id: 'appearance', Icon: 'palette', Label: 'S_Appearance', Sub: 'S_Appearance_Sub' },
	{ Id: 'layout', Icon: 'list', Label: 'S_Layout', Sub: 'S_Layout_Sub' },
	{ Id: 'map', Icon: 'map', Label: 'S_Map', Sub: 'S_Map_Sub' },
	{ Id: 'transport', Icon: 'bus', Label: 'S_Transport', Sub: 'S_Transport_Sub' },
	{ Id: 'planner', Icon: 'route', Label: 'S_Planner', Sub: 'S_Planner_Sub' },
	{ Id: 'notifications', Icon: 'bell', Label: 'S_Notifications', Sub: 'S_Notifications_Sub' },
	{ Id: 'widgets', Icon: 'grid', Label: 'S_Widgets', Sub: 'S_Widgets_Sub', Only: 'widgets' },
	{ Id: 'favorites', Icon: 'star', Label: 'S_Favorites', Sub: 'S_Favorites_Sub' },
	{ Id: 'privacy', Icon: 'shield', Label: 'S_Privacy', Sub: 'S_Privacy_Sub' },
	{ Id: 'lab', Icon: 'zap', Label: 'S_Lab', Sub: 'S_Lab_Sub', Only: 'lab' },
	{ Id: 'advanced', Icon: 'code', Label: 'S_Advanced', Sub: 'S_Advanced_Sub' },
];

const opts = (...pairs) => () => pairs.map(([v, k]) => [v, t(k)]);
const minutes = (list) => () => list.map((n) => [n, `${n} ${t('Min')}`]);
const notifyOn = (s) => !!s.Notify?.Enabled;

export const ITEMS = [
	{ Id: 'City', Cat: 'general', Label: 'City', Group: 'G_Place', Desc: 'S_CityDesc', Kind: 'custom', Render: 'city' },
	{ Id: 'Providers', Cat: 'general', Label: 'Operators', Group: 'G_Place', Desc: 'S_ProvidersDesc', Kind: 'custom', Render: 'providers', Keys: 'ChooseProviders CityAndProviders' },
	{ Id: 'Language', Cat: 'general', Label: 'Language', Group: 'G_Start', Desc: 'S_LanguageDesc', Kind: 'select', Get: () => store.Get('settings').Lang ?? '', Set: (v) => { setPref('Lang', v || null); location.reload(); }, Options: () => LANGUAGES.map(([c, n]) => [c, n]) },
	{ Id: 'StartTab', Cat: 'general', Label: 'StartScreen', Group: 'G_Start', Desc: 'S_StartScreenDesc', Kind: 'select', Path: 'StartTab', Options: opts(['city', 'City'], ['trains', 'Trains'], ['sad', 'SAD'], ['planner', 'Planner']), Quick: true },
	{ Id: 'StartMode', Cat: 'general', Label: 'S_StartMode', Group: 'G_Start', Kind: 'seg', Path: 'StartMode', Options: opts(['screen', 'S_StartFixed'], ['last', 'S_StartLast']) },
	{ Id: 'TimeFormat', Cat: 'general', Label: 'TimeFormat', Group: 'G_Time', Desc: 'S_TimeFormatDesc', Kind: 'seg', Path: 'TimeFormat', Options: opts(['relative', 'TimeRelative'], ['clock', 'TimeClock']), Quick: true },
	{ Id: 'Clock', Cat: 'general', Label: 'ClockFormat', Group: 'G_Time', Kind: 'seg', Path: 'Clock', Options: opts(['24', 'Clock24'], ['12', 'Clock12']), Quick: true },
	{ Id: 'SmartSearch', Cat: 'general', Label: 'SmartSearch', Group: 'Search', Kind: 'toggle', Path: 'SmartSearch', When: () => cfg('SmartSearch'), Quick: true },
	{ Id: 'Install', Cat: 'general', Label: 'InstallApp', Desc: 'InstallAppSub', Kind: 'link', Href: '/install/', Icon: 'plus', When: () => !window.__TAURI_INTERNALS__ },

	{ Id: 'Design', Cat: 'appearance', Label: 'S_Design', Desc: 'S_DesignDesc', Kind: 'seg', Get: () => pref('Design'), Set: (v) => { if (v === pref('Design')) return; setPref('Design', v); location.reload(); }, Options: opts(['modern', 'S_DesignNew'], ['legacy', 'S_DesignOld']) },
	{ Id: 'Theme', Cat: 'appearance', Label: 'Theme', Group: 'G_Colors', Desc: 'S_ThemeDesc', Kind: 'theme', Path: 'Theme', Quick: true },
	{ Id: 'Accent', Cat: 'appearance', Label: 'Accent', Group: 'G_Colors', Kind: 'accent', Path: 'Accent' },
	{ Id: 'Density', Cat: 'appearance', Label: 'S_Density', Group: 'G_Layout', Desc: 'S_DensityDesc', Kind: 'seg', Path: 'Density', Options: opts(['comfortable', 'S_Comfortable'], ['compact', 'S_Compact']), Quick: true },
	{ Id: 'TextSize', Cat: 'appearance', Label: 'TextSize', Group: 'G_Layout', Kind: 'seg', Path: 'TextSize', Options: opts(['normal', 'TextNormal'], ['large', 'TextLarge']), Quick: true },
	{ Id: 'Motion', Cat: 'appearance', Label: 'S_Motion', Group: 'G_Layout', Desc: 'S_MotionDesc', Kind: 'seg', Path: 'Motion', Options: opts(['system', 'S_MotionSystem'], ['reduce', 'S_MotionReduce']) },

	{ Id: 'MapStyle', Cat: 'map', Label: 'MapStyle', Group: 'G_View', Kind: 'select', Path: 'Map.Style', Options: () => MAP_STYLES.map((k) => [k, t(`Style_${k}`)]), Quick: true },
	{ Id: 'Buildings', Cat: 'map', Label: 'Buildings3D', Group: 'G_View', Desc: 'Buildings3DSub', Kind: 'toggle', Path: 'Map.Buildings', Quick: true },
	{ Id: 'Rotate', Cat: 'map', Label: 'S_Rotate', Group: 'G_View', Desc: 'S_RotateDesc', Kind: 'toggle', Path: 'Map.Rotate' },
	{ Id: 'MapStart', Cat: 'map', Label: 'S_MapStart', Group: 'G_View', Kind: 'select', Path: 'Map.Start', Options: opts(['auto', 'S_MapStartAuto'], ['city', 'S_MapStartCity'], ['last', 'S_MapStartLast']) },
	{ Id: 'VehicleColors', Cat: 'map', Label: 'VehicleColors', Group: 'G_Vehicles', Kind: 'select', Path: 'Map.Colors', Options: opts(['line', 'ColorsLine'], ['mode', 'ColorsMode'], ['mono', 'ColorsMono']) },
	{ Id: 'VehicleLabels', Cat: 'map', Label: 'VehicleLabels', Group: 'G_Vehicles', Kind: 'toggle', Path: 'Map.Labels', Quick: true },
	{ Id: 'LabNote', Cat: 'lab', Label: 'S_LabNote', Kind: 'note' },
	{ Id: 'ShowEstimated', Cat: 'lab', Label: 'ShowEstimated', Desc: 'LegendEst', Kind: 'toggle', Path: 'ShowEstimated', When: () => cfg('LabEstimated'), Quick: true },
	{ Id: 'Predict', Cat: 'lab', Label: 'S_Predict', Desc: 'S_PredictDesc', Kind: 'toggle', Path: 'Map.Predict', When: () => cfg('LabPredict') },
	{ Id: 'LateHighlight', Cat: 'map', Label: 'LateHighlight', Group: 'G_Vehicles', Kind: 'select', Path: 'Map.LateMin', Num: true, Options: () => [[0, t('Off')], ...[3, 5, 10, 15].map((n) => [n, t('FromMin', { n })])] },
	{ Id: 'StopSize', Cat: 'map', Label: 'S_StopSize', Kind: 'seg', Path: 'Map.StopSize', Options: opts(['normal', 'TextNormal'], ['large', 'TextLarge']), Adv: true },
	{ Id: 'FavStars', Cat: 'map', Label: 'S_FavStars', Desc: 'S_FavStarsDesc', Kind: 'toggle', Path: 'Map.FavStars', Adv: true },
	{ Id: 'Platforms', Cat: 'map', Label: 'S_Platforms', Desc: 'S_PlatformsDesc', Kind: 'toggle', Path: 'Map.Platforms', Adv: true },
	{ Id: 'Follow', Cat: 'map', Label: 'FollowBus', Desc: 'S_FollowDesc', Group: 'G_Vehicles', Kind: 'toggle', Path: 'Map.Follow' },
	{ Id: 'Traffic', Cat: 'map', Label: 'S_Traffic', Desc: 'S_TrafficDesc', Kind: 'toggle', Path: 'Map.Traffic' },
	{ Id: 'Routes', Cat: 'map', Label: 'S_Routes', Desc: 'S_RoutesDesc', Kind: 'toggle', Path: 'Map.Routes', Adv: true },

	{ Id: 'Refresh', Cat: 'transport', Label: 'Refresh', Group: 'G_Live', Desc: 'S_RefreshDesc', Kind: 'seg', Path: 'Refresh', Options: opts(['saver', 'RefreshSaver'], ['auto', 'RefreshAuto'], ['fast', 'RefreshFast']), Quick: true },
	{ Id: 'DepSort', Cat: 'transport', Label: 'S_Sort', Group: 'G_List', Kind: 'seg', Path: 'Dep.Sort', Options: opts(['time', 'S_SortTime'], ['fav', 'S_SortFav'], ['line', 'S_SortLine']) },
	{ Id: 'ShowDelay', Cat: 'transport', Label: 'S_ShowDelay', Group: 'G_List', Desc: 'S_ShowDelayDesc', Kind: 'toggle', Path: 'Dep.ShowDelay' },
	{ Id: 'ShowCancelled', Cat: 'transport', Label: 'S_ShowCancelled', Group: 'G_List', Desc: 'S_ShowCancelledDesc', Kind: 'toggle', Path: 'Dep.ShowCancelled' },
	{ Id: 'HighlightFav', Cat: 'transport', Label: 'S_HighlightFav', Group: 'G_List', Desc: 'S_HighlightFavDesc', Kind: 'toggle', Path: 'Dep.HighlightFav' },
	{ Id: 'ShowPlatform', Cat: 'transport', Label: 'S_ShowPlatform', Kind: 'toggle', Path: 'Dep.ShowPlatform', Adv: true },
	{ Id: 'ShowVia', Cat: 'transport', Label: 'S_ShowVia', Kind: 'toggle', Path: 'Dep.ShowVia', Adv: true },
	{ Id: 'Legend', Cat: 'transport', Label: 'S_DataStates', Kind: 'custom', Render: 'legend', Keys: 'Live Estimated Scheduled LegendLive LegendEst LegendSched' },

	{ Id: 'PlFrom', Cat: 'planner', Label: 'S_PlFrom', Group: 'G_Trip', Kind: 'seg', Path: 'Planner.From', Options: opts(['location', 'S_PlFromLoc'], ['none', 'S_PlFromNone']) },
	{ Id: 'PlTo', Cat: 'planner', Label: 'S_PlTo', Group: 'G_Trip', Kind: 'select', Path: 'Planner.To', Options: () => [['', t('S_None')], ...store.Get('favorites').Stops.map((f) => [f.Ids.join(','), f.Name])] },
	{ Id: 'PlSort', Cat: 'planner', Label: 'S_PlSort', Group: 'G_Trip', Kind: 'select', Path: 'Planner.Sort', Options: opts(['time', 'S_PlSortTime'], ['fastest', 'S_PlSortFast'], ['transfers', 'S_PlSortTransfers'], ['walk', 'S_PlSortWalk']) },
	{ Id: 'MaxWalk', Cat: 'planner', Label: 'S_MaxWalk', Group: 'G_Walk', Desc: 'S_MaxWalkDesc', Kind: 'range', Path: 'Planner.MaxWalk', Min: 300, Max: 3000, Step: 100, Unit: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)} km` : `${v} m`) },
	{ Id: 'MaxTransfers', Cat: 'planner', Label: 'S_MaxTransfers', Group: 'G_Walk', Kind: 'seg', Path: 'Planner.MaxTransfers', Num: true, Options: () => [0, 1, 2, 3, 4].map((n) => [n, String(n)]) },
	{ Id: 'Pace', Cat: 'planner', Label: 'S_Pace', Group: 'G_Walk', Kind: 'seg', Path: 'Planner.Pace', Options: opts(['slow', 'S_PaceSlow'], ['normal', 'S_PaceNormal'], ['fast', 'S_PaceFast']) },
	{ Id: 'PlModes', Cat: 'planner', Label: 'S_PlModes', Group: 'G_Walk', Desc: 'S_PlModesDesc', Kind: 'multi', Path: 'Planner.Modes', Options: () => ['bus', 'trolleybus', 'tram', 'train'].map((m) => [m, t(`Mode_${m}`)]) },
	{ Id: 'Change', Cat: 'planner', Label: 'S_Change', Desc: 'S_ChangeDesc', Kind: 'select', Path: 'Planner.Change', Num: true, Options: () => [[0, `0 ${t('Min')}`], [60, `1 ${t('Min')}`], [120, `2 ${t('Min')}`], [180, `3 ${t('Min')}`], [300, `5 ${t('Min')}`]], Adv: true },
	{ Id: 'PlProviders', Cat: 'planner', Label: 'S_PlProviders', Desc: 'S_PlProvidersDesc', Kind: 'multi', Path: 'Planner.Providers', Options: () => enabled().map((p) => [p.Id, p.Short]), Adv: true },
	{ Id: 'PlAccess', Cat: 'planner', Label: 'S_PlAccessNote', Kind: 'note' },

	{ Id: 'Notify', Cat: 'notifications', Label: 'Notifications', Kind: 'custom', Render: 'notify' },
	{ Id: 'Lead', Cat: 'notifications', Label: 'S_Lead', Group: 'G_What', Kind: 'select', Path: 'Notify.Lead', Num: true, Options: () => [2, 5, 10, 15].map((n) => [n, t('NotifyBefore', { n })]), When: notifyOn, Push: true },
	{ Id: 'NotifyDelays', Cat: 'notifications', Label: 'NotifyDelays', Group: 'G_What', Kind: 'toggle', Path: 'Notify.Delays', When: notifyOn, Push: true },
	{ Id: 'NotifyThreshold', Cat: 'notifications', Label: 'NotifyThreshold', Group: 'G_What', Kind: 'select', Path: 'Notify.Threshold', Num: true, Options: minutes([3, 5, 10, 15]), When: (s) => notifyOn(s) && s.Notify.Delays, Push: true },
	{ Id: 'NotifyDisruptions', Cat: 'notifications', Label: 'NotifyDisruptions', Group: 'G_What', Kind: 'toggle', Path: 'Notify.Disruptions', When: notifyOn, Push: true },
	{ Id: 'Sound', Cat: 'notifications', Label: 'S_Sound', Group: 'G_Sound', Kind: 'toggle', Path: 'Notify.Sound', When: notifyOn, Push: true },
	{ Id: 'Vibrate', Cat: 'notifications', Label: 'Vibration', Group: 'G_Sound', Desc: 'VibrationSub', Kind: 'toggle', Path: 'Vibrate', Needs: () => 'vibrate' in navigator, Quick: true, Push: true },
	{ Id: 'Quiet', Cat: 'notifications', Label: 'S_Quiet', Group: 'G_Sound', Desc: 'S_QuietDesc', Kind: 'toggle', Path: 'Notify.Quiet', When: notifyOn, Push: true },
	{ Id: 'QuietFrom', Cat: 'notifications', Label: 'From', Group: 'G_Sound', Kind: 'time', Path: 'Notify.QuietFrom', When: (s) => notifyOn(s) && s.Notify.Quiet, Push: true },
	{ Id: 'QuietTo', Cat: 'notifications', Label: 'To', Group: 'G_Sound', Kind: 'time', Path: 'Notify.QuietTo', When: (s) => notifyOn(s) && s.Notify.Quiet, Push: true },
	{ Id: 'Priority', Cat: 'notifications', Label: 'S_Priority', Kind: 'seg', Path: 'Notify.Priority', Options: opts(['normal', 'S_PriNormal'], ['high', 'S_PriHigh']), When: notifyOn, Adv: true, Push: true },

	{ Id: 'WidgetList', Cat: 'widgets', Label: 'S_WidgetList', Kind: 'custom', Render: 'widgets' },
	{ Id: 'WStyle', Cat: 'widgets', Label: 'WidgetStyle', Group: 'S_WDefaults', Kind: 'select', Path: 'Widget.Style', Options: opts(['standard', 'WStyle_standard'], ['board', 'WStyle_board'], ['bold', 'WStyle_bold'], ['compact', 'WStyle_compact']) },
	{ Id: 'WTheme', Cat: 'widgets', Label: 'Theme', Group: 'S_WDefaults', Kind: 'select', Path: 'Widget.Theme', Options: () => widgetThemes() },
	{ Id: 'WOpacity', Cat: 'widgets', Label: 'WidgetOpacity', Group: 'S_WDefaults', Kind: 'range', Path: 'Widget.Opacity', Min: 20, Max: 100, Step: 5, Unit: (v) => `${v} %` },
	{ Id: 'WTime', Cat: 'widgets', Label: 'WidgetTime', Group: 'S_WDefaults', Kind: 'select', Path: 'Widget.Time', Options: opts(['both', 'WidgetTimeBoth'], ['clock', 'WidgetTimeClock'], ['countdown', 'WidgetTimeCountdown']) },
	{ Id: 'WRows', Cat: 'widgets', Label: 'S_WRows', Group: 'S_WDefaults', Kind: 'select', Path: 'Widget.MaxRows', Num: true, Options: () => [[0, t('S_Auto')], ...[3, 5, 8, 10].map((n) => [n, String(n)])] },
	{ Id: 'WInfo', Cat: 'widgets', Label: 'S_WInfo', Group: 'S_WDefaults', Kind: 'toggle', Path: 'Widget.ShowInfo' },
	{ Id: 'WDelay', Cat: 'widgets', Label: 'S_WDelay', Group: 'S_WDefaults', Kind: 'toggle', Path: 'Widget.ShowDelay' },
	{ Id: 'WRefresh', Cat: 'widgets', Label: 'S_WRefresh', Kind: 'seg', Path: 'Widget.Refresh', Options: opts(['saver', 'RefreshSaver'], ['auto', 'RefreshAuto'], ['fast', 'RefreshFast']) },

	{ Id: 'HomeOrder', Cat: 'layout', Label: 'L_Home', Desc: 'L_HomeDesc', Kind: 'custom', Render: 'homeOrder', Keys: 'L_Tickets Nearby Favorites Disruptions AllLines PlanTrip' },
	{ Id: 'TabOrder', Cat: 'layout', Label: 'L_Tabs', Desc: 'L_TabsDesc', Kind: 'custom', Render: 'tabOrder', Keys: 'Trains SAD Planner' },
	{ Id: 'FavSort', Cat: 'layout', Label: 'L_FavSort', Desc: 'L_FavSortDesc', Kind: 'seg', Path: 'Layout.FavSort', Options: opts(['own', 'FS_own'], ['soon', 'FS_soon'], ['name', 'FS_name']) },
	{ Id: 'LayoutReset', Cat: 'layout', Label: 'L_Reset', Kind: 'custom', Render: 'layoutReset' },

	{ Id: 'Favs', Cat: 'favorites', Label: 'ManageFavorites', Group: 'G_Favs', Kind: 'custom', Render: 'favorites', Keys: 'S_FavStops S_FavLines S_FavTrips S_FavJourneys' },
	{ Id: 'KeepHistory', Cat: 'favorites', Label: 'S_KeepHistory', Group: 'G_History', Kind: 'toggle', Path: 'History.Keep' },
	{ Id: 'HistoryDays', Cat: 'favorites', Label: 'S_HistoryDays', Group: 'G_History', Kind: 'select', Path: 'History.Days', Num: true, Options: () => [[0, t('S_Forever')], ...[1, 7, 30].map((n) => [n, t('S_Days', { n })])], When: (s) => pref('History.Keep', s) },
	{ Id: 'ClearRecent', Cat: 'favorites', Label: 'S_ClearRecent', Group: 'G_History', Kind: 'custom', Render: 'clearRecent' },

	{ Id: 'Location', Cat: 'privacy', Label: 'Location', Group: 'G_Where', Kind: 'custom', Render: 'location', Keys: 'LocationAllow LocationDenied' },
	{ Id: 'UseLocation', Cat: 'privacy', Label: 'S_UseLocation', Group: 'G_Where', Desc: 'EnableLocationSub', Kind: 'toggle', Path: 'UseLocation' },
	{ Id: 'Battery', Cat: 'privacy', Label: 'S_BatterySaver', Group: 'G_Where', Desc: 'S_BatteryDesc', Kind: 'toggle', Get: (s) => s.Refresh === 'saver', Set: (v) => setPref('Refresh', v ? 'saver' : 'auto'), Quick: true },
	{ Id: 'Sync', Cat: 'privacy', Label: 'Sync', Group: 'G_Devices', Desc: 'SyncSub', Kind: 'custom', Render: 'sync' },
	{ Id: 'Mirror', Cat: 'privacy', Label: 'Mirror', Group: 'G_Devices', Desc: 'MirrorAll', Kind: 'toggle', Path: 'Mirror', Disabled: () => !(store.Get('sync')?.Code || store.Get('sync')?.Token), Quick: true },
	{ Id: 'Storage', Cat: 'privacy', Label: 'S_Storage', Group: 'G_Devices', Desc: 'S_ClearCacheDesc', Kind: 'custom', Render: 'storage', Keys: 'S_ClearCache' },
	{ Id: 'Stats', Cat: 'privacy', Label: 'S_Stats', Group: 'G_Data', Desc: 'S_StatsDesc', Kind: 'toggle', Path: 'Stats' },
	{ Id: 'Policy', Cat: 'privacy', Label: 'A_Policy', Group: 'G_Data', Kind: 'custom', Render: 'policy' },
	{ Id: 'Privacy', Cat: 'privacy', Label: 'YourData', Group: 'G_Data', Desc: 'DataPrivacy', Kind: 'note' },
	{ Id: 'Delete', Cat: 'privacy', Label: 'DeleteData', Group: 'G_Data', Desc: 'DeleteDataSub', Kind: 'custom', Render: 'delete' },

	{ Id: 'Extra', Cat: 'advanced', Label: 'ExtraMode', Desc: 'ExtraModeSub', Kind: 'toggle', Path: 'Extra', Quick: true },
	{ Id: 'Debug', Cat: 'advanced', Label: 'Debug', Desc: 'DebugSub', Kind: 'toggle', Path: 'Debug' },
	{ Id: 'Diagnostics', Cat: 'advanced', Label: 'S_Diagnostics', Kind: 'custom', Render: 'diagnostics', Keys: 'S_RunCheck S_DiagSync S_DiagLive' },
	{ Id: 'Sources', Cat: 'advanced', Label: 'S_SourcesStatus', Kind: 'custom', Render: 'sources', Keys: 'DataSources' },
	{ Id: 'DevInfo', Cat: 'advanced', Label: 'S_DevInfo', Kind: 'custom', Render: 'dev', Keys: 'S_Version S_ClockOffset' },
];

// Every setting says in a few words what it does.
for (const it of ITEMS) if (!it.Desc && known(`D_${it.Id}`)) it.Desc = `D_${it.Id}`;

export function itemValue(it, s = store.Get('settings')) {
	if (it.Get) return it.Get(s);
	if (it.Path) return pref(it.Path, s);
	return null;
}

export function setItem(it, v) {
	if (it.Set) return it.Set(v);
	if (it.Path) return setPref(it.Path, v);
}

export function quickEligible(it) {
	return !!it.Quick;
}

