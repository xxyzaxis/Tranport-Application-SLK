import { leave } from '../ui/dialog.js';
import { h, icon, toast } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { store } from '../core/store.js';
import { RELEASE_REPO, APP_VERSION } from '../core/version.js';

export function isNative() {
	return !!window.__TAURI_INTERNALS__;
}

function notesView(text) {
	const box = h('div', { class: 'notes' });
	for (const raw of String(text).split(/\r?\n/)) {
		const line = raw.trim();
		if (!line) continue;
		const clean = line.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
		if (/^#{1,6}\s/.test(clean)) box.append(h('b', null, clean.replace(/^#+\s*/, '')));
		else if (/^[-*]\s/.test(clean)) box.append(h('li', null, clean.replace(/^[-*]\s*/, '')));
		else box.append(h('p', null, clean));
	}
	return box;
}

export function openExternal(url) {
	const opener = window.__TAURI__?.opener;
	// Installed apps may open only some addresses. The others are shown, to open in a browser.
	if (opener?.openUrl) return Promise.resolve(opener.openUrl(url)).catch(async () => {
		const { confirmDialog } = await import('../ui/dialog.js');
		if (await confirmDialog({ title: url, ok: t('Copy'), cancel: t('Cancel') })) navigator.clipboard?.writeText(url).then(() => toast(t('Copied')), () => {});
	});
	window.open(url, '_blank', 'noopener');
}

const RELEASES = `https://github.com/${RELEASE_REPO}/releases/download`;

function dialog({ title, sub, notes, primary, onPrimary, onLater = () => {} }) {
	const close = () => {
		removeEventListener('keydown', onKey);
		leave(wrap);
	};
	const onKey = (e) => e.key === 'Escape' && close();
	const list = notesView(notes || '—');
	list.hidden = true;
	const more = h('button', { class: 'whatsnew', type: 'button', 'aria-expanded': 'false', onclick: () => {
		list.hidden = !list.hidden;
		more.setAttribute('aria-expanded', list.hidden ? 'false' : 'true');
	} }, t('WhatsNew'));
	const go = h('button', { class: 'btn w', type: 'button', onclick: async () => {
		go.disabled = true;
		try {
			await onPrimary();
			close();
		} catch {
			go.disabled = false;
			toast(t('Error'));
		}
	} }, icon('check'), primary);
	const wrap = h('div', { class: 'modal', 'data-upd': '1', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onclick: (e) => e.target === wrap && close() },
		h('div', null,
			h('div', { class: 'upd-head' }, h('img', { src: document.querySelector('link[rel=icon]')?.href ?? '/icons/icon.svg?v=4', alt: '', width: 48, height: 48 }), h('div', null, h('h2', null, title), h('div', { class: 'upd-sub' }, sub))),
			go,
			more,
			list,
			h('div', { class: 'upd-actions' }, h('button', { class: 'lnk', type: 'button', onclick: () => {
				onLater();
				close();
			} }, t('UpdateLater'))),
		));
	addEventListener('keydown', onKey);
	document.body.append(wrap);
	go.focus();
}

let busy = false;

async function nativeCheck(manual) {
	const core = window.__TAURI__?.core;
	if (!core?.invoke || busy) return;
	busy = true;
	try {
		if (document.querySelector('.modal[data-upd]')) return;
		const info = await core.invoke('update_check');
		const shell = info.Shell ?? info.Version;
		// Who puts off the new APK still gets the fixes that need none.
		const putOff = () => localStorage.setItem('sp.shelllater', shell);
		if (info.NeedsEngine && info.Platform === 'android' && (manual || !info.Changed || localStorage.getItem('sp.shelllater') !== shell)) {
			return dialog({ onLater: putOff, title: t('UpdateTitle', { v: shell }), sub: t('UpdateAndroidSub'), notes: info.Notes, primary: t('UpdateNow'), onPrimary: () => openExternal(`${RELEASES}/v${shell}/Spoje-Android.apk`) });
		}
		if (info.NeedsEngine && info.Platform === 'windows') {
			return dialog({ title: t('UpdateTitle', { v: shell }), sub: t('UpdateShellSub'), notes: info.Notes, primary: t('UpdateRestart'), onPrimary: async () => {
				toast(t('UpdateDownloading'));
				await core.invoke('update_engine', { version: shell, on: new core.Channel() });
				await core.invoke('update_restart');
			} });
		}
		if (!info.Changed) {
			if (manual) toast(t('UpToDate'));
			return;
		}
		dialog({ title: t('UpdateTitle', { v: info.Version }), sub: t('UpdateOnly', { n: info.Changed }), notes: info.Notes, primary: t('UpdateNow'), onPrimary: async () => {
			const ch = new core.Channel();
			const bar = h('div', { class: 'upd-progress' }, h('i'));
			document.querySelector('.modal .upd-head')?.after(bar);
			ch.onmessage = (m) => { bar.firstChild.style.width = `${m.Total ? Math.round((m.Done / m.Total) * 100) : 0}%`; };
			await core.invoke('update_web', { on: ch });
			location.reload();
		} });
	} catch (e) {
		if (manual) toast(String(e).includes('not-published') ? t('UpdateNotYet') : t('Error'));
	} finally {
		busy = false;
	}
}

function newer(a, b) {
	const p = (v) => String(v).replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
	const x = p(a), y = p(b);
	for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
	return false;
}

async function refreshSite() {
	try {
		for (const k of await caches.keys()) await caches.delete(k);
		await (await navigator.serviceWorker?.getRegistration())?.update();
	} catch {}
	location.reload();
}

function siteBanner(m) {
	if (document.querySelector('.updbar')) return;
	const close = () => bar.remove();
	const bar = h('div', { class: 'updbar', role: 'status' },
		icon('down', 's'),
		h('div', { class: 'main' }, h('b', null, t('UpdateTitle', { v: m.Version })), m.Notes ? h('button', { class: 'lnk', type: 'button', onclick: () => dialog({ title: t('UpdateTitle', { v: m.Version }), sub: '', notes: m.Notes, primary: t('UpdateReload'), onPrimary: refreshSite }) }, t('WhatsNew')) : null),
		h('button', { class: 'btn', type: 'button', onclick: refreshSite }, icon('sync', 's'), t('UpdateReload')),
		h('button', { class: 'ib', type: 'button', 'aria-label': t('UpdateLater'), title: t('UpdateLater'), onclick: close }, icon('close', 's')));
	document.body.append(bar);
}

async function siteCheck(manual) {
	const m = await fetch('/app/files.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null), () => null);
	if (m && newer(m.Version, APP_VERSION)) return siteBanner(m);
	if (manual) toast(m ? t('UpToDate') : t('Error'));
}

export async function checkForUpdate({ manual = false } = {}) {
	if (!isNative()) {
		await siteCheck(manual);
		return;
	}
	const s = store.Get('settings');
	if (!manual && Date.now() - (s.UpdateCheckedAt ?? 0) < 3600 * 1000) return;
	store.Update('settings', (x) => { x.UpdateCheckedAt = Date.now(); });
	await nativeCheck(manual);
}

setInterval(() => document.visibilityState === 'visible' && checkForUpdate(), 6 * 3600 * 1000);
setInterval(() => document.visibilityState === 'visible' && !isNative() && siteCheck(false), 10 * 60 * 1000);
addEventListener('visibilitychange', () => document.visibilityState === 'visible' && !isNative() && siteCheck(false));
