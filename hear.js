const MODEL = '@cf/openai/whisper-large-v3-turbo';
const MOST = 400 * 1024;
const LEAST = 600;

// What the recordings of browsers start with. The content type alone proves nothing.
const FORMATS = [
	[/^(?:audio|video)\/webm\b/, (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3],
	[/^audio\/ogg\b/, (b) => String.fromCharCode(...b.slice(0, 4)) === 'OggS'],
	[/^(?:audio|video)\/(?:mp4|x-m4a|m4a|aac)\b/, (b) => String.fromCharCode(...b.slice(4, 8)) === 'ftyp'],
	[/^audio\/(?:wav|x-wav|wave)\b/, (b) => String.fromCharCode(...b.slice(0, 4)) === 'RIFF'],
];

// Reads at most MOST bytes, whatever the length in the headers claims.
export async function takeSound(req) {
	const type = (req.headers.get('content-type') ?? '').toLowerCase();
	const format = FORMATS.find(([rx]) => rx.test(type));
	if (!format || !req.body) return { Error: 'bad-body' };
	if (Number(req.headers.get('content-length')) > MOST) return { Error: 'too-large' };
	const parts = [];
	let size = 0;
	const reader = req.body.getReader();
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.length;
		if (size > MOST) {
			reader.cancel().catch(() => {});
			return { Error: 'too-large' };
		}
		parts.push(value);
	}
	const Bytes = new Uint8Array(size);
	let at = 0;
	for (const p of parts) {
		Bytes.set(p, at);
		at += p.length;
	}
	return size >= LEAST && format[1](Bytes) ? { Bytes } : { Error: 'bad-body' };
}

function base64(bytes) {
	let s = '';
	for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
	return btoa(s);
}

// Things the model makes up when it hears only noise, learned from subtitles of films and videos.
const GHOSTS = /^(?:thank you(?: (?:very much|for watching))?|thanks for watching|bye|you|subtitles? .*|titulky .*|d[aá]kujem(?:e)? za pozornos[tť]|d[eě]kuj[iu](?:eme)? za pozornost|untertitel .*|vielen dank(?: f[uü]rs zuschauen)?|napisy .*|dzi[eę]kuj[eę] za .*|feliratok .*|k[oö]sz[oö]n[oö]m a figyelmet|субтитры .*|субтитри .*|редактор субтитров .*|спасибо за .*|дякую за .*|продолжение следует)$/i;

// Turns a recording into text. The sound is only passed to the model: it is never kept, cached or written to a log.
export async function transcribe(env, bytes, city, names = '') {
	if (!env.AI) return null;
	const place = /^[\p{L} .-]{2,40}$/u.test(city) ? city : 'Slovensko';
	// Real stops around the person, so that a small place is not written down as a similar well-known one.
	const local = names.length <= 600 && /^[\p{L}0-9 .,-]+$/u.test(names) ? names : 'Limbová, Brodno, Hurbanova, Nemocnica, Univerzita, Aupark, Letisko';
	const r = await env.AI.run(MODEL, {
		audio: base64(bytes), task: 'transcribe', vad_filter: true, condition_on_previous_text: false,
		initial_prompt: `${local}. ${place}, Železničná stanica.`,
	});
	if (typeof r?.text !== 'string') return null;
	const Text = r.text.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
	return { Text: GHOSTS.test(Text.replace(/[.!?…]+$/, '')) ? '' : Text };
}
