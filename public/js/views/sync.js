import { h, icon, patch, toast } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { topBar, section, note } from '../ui/components.js';
import { mountAccount, mountLink, mountPair, accountForm } from './account.js';
import { confirmDialog } from '../ui/dialog.js';
import { syncOptions, toggle } from './syncopts.js';
import { store } from '../core/store.js';
import { createSync, joinSync, stopSync, deleteSync, syncState, formatCode, syncLink, parseCode, setPassword } from '../core/sync.js';

let qrLib = null;

function loadQr() {
	qrLib ??= new Promise((resolve, reject) => {
		const s = document.createElement('script');
		s.src = '/vendor/qrcode.js';
		s.onload = () => resolve(window.qrcode);
		s.onerror = reject;
		document.head.append(s);
	});
	return qrLib;
}

export async function qrInto(el, text) {
	const qrcode = await loadQr().catch(() => null);
	if (!qrcode) return;
	const q = qrcode(0, 'M');
	q.addData(text);
	q.make();
	el.innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

// Reads QR codes from the camera until find() accepts one. Returns a function that stops the camera.
export async function scanQr(box, find, found) {
	let stream;
	try {
		stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
	} catch {
		toast(t('SyncFail'));
		return () => {};
	}
	const video = h('video', { class: 'sync-cam', autoplay: true, playsinline: true, muted: true });
	video.srcObject = stream;
	patch(box, video);
	const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
	let timer = 0;
	const stop = () => {
		clearInterval(timer);
		stream.getTracks().forEach((x) => x.stop());
		patch(box);
	};
	timer = setInterval(async () => {
		if (!box.isConnected) return stop();
		const codes = await detector.detect(video).catch(() => []);
		const hit = codes.map((c) => find(c.rawValue)).find(Boolean);
		if (!hit) return;
		stop();
		Promise.resolve(found(hit)).catch((e) => toast(t(`E_${e.message}`)));
	}, 400);
	return stop;
}

export function mount(el, args, ctx) {
	if (args[0] === 'reset' || args[0] === 'verify') return mountLink(el, args, ctx);
	const code = args[0] === 'join' && /^[a-z0-9]{6}$/i.test(args[1] ?? '') ? args[1] : '';
	if (syncState()?.Token) return args[0] === 'add' ? mountPair(el, ctx) : mountAccount(el, ctx);
	if (args[0] === 'join' || args[0] === 'add') {
		history.replaceState(history.state, '', '#sync');
		sessionStorage.setItem('sp.syncway', 'account');
		args = [];
	}
	let way = args[0] ? 'code' : sessionStorage.getItem('sp.syncway') ?? 'account';
	let form = null;
	let busy = false;
	let stream = null;
	let scanTimer = 0;
	let options = null;
	let keep = true;

	const stopScan = () => {
		clearInterval(scanTimer);
		stream?.getTracks().forEach((x) => x.stop());
		stream = null;
	};

	let rekeying = false;
	// A sync link only fills in the form: joining shares your favorites and history with everyone
	// who has the code, so it always needs a tap (a link from someone else must not join silently).
	const fromLink = args[0] ? parseCode(decodeURIComponent(args.join('/'))) : null;
	let typed = fromLink?.Code ? (fromLink.Claim ? decodeURIComponent(args.join('/')) : formatCode(fromLink.Code)) : '';
	let typedPw = fromLink?.Key ?? '';
	const join = async (value, password = '') => {
		if (busy) return;
		busy = true;
		try {
			await joinSync(value, password, keep);
			toast(t('SyncOn'));
			stopScan();
			ctx.go('sync', { replace: true });
		} catch (e) {
			toast(e.message === 'not-found' ? t('SyncBad') : e.message === 'protected' ? t('SyncNeedsPw') : e.message === 'taken' ? t('SyncTaken') : e.message === 'closed' ? t('E_closed') : t('SyncFail'));
		} finally {
			busy = false;
			draw();
		}
	};

	const scan = async (box) => {
		try {
			stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
		} catch {
			return toast(t('SyncFail'));
		}
		const video = h('video', { class: 'sync-cam', autoplay: true, playsinline: true, muted: true });
		video.srcObject = stream;
		patch(box, video);
		const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
		scanTimer = setInterval(async () => {
			const codes = await detector.detect(video).catch(() => []);
			const hit = codes.map((c) => c.rawValue).find((v) => parseCode(v).Code);
			if (hit) join(hit);
		}, 400);
	};

	function draw() {
		const st = syncState();
		if (!st?.Code) {
			options?.stop();
			options = null;
		}
		if (st?.Code) {
			options ??= syncOptions();
			const qr = h('div', { class: 'sync-qr', 'aria-label': 'QR' });
			qrInto(qr, syncLink(st.Code, st.Key));
			const wordy = st.Key && /^[a-z0-9]+(-[a-z0-9]+){2,}$/.test(st.Key);
			if (st.Key && !wordy && !rekeying) {
				rekeying = true;
				setPassword().then(draw, () => {});
			}
			patch(el,
				topBar({ title: t('Sync'), back: ctx.back }),
				section(t('SyncCode'), h('div', { class: 'sync-box' },
					h('div', { class: 'sync-code', 'aria-label': t('SyncCode') }, formatCode(st.Code)),
					wordy ? h('div', { class: 'sync-pass' }, h('span', null, t('SyncPassword')), h('b', null, st.Key), h('button', { class: 'chip', type: 'button', onclick: () => navigator.clipboard?.writeText(st.Key).then(() => toast(t('Copied'))) }, icon('copy', 's'))) : null,
					qr,
					h('div', { class: 'sync-actions' },
						h('button', { class: 'btn', onclick: () => navigator.clipboard?.writeText(st.Key ? syncLink(st.Code, st.Key) : formatCode(st.Code)).then(() => toast(t('Copied'))) }, icon('copy'), t('Copy')),
						h('button', { class: 'btn', onclick: () => { stopSync(); draw(); } }, t('SyncStop')),
					),
				)),
				st.Key ? note(t('SyncProtectedPw')) : null,
				note(t('SyncCode'), t('SyncWarn'), 'warn'),
				options.el,
				h('button', { class: 'row', type: 'button', onclick: async () => {
					if (!await confirmDialog({ title: t('SY_DeleteAsk'), text: t('SY_DeleteSub'), ok: t('SY_Delete'), cancel: t('Cancel'), danger: true })) return;
					await deleteSync().then(draw, () => toast(t('SyncFail')));
				} }, icon('trash'), h('div', { class: 'main' }, h('span', { class: 't1' }, t('SY_Delete')), h('span', { class: 't2' }, t('SY_DeleteSub')))),
			);
			return;
		}
		const pick = (w) => {
			way = w;
			sessionStorage.setItem('sp.syncway', w);
			draw();
		};
		const choice = h('div', { class: 'seg', role: 'group', style: { marginBottom: '12px' } }, [['account', 'A_Account'], ['code', 'A_Code']].map(([id, label]) => h('button', { type: 'button', 'aria-pressed': way === id ? 'true' : 'false', onclick: () => pick(id) }, t(label))));
		if (way === 'account') {
			form ??= accountForm(ctx, (on) => { choice.hidden = on; }, code);
			return patch(el, topBar({ title: t('Sync'), back: ctx.back }), h('p', { class: 'muted', style: { margin: '0 0 12px' } }, t('A_Choose')), choice, form);
		}
		const input = h('input', { class: 'sync-input', type: 'text', inputmode: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: t('SyncExample', { code: 'modry-vlak-tichy-kos-27' }), 'aria-label': t('SyncEnter'), value: typed, oninput: (e) => { typed = e.target.value; } });
		const pass = h('input', { class: 'sync-input', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: t('SyncPasswordHint'), 'aria-label': t('SyncPassword'), value: typedPw, oninput: (e) => { typedPw = e.target.value; } });
		const camBox = h('div');
		patch(el,
			topBar({ title: t('Sync'), back: ctx.back }),
			h('p', { class: 'muted', style: { margin: '0 0 12px' } }, t('SyncSub')),
			choice,
			section(t('SyncUse'), h('div', { class: 'sync-box' },
				input,
				pass,
				toggle('SY_Keep', 'SY_KeepSub', keep, (v) => { keep = v; }),
				h('div', { class: 'sync-actions' },
					h('button', { class: 'btn w', disabled: busy ? true : null, onclick: () => join(input.value, pass.value) }, t('Continue')),
					'BarcodeDetector' in window && navigator.mediaDevices ? h('button', { class: 'btn', onclick: () => scan(camBox) }, t('SyncScan')) : null,
				),
				camBox,
			)),
			section(t('SyncCreate'), h('div', { class: 'sync-box' },
				h('button', { class: 'btn w', disabled: busy ? true : null, onclick: async () => {
					busy = true;
					draw();
					try {
						await createSync();
						toast(t('SyncOn'));
					} catch (e) {
						toast(t(e.message === 'closed' ? 'E_closed' : 'SyncFail'));
					}
					busy = false;
					draw();
				} }, t('SyncCreate')),
			)),
			note(t('SyncCode'), t('SyncWarn'), 'warn'),
		);
		if (args[0]) input.focus();
	}

	draw();
	// The code can disappear while this page is open: deleted on another device.
	const off = store.On('sync', (v) => !v && options && draw());
	return () => {
		stopScan();
		off();
		options?.stop();
	};
}
