import { h, icon, patch } from '../core/dom.js';
import { lang, locale, t } from '../core/i18n.js';
import { trip, spokenHints } from '../core/ask.js';
import { SURE } from '../core/names.js';
import { city } from '../core/catalog.js';
import { logDebug } from '../core/api.js';
import { BASE } from '../core/sync.js';
import { cfg, preview } from '../core/remote.js';
import { dayLabel, hm } from '../core/format.js';
import { haptic } from '../core/haptic.js';
import { leave } from './dialog.js';

const LONGEST = 12000;
const NOTHING = 6000;
const PAUSE = 1500;
const ANSWER = 20000;
const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'];

const Own = window.SpeechRecognition ?? window.webkitSpeechRecognition;
const records = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

// Recording comes first: it works in every browser and understands every language, whatever the app is set to.
// The browser's own recognition is used only after ours failed, and the person is told so before.
let own = false;

export function voiceSupported() {
	return !preview && ((cfg('SmartSearch') && records()) || !!Own);
}

const fault = (code) => Object.assign(new Error(code), { Code: code });
const micFault = (e) => fault(e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'V_Denied' : e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError' ? 'V_NoMic' : 'V_MicBusy');

// Records until the person stops talking, taps Done or the time is up. The microphone is let go in every case.
async function record({ signal, done, onStart, onLevel }) {
	let stream = null;
	let audio = null;
	let timer = 0;
	try {
		stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }).catch((e) => { throw micFault(e); });
		signal.throwIfAborted();
		const mimeType = TYPES.find((x) => MediaRecorder.isTypeSupported?.(x));
		const rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32000 });
		const parts = [];
		let heard = false;
		let measured = false;
		await new Promise((resolve, reject) => {
			const stop = () => (rec.state === 'inactive' ? resolve() : rec.stop());
			signal.addEventListener('abort', () => reject(signal.reason), { once: true });
			done.addEventListener('abort', stop, { once: true });
			rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
			rec.onerror = () => reject(fault('V_MicBusy'));
			rec.onstop = resolve;
			for (const track of stream.getTracks()) track.onended = stop;
			rec.start(500);
			onStart();
			const began = performance.now();
			let quiet = began;
			let loud = 0;
			let floor = .01;
			let node = null;
			let wave = null;
			try {
				audio = new (window.AudioContext ?? window.webkitAudioContext)();
				audio.resume?.().catch(() => {});
				node = audio.createAnalyser();
				node.fftSize = 1024;
				wave = new Uint8Array(node.fftSize);
				audio.createMediaStreamSource(stream).connect(node);
			} catch {
				node = null;
			}
			timer = setInterval(() => {
				const now = performance.now();
				if (node && audio.state === 'running') {
					node.getByteTimeDomainData(wave);
					let sum = 0;
					for (const v of wave) sum += ((v - 128) / 128) ** 2;
					const level = Math.sqrt(sum / wave.length);
					measured = true;
					floor = level < floor ? level : Math.min(.05, floor * 1.01);
					const speaks = level > Math.max(.015, floor * 2.5);
					onLevel(Math.min(1, level * 6));
					if (speaks) {
						quiet = now;
						loud += 50;
						if (loud >= 200) heard = true;
					}
					if (heard && now - quiet > PAUSE) stop();
					if (!heard && now - began > NOTHING) stop();
				}
				if (now - began > LONGEST) stop();
			}, 50);
		});
		if (measured && !heard) throw fault('V_Nothing');
		const sound = new Blob(parts, { type: rec.mimeType || mimeType || 'audio/webm' });
		if (sound.size < 600) throw fault('V_Nothing');
		return sound;
	} finally {
		clearInterval(timer);
		for (const track of stream?.getTracks() ?? []) {
			track.onended = null;
			track.stop();
		}
		audio?.close().catch(() => {});
	}
}

// Plain 16 kHz sound, for when the server could not read what this browser records.
async function plain(blob) {
	const Ctx = window.OfflineAudioContext ?? window.webkitOfflineAudioContext;
	const sound = await new Ctx(1, 1, 16000).decodeAudioData(await blob.arrayBuffer());
	const n = Math.min(Math.ceil(sound.duration * 16000), 12.5 * 16000);
	const ctx = new Ctx(1, n, 16000);
	const src = ctx.createBufferSource();
	src.buffer = sound;
	src.connect(ctx.destination);
	src.start();
	const wave = (await ctx.startRendering()).getChannelData(0);
	const out = new DataView(new ArrayBuffer(44 + n * 2));
	const word = (at, s) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
	word(0, 'RIFF');
	out.setUint32(4, 36 + n * 2, true);
	word(8, 'WAVEfmt ');
	out.setUint32(16, 16, true);
	out.setUint16(20, 1, true);
	out.setUint16(22, 1, true);
	out.setUint32(24, 16000, true);
	out.setUint32(28, 32000, true);
	out.setUint16(32, 2, true);
	out.setUint16(34, 16, true);
	word(36, 'data');
	out.setUint32(40, n * 2, true);
	for (let i = 0; i < n; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, wave[i])) * 32767, true);
	return new Blob([out.buffer], { type: 'audio/wav' });
}

async function send(sound, signal) {
	const began = performance.now();
	const limit = AbortSignal.timeout?.(ANSWER);
	const res = await fetch(`${BASE}/hear?city=${encodeURIComponent(city()?.Name ?? '')}&names=${encodeURIComponent(await Promise.race([spokenHints().catch(() => ''), new Promise((ok) => setTimeout(ok, 1500, ''))]))}`, { method: 'POST', headers: { 'content-type': sound.type }, body: sound, signal: limit && AbortSignal.any ? AbortSignal.any([signal, limit]) : signal }).catch(() => null);
	signal.throwIfAborted();
	logDebug({ Kind: 'ask', Url: '/hear', Status: res?.status ?? 0, Ms: Math.round(performance.now() - began), Note: '' });
	return res;
}

async function hear(sound, signal) {
	if (!navigator.onLine) throw fault('V_Offline');
	let res = await send(sound, signal);
	if (res && [400, 503].includes(res.status)) {
		const other = await plain(sound).catch(() => null);
		signal.throwIfAborted();
		if (other) res = await send(other, signal);
	}
	if (!res) throw fault(navigator.onLine ? 'V_Server' : 'V_Offline');
	if (res.status === 429) throw fault('V_Slow');
	const out = res.ok ? await res.json().catch(() => null) : null;
	if (typeof out?.Text !== 'string') throw fault('V_Server');
	if (!out.Text.trim()) throw fault('V_Nothing');
	return out.Text.trim();
}

function recognize({ signal, done, onStart, onWords }) {
	return new Promise((resolve, reject) => {
		const r = new Own();
		let text = '';
		let timer = 0;
		r.lang = locale();
		r.interimResults = true;
		r.maxAlternatives = 1;
		r.onstart = onStart;
		r.onresult = (e) => {
			text = [...e.results].map((x) => x[0].transcript).join(' ');
			onWords(text);
		};
		r.onerror = (e) => {
			if (e.error === 'no-speech' || e.error === 'aborted') return;
			reject(fault({ 'not-allowed': 'V_Denied', 'service-not-allowed': 'V_Server', 'audio-capture': 'V_NoMic', network: navigator.onLine ? 'V_Server' : 'V_Offline' }[e.error] ?? 'V_Server'));
		};
		r.onend = () => {
			clearTimeout(timer);
			if (text.trim()) resolve(text.trim());
			else reject(fault('V_Nothing'));
		};
		signal.addEventListener('abort', () => {
			clearTimeout(timer);
			reject(signal.reason);
			r.abort();
		}, { once: true });
		done.addEventListener('abort', () => r.stop(), { once: true });
		timer = setTimeout(() => r.stop(), LONGEST);
		r.start();
	});
}

const point = (p) => (p ? { Label: p.Label, Spec: p.Spec, Lat: p.Lat, Lon: p.Lon } : null);
const stamp = (sec) => `${dayLabel(sec)} ${hm(sec)}`.trim();
// "Tomorrow" in the middle of a sentence is lower case, except in German.
export const byNote = (sec) => {
	const day = dayLabel(sec);
	return t('V_ByNote', { time: `${day === t('Tomorrow') && lang() !== 'de' ? day.toLowerCase() : day} ${hm(sec)}`.trim() });
};

let open = null;
// Going to another screen, with the browser's Back or a link, also lets the microphone go.
const GONE = ['hashchange', 'popstate', 'pagehide'];

// Listens at once, because the person has just tapped the microphone. onRoute({ From, To, Time }): From null is the
// current location, Time null is now. onText(text): what was said was no trip.
export function openVoice({ onRoute, onText }) {
	if (open) return;
	let ctl = null;
	let said = null;
	const opener = document.activeElement;
	const live = h('div', { class: 'vo-body' });
	const title = h('h2', { id: 'vo-t', tabindex: '-1' }, t('V_Title'));
	const el = h('dialog', { class: 'vo', 'aria-labelledby': 'vo-t' }, h('div', { class: 'vo-in' },
		h('div', { class: 'vo-top' }, title, h('button', { class: 'vo-x', type: 'button', 'aria-label': t('Close'), onclick: () => close() }, icon('close'))), live));
	open = el;

	const hidden = () => {
		if (document.visibilityState !== 'hidden' || !el.dataset.mic) return;
		ctl?.abort();
		problem('V_Left');
	};

	function close() {
		if (open !== el) return;
		open = null;
		ctl?.abort();
		document.removeEventListener('visibilitychange', hidden);
		for (const x of GONE) removeEventListener(x, close);
		el.close();
		leave(el);
		if (opener?.isConnected) opener.focus?.({ preventScroll: true });
	}

	function show(state, ...parts) {
		el.dataset.state = state;
		if (state !== 'listen') delete el.dataset.mic;
		patch(live, ...parts);
	}

	const start = () => {
		ctl?.abort();
		ctl = new AbortController();
		return ctl.signal;
	};
	const main = (label, ic, run) => h('button', { class: 'vo-b main', type: 'button', onclick: run }, icon(ic), h('span', null, label));
	const alt = (label, ic, run) => h('button', { class: 'vo-b', type: 'button', onclick: run }, icon(ic), h('span', null, label));
	const quote = (text) => h('div', { class: 'vo-q' }, h('small', null, t('V_Heard')), h('p', null, text));

	async function listen() {
		if (!navigator.onLine) return problem('V_Offline');
		const signal = start();
		const done = new AbortController();
		const useOwn = Own && (own || !records() || !cfg('SmartSearch'));
		const mic = h('div', { class: 'vo-mic', 'aria-hidden': 'true' }, h('i'), h('i'), h('span', null, icon('mic')));
		const state = h('p', { class: 'vo-s', role: 'status' }, t('V_Allow'));
		const words = h('p', { class: 'vo-w' }, t('V_Example'));
		const ready = h('button', { class: 'vo-b main', type: 'button', disabled: true, onclick: () => done.abort() }, icon('check'), h('span', null, t('V_Done')));
		show('listen', h('p', { class: 'vo-h' }, t('V_Hint')), h('div', { class: 'vo-mid' }, mic, state, words),
			useOwn ? null : h('p', { class: 'vo-n' }, t('V_Privacy')), h('div', { class: 'vo-do' }, ready, alt(t('V_Type'), 'list', () => write(''))));
		const opts = {
			signal, done: done.signal,
			onStart: () => {
				el.dataset.mic = '1';
				mic.classList.add('on');
				state.textContent = t('V_Listening');
				ready.disabled = false;
				haptic('select');
			},
			onLevel: (x) => mic.style.setProperty('--l', x.toFixed(2)),
			onWords: (x) => {
				words.textContent = x;
				words.classList.add('on');
			},
		};
		try {
			const sound = useOwn ? null : await record(opts);
			const text = sound ? (working(''), await hear(sound, signal)) : await recognize(opts);
			if (signal.aborted) return;
			await understand(text, signal);
		} catch (e) {
			if (signal.aborted) return;
			const code = e?.Code ?? 'V_Server';
			if (code === 'V_Server' && !useOwn && Own) {
				own = true;
				return problem('V_Own');
			}
			if (useOwn && records()) own = false;
			problem(code);
		}
	}

	function working(text) {
		show('work', h('div', { class: 'vo-mid' }, h('div', { class: 'vo-dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), h('p', { class: 'vo-s', role: 'status' }, t('V_Working'))), text ? quote(text) : null,
			h('div', { class: 'vo-do' }, alt(t('V_Type'), 'list', () => write(text))));
	}

	async function understand(text, signal = start()) {
		working(text);
		const r = await trip(text, { signal });
		if (signal.aborted) return;
		haptic('select');
		if (r?.To) {
			// "I'm at Limbová" was said first, and now where to.
			if (!r.From && !r.Missing && said) Object.assign(r, { From: said });
			said = null;
			return result(text, r);
		}
		if (r?.From) said = r.From;
		if (r?.From && !r.Lost) {
			show('none', quote(text), h('p', { class: 'vo-s big', role: 'alert' }, t('V_Start', { name: r.From.Label })),
				h('div', { class: 'vo-do' }, main(t('V_Speak'), 'mic', listen), alt(t('V_Type'), 'list', () => write(''))));
			return focus();
		}
		show('none', quote(text), h('p', { class: 'vo-s big', role: 'alert' }, r ? t('V_NoTo', { name: r.Lost }) : t('V_NotTrip')),
			h('div', { class: 'vo-do' }, main(t('V_Again'), 'mic', listen), alt(t('V_Edit'), 'list', () => write(text)), r ? null : alt(t('V_Search'), 'search', () => {
				close();
				onText(text);
			})));
		focus();
	}

	function result(text, r) {
		const other = (list, pick) => (list.length ? h('div', { class: 'vo-or' }, h('small', null, t('V_Or')), list.map((p) => h('button', { type: 'button', onclick: () => pick(p) }, p.Label))) : null);
		const swap = (key) => (p) => result(text, { ...r, [key]: p, Fit: r.Others[key === 'From' ? 'To' : 'From'].length ? r.Fit : 1, Missing: key === 'From' ? '' : r.Missing, Others: { ...r.Others, [key]: [r[key], ...r.Others[key].filter((x) => x.Label !== p.Label)].filter(Boolean) } });
		const doubts = [r.Missing && t('V_NoFrom', { name: r.Missing }), r.Fit < SURE && t('V_Check'), r.Vague && t('V_When'), r.By && byNote(r.By)].filter(Boolean);
		// Above the trip, where the buttons at the bottom of a small phone cannot cover them.
		show('route', quote(text),
			doubts.length ? h('div', { class: 'vo-warn', role: 'alert' }, doubts.map((x) => h('p', null, x))) : null,
			h('div', { class: 'vo-trip' },
				h('div', null, icon(r.From ? 'pin' : 'locate'), h('div', null, h('small', null, t('From')), h('b', null, r.From?.Label ?? t('CurrentLocation')), other(r.Others.From, swap('From')))),
				h('div', null, icon('route'), h('div', null, h('small', null, t('To')), h('b', null, r.To.Label), other(r.Others.To, swap('To')))),
				h('div', null, icon('clock'), h('div', null, h('small', null, t('Leave')), h('b', null, r.Time ? stamp(r.Time) : t('LeaveNow'))))),
			h('div', { class: 'vo-do' }, main(t('V_Show'), 'route', () => {
				close();
				onRoute({ From: point(r.From), To: point(r.To), Time: r.Time ?? null });
			}), h('div', { class: 'vo-two' }, alt(t('V_Again'), 'mic', listen), alt(t('V_Edit'), 'list', () => write(text)))));
		focus();
	}

	function problem(code) {
		const again = ['V_NoMic', 'V_Offline'].includes(code) ? null : listen;
		const first = ['V_Nothing', 'V_MicBusy', 'V_Left', 'V_Own'].includes(code);
		show('bad', h('div', { class: 'vo-mid' }, h('div', { class: 'vo-ic' }, icon(code === 'V_Offline' ? 'offline' : 'mic')), h('p', { class: 'vo-s big', role: 'alert' }, t(code))),
			h('div', { class: 'vo-do' }, first ? main(t('V_Again'), 'mic', again) : main(t('V_Type'), 'list', () => write('')),
				first ? alt(t('V_Type'), 'list', () => write('')) : again && alt(t('V_Again'), 'mic', again)));
		focus();
	}

	function write(text) {
		start();
		const field = h('textarea', { rows: 3, maxlength: 240, placeholder: t('V_Place'), 'aria-label': t('V_Title'), lang: lang(), enterkeyhint: 'search' });
		field.value = text;
		const go = () => field.value.trim() && understand(field.value.trim());
		field.addEventListener('keydown', (e) => {
			if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
			e.preventDefault();
			go();
		});
		show('type', h('p', { class: 'vo-h' }, t('V_Hint')), field, h('div', { class: 'vo-do' }, main(t('Find'), 'search', go), records() || Own ? alt(t('V_Speak'), 'mic', listen) : null));
		field.focus();
	}

	const focus = () => live.querySelector('.vo-b.main')?.focus({ preventScroll: true });

	el.addEventListener('cancel', (e) => {
		e.preventDefault();
		close();
	});
	el.addEventListener('click', (e) => e.target === el && close());
	document.addEventListener('visibilitychange', hidden);
	for (const x of GONE) addEventListener(x, close);
	document.body.append(el);
	el.showModal();
	title.focus();
	listen();
}
