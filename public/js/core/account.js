import { store } from './store.js';
import { lang } from './i18n.js';
import { BASE, adopt, pushNow } from './sync.js';

export class AccountError extends Error {}

const ROUNDS = 600000;

export function account() {
	const s = store.Get('sync');
	return s?.Token ? s : null;
}

export function normEmail(v) {
	return String(v ?? '').trim().toLowerCase();
}

async function derive(email, password) {
	if (!crypto.subtle) throw new AccountError('other');
	const text = new TextEncoder();
	const key = await crypto.subtle.importKey('raw', text.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
	const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: text.encode(`spoje:${normEmail(email)}`), iterations: ROUNDS }, key, 256);
	return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function deviceName() {
	const ua = navigator.userAgent;
	if (window.__TAURI_INTERNALS__) return /android/i.test(ua) ? 'Spoje, Android' : 'Spoje, Windows';
	const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Web';
	const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
	return [browser, os].filter(Boolean).join(', ');
}

// The language, theme and color of the last device used: emails are sent in them.
function look() {
	const s = store.Get('settings');
	return `${s.Theme || 'system'} ${s.Accent || 'blue'}`;
}

let told = '';
store.On('settings', () => {
	if (!account()) return;
	const now = `${lang()} ${look()}`;
	told ||= now;
	if (now === told) return;
	told = now;
	setTimeout(() => refresh().catch(() => {}), 1500);
});

async function call(op, body = {}, auth = true) {
	const token = auth ? account()?.Token : '';
	let res;
	try {
		res = await fetch(`${BASE}/account/${op}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ ...body, Lang: lang(), Look: look() }), signal: AbortSignal.timeout?.(20000) });
	} catch {
		throw new AccountError('network');
	}
	const out = await res.json().catch(() => ({}));
	if (res.ok) return out;
	if (out.Error === 'signed-out' && token) store.Set('sync', null);
	throw new AccountError(out.Error ?? 'other');
}

// show: a new recovery code has to be seen before syncing starts, because that may reload the page.
async function enter(r, show = null) {
	if (r.Recovery && show) await show(r.Recovery);
	await adopt({ Token: r.Token, Email: r.Email });
	await refresh().catch(() => {});
	return r;
}

export async function signUp(email, password) {
	const r = await call('signup', { Email: normEmail(email), Pass: await derive(email, password), Device: deviceName() }, false);
	store.Set('sync', { Token: r.Token, Email: r.Email, At: 0 });
	await pushNow().catch(() => {});
	return r;
}

export async function signIn(email, password, code = '') {
	return enter(await call('login', { Email: normEmail(email), Pass: await derive(email, password), Code: code, Device: deviceName() }, false));
}

export async function resetWithCode(email, recovery, password, show) {
	return enter(await call('reset', { Email: normEmail(email), Recovery: recovery, Pass: await derive(email, password), Device: deviceName() }, false), show);
}

export async function resetWithLink(ticket, email, password, code = '', show = null) {
	return enter(await call('reset', { Ticket: ticket, Pass: await derive(email, password), Code: code, Device: deviceName() }, false), show);
}

export const pairNew = () => call('pair-new');
export const pairState = (code) => call('pair-state', { Code: code });
export const signInWithCode = async (code) => enter(await call('pair-use', { Code: code, Device: deviceName() }, false));

export const forgot = (email) => call('forgot', { Email: normEmail(email) }, false);
export const verify = (ticket) => call('verify', { Ticket: ticket }, false);
export const sendVerify = () => call('verify-send');
export const exportData = () => call('export');
export const revoke = (id) => call('revoke', { Id: id });
export const startTotp = () => call('totp-start');
export const enableTotp = (code) => call('totp-on', { Code: code });

const proven = async (op, password, code, more = {}) => call(op, { Old: await derive(account().Email, password), Code: code, ...more });
export const disableTotp = (password, code) => proven('totp-off', password, code);
export const newRecovery = (password, code) => proven('recovery', password, code);
export const changePassword = async (password, code, next) => proven('password', password, code, { Pass: await derive(account().Email, next) });

export async function removeAccount(password, code) {
	await proven('delete', password, code);
	store.Set('sync', null);
}

export async function signOut() {
	await call('logout').catch(() => {});
	store.Set('sync', null);
}

export async function refresh() {
	if (!account()) return null;
	const me = await call('me');
	const s = account();
	if (s && (s.Role ?? '') !== (me.Role ?? '')) store.Set('sync', { ...s, Role: me.Role ?? '' });
	return me;
}
