import { store } from '../core/store.js';
import { api, post } from '../core/api.js';
import { lang, t } from '../core/i18n.js';
import { toast } from '../core/dom.js';

function supported() {
	return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function key(w) {
	return [w.Type, w.Provider, w.Trip, w.Seq, w.StopId].join('|');
}

export function findWatch(w) {
	const k = key(w);
	return store.Get('watches').find((x) => key(x) === k) ?? null;
}

async function subscription(ask) {
	if (!supported()) return null;
	if (Notification.permission === 'denied') return null;
	if (Notification.permission !== 'granted') {
		if (!ask) return null;
		const p = await Notification.requestPermission();
		if (p !== 'granted') return null;
	}
	const reg = await navigator.serviceWorker.ready;
	let sub = await reg.pushManager.getSubscription();
	if (!sub) {
		const { Key } = await api('/api/push/key');
		if (!Key) return null;
		const raw = atob(Key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - Key.length % 4) % 4));
		sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
	}
	return sub;
}

export async function sync(ask = false) {
	const s = store.Get('settings');
	const watches = store.Get('watches').filter((w) => !w.Expires || w.Expires > Date.now() / 1000);
	const all = [...watches];
	if (s.Notify.Enabled && s.Notify.Disruptions) all.push({ Type: 'disruptions', Providers: s.Providers });
	if (s.Notify.Enabled && s.Notify.Delays) {
		for (const f of store.Get('favorites').Stops) if (!all.some((w) => w.Type === 'stop' && w.StopId === f.Ids[0])) all.push({ Type: 'stop', StopId: f.Ids[0], ThresholdMin: s.Notify.Threshold, Label: f.Name });
	}
	const sub = await subscription(ask);
	if (!sub) return false;
	await post('/api/push/subscribe', { Subscription: sub.toJSON(), Watches: all, Lang: lang() });
	return true;
}

export async function addWatch(w) {
	if (!supported()) {
		toast(t('NotifyUnsupported'));
		return false;
	}
	store.Update('watches', (list) => [...list.filter((x) => key(x) !== key(w)), { ...w, Id: crypto.randomUUID?.() ?? String(Date.now()) }]);
	try {
		const ok = await sync(true);
		if (!ok) {
			store.Update('watches', (list) => list.filter((x) => key(x) !== key(w)));
			toast(t('NotifyBlocked'));
		}
		return ok;
	} catch {
		store.Update('watches', (list) => list.filter((x) => key(x) !== key(w)));
		toast(t('Error'));
		return false;
	}
}

export async function removeWatch(w) {
	store.Update('watches', (list) => list.filter((x) => key(x) !== key(w)));
	await sync(false).catch(() => {});
}

export function notificationsSupported() {
	return supported();
}
