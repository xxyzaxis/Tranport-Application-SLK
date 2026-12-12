import { h, icon, toast } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { store } from '../core/store.js';
import { RELEASE_REPO } from '../core/version.js';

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

function openExternal(url) {
	const opener = window.__TAURI__?.opener;
	if (opener?.openUrl) return opener.openUrl(url);
	window.open(url, '_blank', 'noopener');
}

const RELEASES = `https://github.com/${RELEASE_REPO}/releases/download`;

function dialog({ title, sub, notes, primary, onPrimary }) {
	const close = () => {
		removeEventListener('keydown', onKey);
		wrap.remove();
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
	const wrap = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onclick: (e) => e.target === wrap && close() },
		h('div', null,
			h('div', { class: 'upd-head' }, h('img', { src: '/icons/icon.svg', alt: '', width: 48, height: 48 }), h('div', null, h('h2', null, title), h('div', { class: 'upd-sub' }, sub))),
			go,
			more,
			list,
			h('div', { class: 'upd-actions' }, h('button', { class: 'lnk', type: 'button', onclick: close }, t('UpdateLater'))),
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
		const info = await core.invoke('update_check');
		if (!info.Newer && !info.Changed && !info.NeedsEngine) {
			if (manual) toast(t('UpToDate'));
			return;
		}
		const title = t('UpdateReady', { v: info.Version });
		if (info.NeedsEngine && info.Platform === 'android') {
			return dialog({ title: t('UpdateTitle', { v: info.Version }), sub: t('UpdateAndroidSub'), notes: info.Notes, primary: t('UpdateNow'), onPrimary: () => openExternal(`${RELEASES}/v${info.Version}/Spoje-Android.apk`) });
		}
		if (info.NeedsEngine) {
			if (info.Platform !== 'windows') return;
			if (manual) toast(t('UpdateDownloading'));
			await core.invoke('update_engine', { version: info.Version, on: new core.Channel() });
			return dialog({ title, sub: t('UpdateEngineReady'), notes: info.Notes, primary: t('UpdateRestart'), onPrimary: () => core.invoke('update_restart') });
		}
		if (manual) toast(t('UpdateDownloading'));
		const r = await core.invoke('update_web', { on: new core.Channel() });
		dialog({ title, sub: t('UpdateFiles', { n: r.Changed }), notes: info.Notes, primary: t('UpdateApply'), onPrimary: async () => {
			await core.invoke('update_activate');
			location.reload();
		} });
	} catch (e) {
		if (manual) toast(String(e).includes('not-published') ? t('UpdateNotYet') : t('Error'));
	} finally {
		busy = false;
	}
}

export async function checkForUpdate({ manual = false } = {}) {
	if (!isNative()) {
		if (manual) toast(t('UpToDate'));
		return;
	}
	const s = store.Get('settings');
	if (!manual && Date.now() - (s.UpdateCheckedAt ?? 0) < 3600 * 1000) return;
	store.Update('settings', (x) => { x.UpdateCheckedAt = Date.now(); });
	await nativeCheck(manual);
}

setInterval(() => document.visibilityState === 'visible' && checkForUpdate(), 6 * 3600 * 1000);
