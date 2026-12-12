import { h, icon, patch, toast } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { topBar, section, note } from '../ui/components.js';
import { createSync, joinSync, stopSync, syncState, formatCode, syncLink, cleanCode } from '../core/sync.js';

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

async function qrInto(el, text) {
	const qrcode = await loadQr().catch(() => null);
	if (!qrcode) return;
	const q = qrcode(0, 'M');
	q.addData(text);
	q.make();
	el.innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

export function mount(el, args, ctx) {
	let busy = false;
	let stream = null;
	let scanTimer = 0;

	const stopScan = () => {
		clearInterval(scanTimer);
		stream?.getTracks().forEach((x) => x.stop());
		stream = null;
	};

	const join = async (value) => {
		if (busy) return;
		busy = true;
		try {
			await joinSync(value);
			toast(t('SyncOn'));
			stopScan();
			ctx.go('sync', { replace: true });
		} catch (e) {
			toast(e.message === 'not-found' ? t('SyncBad') : t('SyncFail'));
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
			const hit = codes.map((c) => cleanCode(c.rawValue)).find((c) => c.length === 16);
			if (hit) join(hit);
		}, 400);
	};

	function draw() {
		const st = syncState();
		if (st?.Code) {
			const qr = h('div', { class: 'sync-qr', 'aria-label': 'QR' });
			qrInto(qr, syncLink(st.Code));
			patch(el,
				topBar({ title: t('Sync'), back: ctx.back }),
				section(t('SyncCode'), h('div', { class: 'sync-box' },
					h('div', { class: 'sync-code', 'aria-label': t('SyncCode') }, formatCode(st.Code)),
					qr,
					h('div', { class: 'sync-actions' },
						h('button', { class: 'btn', onclick: () => navigator.clipboard?.writeText(formatCode(st.Code)).then(() => toast(t('Copied'))) }, icon('copy'), t('Copy')),
						h('button', { class: 'btn', onclick: () => { stopSync(); draw(); } }, t('SyncStop')),
					),
				)),
				note(t('SyncOn'), t('SyncWarn'), 'warn'),
			);
			return;
		}
		const input = h('input', { class: 'sync-input', type: 'text', inputmode: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'XXXX-XXXX-XXXX-XXXX', 'aria-label': t('SyncEnter'), value: args[0] ? formatCode(cleanCode(args[0])) : '' });
		const camBox = h('div');
		patch(el,
			topBar({ title: t('Sync'), back: ctx.back }),
			h('p', { class: 'muted', style: { margin: '0 0 12px' } }, t('SyncSub')),
			section(t('SyncUse'), h('div', { class: 'sync-box' },
				input,
				h('div', { class: 'sync-actions' },
					h('button', { class: 'btn w', disabled: busy ? true : null, onclick: () => join(input.value) }, t('Continue')),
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
					} catch {
						toast(t('SyncFail'));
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
	return stopScan;
}
