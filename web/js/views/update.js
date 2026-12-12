import { h, icon, toast } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { store } from '../core/store.js';
import { APP_VERSION, RELEASE_REPO } from '../core/version.js';

export function isNative() {
	return !!window.__TAURI_INTERNALS__;
}

function parts(v) {
	return String(v ?? '').replace(/^v/i, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
}

export function newer(a, b) {
	const x = parts(a), y = parts(b);
	for (let i = 0; i < Math.max(x.length, y.length); i++) {
		if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
	}
	return false;
}

async function latest() {
	const res = await fetch(`https://api.github.com/repos/${RELEASE_REPO}/releases/latest`, { headers: { accept: 'application/vnd.github+json' } });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	const r = await res.json();
	return { Version: String(r.tag_name ?? '').replace(/^v/i, ''), Notes: r.body ?? '', Url: r.html_url, Assets: (r.assets ?? []).map((a) => ({ Name: a.name, Url: a.browser_download_url })) };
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

async function downloadUrl(rel) {
	if (/Android/i.test(navigator.userAgent)) {
		const variant = await fetch('/variant.txt').then((r) => (r.ok ? r.text() : ''), () => '');
		const name = `Spoje-android-${/^(light|dark|blue|indigo)$/.test(variant.trim()) ? variant.trim() : 'light'}.apk`;
		return rel.Assets.find((a) => a.Name === name)?.Url ?? rel.Url;
	}
	return rel.Assets.find((a) => a.Name === 'Spoje-Setup.exe')?.Url ?? rel.Url;
}

export function showUpdate(rel) {
	const close = () => {
		removeEventListener('keydown', onKey);
		wrap.remove();
	};
	const onKey = (e) => e.key === 'Escape' && close();
	const notes = notesView(rel.Notes || '—');
	notes.hidden = true;
	const more = h('button', { class: 'whatsnew', type: 'button', 'aria-expanded': 'false', onclick: () => {
		notes.hidden = !notes.hidden;
		more.setAttribute('aria-expanded', notes.hidden ? 'false' : 'true');
	} }, t('WhatsNew'));
	const wrap = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('UpdateTitle', { v: rel.Version }), onclick: (e) => e.target === wrap && close() },
		h('div', null,
			h('div', { class: 'upd-head' }, h('img', { src: '/icons/icon.svg', alt: '', width: 48, height: 48 }), h('div', null, h('h2', null, t('UpdateTitle', { v: rel.Version })), h('div', { class: 'upd-sub' }, t('UpdateSub', { v: APP_VERSION })))),
			h('button', { class: 'btn', type: 'button', onclick: async () => {
				openExternal(await downloadUrl(rel));
				close();
			} }, icon('down'), t('UpdateNow')),
			more,
			notes,
			h('div', { class: 'upd-actions' },
				h('button', { class: 'lnk', type: 'button', onclick: close }, t('UpdateLater')),
				h('button', { class: 'lnk', type: 'button', onclick: () => {
					store.Update('settings', (s) => { s.SkipVersion = rel.Version; });
					close();
				} }, t('UpdateSkip')),
			),
		));
	addEventListener('keydown', onKey);
	document.body.append(wrap);
	wrap.querySelector('.btn').focus();
}

export async function checkForUpdate({ manual = false } = {}) {
	if (!isNative() && !manual) return;
	const s = store.Get('settings');
	if (!manual && Date.now() - (s.UpdateCheckedAt ?? 0) < 12 * 3600 * 1000) return;
	store.Update('settings', (x) => { x.UpdateCheckedAt = Date.now(); });
	let rel;
	try {
		rel = await latest();
	} catch {
		if (manual) toast(t('Error'));
		return;
	}
	if (!rel.Version || !newer(rel.Version, APP_VERSION)) {
		if (manual) toast(t('UpToDate'));
		return;
	}
	if (!manual && s.SkipVersion === rel.Version) return;
	showUpdate(rel);
}
