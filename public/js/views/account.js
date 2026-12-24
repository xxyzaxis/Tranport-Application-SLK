import { h, icon, patch, toast } from '../core/dom.js';
import { t, lang } from '../core/i18n.js';
import { store } from '../core/store.js';
import { SITE } from '../core/sync.js';
import { topBar, section } from '../ui/components.js';
import * as acc from '../core/account.js';
import { openExternal } from './update.js';
import { qrInto, scanQr } from './sync.js';
import { syncOptions } from './syncopts.js';

export const policyUrl = () => {
	const s = store.Get('settings');
	return `${SITE}/privacy/?lang=${lang()}&look=${s.Theme || 'system'}+${s.Accent || 'blue'}`;
};

function say(e) {
	const key = `E_${e?.message}`;
	const text = e instanceof acc.AccountError ? t(key) : key;
	return text === key ? t('E_other') : text;
}

function field(label, props) {
	const input = h('input', { class: 'acc-in', autocapitalize: 'off', spellcheck: 'false', ...props });
	return { input, el: h('label', { class: 'acc-f' }, h('span', null, label), input) };
}

const mail = (value = '') => field(t('A_Email'), { type: 'email', name: 'email', autocomplete: 'username', inputmode: 'email', value });
const pass = (label, fresh) => field(label, { type: 'password', name: fresh ? 'new-password' : 'password', autocomplete: fresh ? 'new-password' : 'current-password', placeholder: fresh ? t('A_PwHint') : '' });
const digits = () => field(t('A_Digits'), { type: 'text', name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7 });

function form(kids, label, run) {
	const error = h('div', { class: 'acc-e', role: 'alert', hidden: true });
	const button = h('button', { class: 'btn w', type: 'submit' }, label);
	return h('form', { class: 'sync-box', novalidate: true, onsubmit: async (e) => {
		e.preventDefault();
		if (button.disabled) return;
		error.hidden = true;
		button.disabled = true;
		try {
			await run();
		} catch (x) {
			error.textContent = say(x);
			error.hidden = false;
		}
		button.disabled = false;
	} }, ...kids.filter(Boolean), error, button);
}

function strong(v) {
	if (v.length < 10) throw new acc.AccountError('short');
	return v;
}

function showRecovery(el, code, next) {
	patch(el, section(t('A_SaveRecovery'), h('div', { class: 'sync-box' },
		h('p', { class: 'muted acc-s' }, t('A_RecoverySub')),
		h('div', { class: 'sync-code' }, code),
		h('div', { class: 'sync-actions' },
			h('button', { class: 'btn alt', type: 'button', onclick: () => navigator.clipboard?.writeText(code).then(() => toast(t('Copied'))) }, icon('copy'), t('Copy')),
			h('button', { class: 'btn', type: 'button', onclick: next }, t('A_SavedIt'))))));
}

const CODE = /^[a-z0-9]{6}$/;

// The new device: scans or types the code that a signed-in device shows. A code from a link is only
// filled in, because a link from someone else must not sign anyone in by itself.
function codeForm(box, done, back, code = '') {
	const c = field(t('A_PairCode'), { type: 'text', autocomplete: 'one-time-code', maxlength: 7, class: 'acc-in paircode', value: code });
	const cam = h('div');
	const use = async (value) => {
		const v = String(value).toLowerCase().replace(/[^a-z0-9]/g, '');
		if (!CODE.test(v)) throw new acc.AccountError('pair-gone');
		await acc.signInWithCode(v);
		toast(t('SyncOn'));
		done();
	};
	patch(box, h('p', { class: 'muted acc-s' }, t('P_ShowSub')),
		'BarcodeDetector' in window && navigator.mediaDevices ? h('button', { class: 'btn alt w', type: 'button', style: { marginBottom: '12px' }, onclick: () => scanQr(cam, (v) => /sync\/join\/([a-z0-9]{6})/i.exec(v)?.[1], use) }, icon('qr'), t('SyncScan')) : null,
		cam, form([c.el], t('A_SignIn'), () => use(c.input.value)),
		h('div', { class: 'acc-more' }, h('button', { class: 'lnk', type: 'button', onclick: back }, t('Back'))));
	c.input.focus();
}

// The signed-in device: shows the QR code and the code for the new one.
export function mountPair(el, ctx) {
	const box = h('div');
	let left = false;
	patch(el, topBar({ title: t('P_Add'), back: ctx.back }), box);
	const start = async () => {
		patch(box, h('div', { class: 'empty' }, t('Loading')));
		let r;
		try {
			r = await acc.pairNew();
		} catch (e) {
			return patch(box, h('div', { class: 'acc-e', role: 'alert' }, say(e)), h('button', { class: 'btn w', type: 'button', onclick: start }, t('Retry')));
		}
		const qr = h('div', { class: 'sync-qr', 'aria-label': 'QR' });
		qrInto(qr, `${SITE}/#sync/join/${r.Code}`);
		patch(box, h('div', { class: 'sync-box pairbox' }, h('p', { class: 'muted acc-s' }, t('P_Page')), qr, h('div', { class: 'sync-code' }, r.Code.toUpperCase())));
		const end = Date.now() + r.Seconds * 1000;
		while (!left && Date.now() < end) {
			await new Promise((ok) => setTimeout(ok, 2500));
			if (left) return;
			const s = await acc.pairState(r.Code).catch((e) => (e.message === 'pair-gone' ? null : { Device: '' }));
			if (!s) break;
			if (s.Device) {
				toast(`${t('P_Done')}: ${s.Device}`);
				return ctx.go('sync', { replace: true });
			}
		}
		if (!left) patch(box, h('p', { class: 'muted acc-s' }, t('P_Over')), h('button', { class: 'btn w', type: 'button', onclick: start }, t('P_New')));
	};
	start();
	return () => { left = true; };
}

export function accountForm(ctx, busy = () => {}, code = '') {
	const box = h('div');
	let mode = sessionStorage.getItem('sp.accmode') ?? 'in';
	sessionStorage.removeItem('sp.accmode');
	let email = '';
	const open = () => {
		busy(false);
		ctx.go('sync', { replace: true });
	};

	const draw = () => {
		const e = mail(email);
		e.input.addEventListener('input', () => { email = e.input.value; });
		const tabs = h('div', { class: 'seg sm', role: 'group' }, [['in', 'A_SignIn'], ['up', 'A_SignUp']].map(([id, label]) => h('button', { type: 'button', 'aria-pressed': mode === id ? 'true' : 'false', onclick: () => { mode = id; draw(); } }, t(label))));
		if (mode === 'up') {
			const p = pass(t('A_Password'), true);
			return patch(box, tabs, form([e.el, p.el,
				h('p', { class: 'muted acc-s' }, t('A_Stored'), ' ', h('button', { class: 'lnk', type: 'button', onclick: () => openExternal(policyUrl()) }, t('A_Policy')))],
			t('A_SignUp'), async () => {
				const value = strong(p.input.value);
				busy(true);
				const r = await acc.signUp(e.input.value, value);
				showRecovery(box, r.Recovery, open);
			}));
		}
		if (mode === 'forgot') {
			const r = field(t('A_Recovery'), { type: 'text', autocomplete: 'off' });
			const p = pass(t('A_NewPw'), true);
			return patch(box, form([h('p', { class: 'muted acc-s' }, t('A_ForgotSub')), e.el, r.el, p.el], t('A_SetPw'), async () => {
				const value = strong(p.input.value);
				busy(true);
				await acc.resetWithCode(e.input.value, r.input.value, value, (made) => new Promise((ok) => showRecovery(box, made, ok)));
				open();
			}), h('div', { class: 'acc-more' },
				h('button', { class: 'lnk', type: 'button', onclick: () => acc.forgot(e.input.value).then(() => toast(t('A_MailMaybe')), (x) => toast(say(x))) }, t('A_MailLink')),
				h('button', { class: 'lnk', type: 'button', onclick: () => { mode = 'in'; draw(); } }, t('Back'))));
		}
		const p = pass(t('A_Password'), false);
		const c = digits();
		c.el.hidden = true;
		patch(box, tabs, form([e.el, p.el, c.el], t('A_SignIn'), async () => {
			try {
				await acc.signIn(e.input.value, p.input.value, c.input.value);
			} catch (x) {
				if (x.message !== 'code') throw x;
				c.el.hidden = false;
				c.input.focus();
				return;
			}
			toast(t('SyncOn'));
			open();
		}), h('div', { class: 'acc-or' }, h('button', { class: 'btn alt w', type: 'button', onclick: () => codeForm(box, open, draw) }, icon('qr'), t('P_Show'))), h('div', { class: 'acc-more' }, h('button', { class: 'lnk', type: 'button', onclick: () => { mode = 'forgot'; draw(); } }, t('A_Forgot'))));
	};
	if (code) codeForm(box, open, draw, code.toUpperCase());
	else draw();
	return box;
}

export function mountLink(el, args, ctx) {
	const [kind, ticket, email = ''] = args;
	const box = h('div');
	patch(el, topBar({ title: t(kind === 'verify' ? 'A_Verify' : 'A_SetPw'), back: ctx.back }), box);
	const done = () => ctx.go('sync', { replace: true });
	history.replaceState(history.state, '', '#sync/');
	if (kind === 'verify') {
		acc.verify(ticket).then(() => {
			toast(t('A_Verified'));
			done();
		}, (e) => patch(box, h('div', { class: 'acc-e', role: 'alert' }, say(e))));
		return () => {};
	}
	const e = mail(email);
	e.input.readOnly = true;
	const p = pass(t('A_NewPw'), true);
	const c = digits();
	c.el.hidden = true;
	patch(box, form([e.el, p.el, c.el], t('A_SetPw'), async () => {
		try {
			await acc.resetWithLink(ticket, email, strong(p.input.value), c.input.value, (made) => new Promise((ok) => showRecovery(box, made, ok)));
		} catch (x) {
			if (x.message !== 'code') throw x;
			c.el.hidden = false;
			c.input.focus();
			return;
		}
		done();
	}));
	return () => {};
}

export function mountAccount(el, ctx) {
	let me = null;
	let open = '';
	let gone = false;
	const body = h('div');
	const options = syncOptions();
	patch(el, topBar({ title: t('Sync'), back: ctx.back }), body);
	const when = (ms) => new Date(ms).toLocaleDateString(lang(), { day: 'numeric', month: 'short', year: 'numeric' });
	const set = (x) => {
		me = { ...me, ...x };
		draw();
	};
	const done = (x) => {
		open = '';
		set(x);
		toast(t('A_Done'));
	};
	const toggle = (id) => {
		open = open === id ? '' : id;
		draw();
	};
	const proof = (label, run, extra = null) => {
		const p = pass(t('A_OldPw'), false);
		const c = me.Totp ? digits() : null;
		return form([h('input', { type: 'email', autocomplete: 'username', value: me.Email, hidden: true }), p.el, extra?.el, c?.el], label, () => run(p.input.value, c?.input.value ?? '', extra?.input.value ?? ''));
	};
	const row = (id, ic, title, sub, panel) => h('div', { class: 'acc-row' },
		h('button', { class: 'row', type: 'button', 'aria-expanded': open === id ? 'true' : 'false', onclick: () => toggle(id) }, icon(ic), h('div', { class: 'main' }, h('span', { class: 't1' }, title), sub ? h('span', { class: 't2' }, sub) : null), icon(open === id ? 'down' : 'chev', 's')),
		open === id ? panel() : null);

	function twoOn() {
		const box = h('div', { class: 'sync-box' });
		acc.startTotp().then((r) => {
			const qr = h('div', { class: 'sync-qr' });
			qrInto(qr, r.Uri);
			const c = digits();
			patch(box, h('p', { class: 'muted acc-s' }, t('A_Scan')), qr, h('div', { class: 'acc-key' }, r.Key.match(/.{4}/g).join(' ')), form([c.el], t('A_TurnOn'), async () => done(await acc.enableTotp(c.input.value))));
		}, (e) => toast(say(e)));
		return box;
	}

	async function save() {
		const blob = new Blob([JSON.stringify(await acc.exportData(), null, 2)], { type: 'application/json' });
		const a = h('a', { href: URL.createObjectURL(blob), download: 'spoje-data.json' });
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 10000);
	}

	function draw() {
		if (gone) return;
		if (!me) return patch(body, h('div', { class: 'empty' }, t('Loading')));
		patch(body,
			h('div', { class: 'acc-me' }, icon('check'), h('div', null, h('b', null, me.Email), h('div', { class: 'muted' }, `${t('SyncOn')} · ${t(me.Verified ? 'A_Verified' : 'A_NotVerified')}`)),
				me.Verified ? null : h('button', { class: 'btn alt sm', type: 'button', onclick: () => acc.sendVerify().then((r) => toast(t(r.Sent ? 'A_VerifySent' : 'A_VerifyNo')), (e) => toast(say(e))) }, t('A_Verify'))),
			options.el,
			row('two', 'shield', t('A_Two'), `${me.Totp ? '✓ ' : ''}${t('A_TwoSub')}`, () => (me.Totp ? proof(t('A_TurnOff'), async (p, c) => done(await acc.disableTotp(p, c))) : twoOn())),
			row('pw', 'lock', t('A_ChangePw'), '', () => proof(t('A_ChangePw'), async (p, c, n) => done(await acc.changePassword(p, c, strong(n))), pass(t('A_NewPw'), true))),
			row('rec', 'history', t('A_NewRecovery'), '', () => {
				const box = h('div');
				box.append(proof(t('A_NewRecovery'), async (p, c) => showRecovery(box, (await acc.newRecovery(p, c)).Recovery, () => toggle('rec'))));
				return box;
			}),
			section(t('A_Devices'), h('div', null, h('button', { class: 'row', type: 'button', onclick: () => ctx.go('sync/add') }, icon('qr'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('P_Add')), h('span', { class: 't2' }, t('P_AddSub'))), icon('chev', 's')), [...me.Sessions].sort((a, b) => b.Seen - a.Seen).map((s) => h('div', { class: 'sw-row' }, h('div', { class: 'main' }, h('span', { class: 't1' }, s.Device), h('span', { class: 't2' }, s.Id === me.Device ? t('A_This') : when(s.Seen))),
				s.Id === me.Device ? null : h('button', { class: 'btn alt sm', type: 'button', onclick: () => acc.revoke(s.Id).then(set, (e) => toast(say(e))) }, t('A_SignOut')))))),
			h('button', { class: 'row', type: 'button', onclick: () => save().catch((e) => toast(say(e))) }, icon('download'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('A_Export')))),
			h('button', { class: 'row', type: 'button', onclick: () => openExternal(policyUrl()) }, icon('info'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('A_Policy')))),
			row('del', 'trash', t('A_Delete'), t('A_DeleteSub'), () => proof(t('A_Delete'), async (p, c) => {
				gone = true;
				try {
					await acc.removeAccount(p, c);
				} catch (e) {
					gone = false;
					throw e;
				}
				ctx.go('sync', { replace: true });
			})),
			h('button', { class: 'btn alt w', type: 'button', style: { marginTop: '16px' }, onclick: async () => {
				gone = true;
				await acc.signOut();
				ctx.go('sync', { replace: true });
			} }, t('A_SignOut')));
	}

	const off = store.On('sync', (s) => {
		if (s?.Token || gone) return;
		gone = true;
		toast(t('E_signed-out'));
		ctx.go('sync', { replace: true });
	});
	draw();
	acc.refresh().then((x) => x && set(x), (e) => !gone && patch(body, h('div', { class: 'acc-e', role: 'alert' }, say(e))));
	return () => {
		gone = true;
		off();
		options.stop();
	};
}
