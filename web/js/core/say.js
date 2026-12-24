import { fold } from './names.js';

// Reads "from A to B" out of plain speech in the eight languages of the app, on the device, without AI.
// It works on text without diacritics, where every word has one space on each side and "|" ends a sentence.
const made = new Map();
const rx = (src, flags = '') => made.get(src) ?? made.set(src, new RegExp(src, flags)).get(src);
const W = '[^ |]+';
const any = (list) => `(?:${list.replace(/\*/g, '[^ |]*')})`;

const G = {
	en: {
		From: any('starting from|leaving from|coming from|from|leaving'),
		To: `(?:(?:over |back |up |down )?(?:(?:to )?be (?:at|in)|to(?! (?:get|go|be|reach|travel|catch|come|arrive|see|take|leave|find|make|do|know|the bus) )|towards?|into|reach|catch the (?:train|bus) at))`,
		Be: any('am|im|are|were|currently|standing|stuck|stranded|waiting|lost|now|here|right|start*|sitting|left'), At: any('next to|close to|in front of|around|outside|near|at|in|on|by'),
		Want: any('need*|want*|wanna|gotta|have|must|going|go|goes|trying|try|how|get|getting|take|bring|heading|headed|travel*|looking|way|route|directions?|when|whens|next|navigate|show|would|could|can|where|help|please|lets|gimme|id'),
		And: any('and|but|so'), Me: any('i|we|you|me|us'), Where: any('where is|wheres|where are|where can i find|where|find me|find|nearest|closest'),
	},
	de: {
		From: any('von|vom|ab|aus'), To: any('bis zum|bis zur|bis nach|bis zu|richtung|nach|zum|zur|zu|ins|in die|in den|an die|an den|auf die|auf den|bis'),
		Be: any('bin|sind|stehe|stehen|befinde*|warte*|hange|sitze*|jetzt|gerade'), At: any('in|im|am|an|bei|beim|auf|vor|nahe|neben|hinter'),
		Want: any('will|wollen|mochte*|moechte*|muss|mussen|brauch*|wie|komm*|fahre*|gehe*|suche*|wann|soll*|bring*|wurde*|kann'),
		And: any('und|aber'), Me: any('ich|wir|man|mich|uns'), Where: any('wo ist|wo sind|wo finde ich|wo|suche'),
	},
	west: {
		From: any('spred|spod|odo|od|zo|ze|z'), To: any('smerom na|smer|az na|az do|na|do|ku|ke|k'),
		Be: any('som|sme|jsem|jsme|sm|stoj*|cakam*|cekam*|nachadza*|nachazi*|jestem|jestesmy|stoje|stoimy|czekam*|znajduj*|trcim*|teraz|tu|tady|ted|prave|aktualne|utkn*'), At: any('na|vo|v|ve|pri|u|blizko|vedla|vedle|pred|w|we|przy|kolo|obok|pod|niedaleko|nedaleko'),
		Want: any('potreb*|chc*|chte*|mus*|mam|mame|idem*|ide|jdu|jdeme|jedu|jedem*|jede|jedzie*|jade|ist|jit|jet|jist|jechac|isc|dostat|dostan*|dostac|dostane|dojechac|dojet|dojst|ako|jak|kedy|kdy|kiedy|cestujem*|cestovat|potrzeb*|trzeba|prist|pojd*|rada|rad|hladam|hledam|szukam|prosim|prosze|pomoc|pomoz*|vezmi*|zober*|ukaz*'),
		And: any('ale|a|i|tak'), Me: any('ja|my|mi|by|sa|se|bych'), Where: any('kde je|kde su|kde jsou|kde najdem|kde|gdzie jest|gdzie sa|gdzie|hladam|hledam|szukam|najblizsi*|nejblizsi*'),
	},
	east: {
		From: any('із|зі|з|від|од|со|с|из|от'), To: any('до|на|в|во|у|к|ко'),
		Be: any('я|ми|мы|стою|стоімо|стоим|знаходж*|перебува*|нахож*|находим*|зараз|сеичас|тут|здесь|застряг*|жду|чекаю'), At: any('рядом с|поруч з|недалеко от|на|во|в|у|біля|коло|при|возле|около'),
		Want: any('треба|потріб*|нужно|нужен|надо|хоч*|хотів*|хотел*|хотим|мушу|маю|іду|еду|едем|иду|іхати|доіхати|доехать|попасть|потрапити|добра*|діста*|як|как|коли|когда|проехать|проіхати|проити|поехать|поіхати|ехать|идти|ити|допомож*|помог*|прошу|пожалуиста|покажи*'),
		And: any('і|и|та|а|но|але'), Me: any('я|ми|мы|мені|мне|нам'), Where: any('де находиться|де знаходиться|де|где находится|где|ближаиш*|наиближч*'),
	},
};
for (const g of Object.values(G)) g.Gap = `(?: \\||(?: ${g.And})?(?: ${g.Me}){0,3} ${g.Want})(?: [^ ]+)*?`;

const GROUP = { sk: 'west', cs: 'west', pl: 'west', uk: 'east', ru: 'east', en: 'en', de: 'de' };

const LEAD = new RegExp(`^(?:the|a|an|my|this|some|nearest|closest|(?:bus|tram|train)? ?stop|street|city of|zastav[^ ]*|ulic[^ ]*|haltestelle|przystan[^ ]*|ulicy|megallo[^ ]*|зупинк[^ ]*|остановк[^ ]*|вулиц[^ ]*|улиц[^ ]*|der|die|das|dem|den|einem|einer|az|at|in|na|v|vo|ve|w|pri|tej|tom|moment[^ ]*|called|named|menom|stanici?(?= zastav)|najblizs[^ ]*|nejblizs[^ ]*) `);
const TAIL = new RegExp(` (?:please|pls|plz|help|help me|fast|quick|quickly|asap|as soon as possible|soon|now|right now|immediately|urgently|today|thanks|thank you|and|by bus|by train|by tram|by|the|at|on|stop|bus stop|street|or something|somehow|bitte|danke|schnell|sofort|jetzt|dringend|fahren|gehen|kommen|hin|muss|will|mochte|haltestelle|prosim|prosim ta|prosim vas|dakujem|rychlo|co najrychlejsie|co nejrychleji|hned|ihned|teraz|ted|dnes|pomoc|pomozte|ist|jet|jit|sa|se|si|dostat|zastavk[^ ]*|prosze|szybko|natychmiast|pojechac|dojechac|dostac|dziekuje|kerem|most|gyorsan|segitseg|megallo[^ ]*|utca|будь ласка|пожалуиста|швидко|быстро|срочно|скорее|терміново|зараз|сеичас|спасибо|дякую|помогите|допоможіть|попасть|доехать|потрапити|доіхати|a|i|u|v|na|do|z|o|и|і|на|в|до)$`);
const HERE = /^(?:here|there|current location|my (?:current )?location|my position|where i am|me|tu|tuto|odtialto|odtial|sem|mojej polohy|moja poloha|mojej polohe|tadyto|tady|odsud|odtud|me polohy|moje poloha|tutaj|stad|mojej lokalizacji|hier|hier aus|meinem standort|mein standort|itt|innen|звідси|тут|отсюда|здесь|моего местоположения|мого місця)$/;
const VAGUE = /^(?:bus|buses|tram|train|trains|busy|autobus[^ ]*|vlak[^ ]*|zug|bahn|pociag|vonat|busz|автобус|поезд|поізд|потяг|spoj|way|help|home|domov|domu|hause|nach hause|do domu|dom|haza|домои|додому|work|what|it|that|this|there|city|a|ist|i|you|route|trip|line|linka|co|kto|ako|(?:am|bin|som|jsem|jestem|vagyok|я)(?: [^ ]+)?)$/;

const NUM = [
	'one|jednej|jedne|jednu|pierwszej|eins|ein|egy|першіи|першои|час', 'two|druhej|druhe|dve|drugiej|zwei|ket|ketto|другіи|два', 'three|tretej|treti|tri|trzeciej|drei|harom|третіи|три', 'four|stvrtej|ctvrte|ctyri|czwartej|vier|negy|четвертіи|четыре',
	'five|piatej|pate|pet|piatej|funf|ot|пятіи|пять', 'six|siestej|seste|sest|szostej|sechs|hat|шостіи|шесть', 'seven|siedmej|sedme|sedm|siodmej|sieben|het|сьоміи|семь', 'eight|osmej|osme|osm|acht|nyolc|восьміи|восемь',
	'nine|deviatej|devate|devet|dziewiatej|neun|kilenc|девятіи|девять', 'ten|desiatej|desate|deset|dziesiatej|zehn|tiz|десятіи|десять', 'eleven|jedenastej|jedenacte|jedenact|elf|tizenegy|одинадцятіи|одиннадцать', 'twelve|dvanastej|dvanacte|dvanact|dwunastej|zwolf|tizenketto|дванадцятіи|двенадцать|noon|midday',
].map((x) => x.split('|'));
const ALLNUM = NUM.flat().sort((a, b) => b.length - a.length).join('|');
const num = (s) => (/^\d+$/.test(s) ? Number(s) : NUM.findIndex((l) => l.includes(s)) + 1);

const MONTH = '(?! (?:maj|aug|feb|okt|oct|novem|decem|apr|mar|jan|jun|jul|sept|мая|травн|серп|авг|min|мин|хв|perc|кор))';
const AM = 'am|rano|in the morning|morning|fruh|morgens|reggel|утра|ранку|вранці|утром|dopoludnia|dopoledne';
const PM = 'pm|vecer|in the evening|evening|in the afternoon|afternoon|at night|tonight|abends|nachmittags|este|delutan|wieczorem|po poludniu|popoludni|odpoledne|вечера|вечора|ввечері|дня|ночи';
const BEFORE = 'no later than|before|until|till|by|do|pred|bis|vor|przed|najneskor o|до|к|перед';
const UNIT = 'uhr|hodine|hodin[ayeu]?|hod|h|oclock|orakor|ora|godzin[aeiy]|годині|годин[иа]?|часов|часа|час';
const HALF = 'half past|pol|pul|halb|wpol do|w pol do|fel|пів на|половина|половину';
const ARRIVE = / (?:arriv[^ ]*|be there|be (?:at|in)|get there (?:by|at|before)|(?:musim|musime|potrebujem|chcem|musim|potrebuji|chci) byt (?:na|v|pri|u)|(?:byt|byl|bol|bola|som|budem|budu|byla) (?:tam|na mieste)|tam byt|prichod[^ ]*|ankommen|ankunft|(?:dort|da) sein|odaer[^ ]*|ott (?:lenni|legyek)|byc tam|dotrzec|прибы[^ ]*|быть там|бути там|прибути) /;
const T1 = new RegExp(` (?:(${BEFORE}|at about|at around|at|around|about|after|leaving at|o|okolo|kolem|po|um|gegen|ab|v|ve|о|об|в|около|после|після) )?(?:the )?(?:(${HALF}) )?(\\d{1,2}|${ALLNUM})(?::(\\d\\d))?(?: ?(${UNIT}))?(?: (${AM}|${PM}))?(?= )${MONTH}`, 'g');
const T2 = new RegExp(' (?:(?:ma )?(reggel|este|delutan) )?(?:(fel) )?(\\d{1,2}|egy|ket|harom|negy|ot|hat|het|nyolc|kilenc|tiz|tizenegy|tizenket)(?::(\\d\\d))?(kor|ra|re|ig| orakor| orara| oraig)(?: (reggel|este|delutan))?(?= )');
const DAYS = [
	[2, / (?:the )?day after tomorrow(?= )| (?:pozajtra|pozitri|ubermorgen|holnaputan|pojutrze|послезавтра|післязавтра)(?= )/],
	[1, / (?:tomorrow(?: morning)?|zajtra|zitra|morgen(?! fruh)|morgen fruh|holnap|jutro|завтра)(?= )/],
	[0, / (?:today|tonight|dnes|heute|ma este|dzisiaj|dzis|сегодня|сьогодні)(?= )/],
];
const SOON = new RegExp(` (?:in|within|o|za|через) (?:(?:about|asi|cca|ungefahr|okolo) )?(\\d{1,3}|an|half an|pol|pul|einer|eine|jednu|пів)? ?(min[^ ]*|мин[^ ]*|хв[^ ]*|hour[^ ]*|hodin[^ ]*|stunde[^ ]*|godzin[^ ]*|час|часа|часов|годин[^ ]*)(?= )| (\\d{1,3}|fel|egy) (perc|ora) mulva(?= )`);
const MEANS = / (?:(?:by|on|with|take|mit|mit dem|der|autobusom|linkou|trolejbusom) )?(?:the )?(?:bus|buses|tram|line|number|autobus[^ ]*|linka|linkou|linku|trolejbus[^ ]*|linie|busz|vonal|автобус[^ ]*) (?:number |no |c |cislo |nr )?\d{1,3}(?= )| (?:by (?:bus|train|tram)|mit dem (?:bus|zug)|autobusom|autobusem|vlakom|vlakem|pociagiem|elektrickou|trolejbusom|busszal|vonattal|автобусом|поездом|поіздом|потягом|троллеибусом)(?= )/g;

function clock(s, out) {
	const hit = SOON.exec(s);
	if (hit) {
		const [n, unit] = [hit[1] ?? hit[3] ?? '1', hit[2] ?? hit[4]];
		const half = /^(?:half an|pol|pul|пів|fel)$/.test(n);
		out.In = (/^(?:min|мин|хв|perc)/.test(unit) ? 1 : 60) * (half ? .5 : /^\d+$/.test(n) ? Number(n) : 1);
		s = s.replace(hit[0], '');
	}
	if (ARRIVE.test(s)) out.By = true;
	const put = (h, m, half, part) => {
		if (h > 24 || m > 59 || (half && h > 12)) return false;
		if (half) [h, m] = /half past/.test(half) ? [h, 30] : [h === 1 ? 12 : h - 1, 30];
		const pm = part && new RegExp(`^(?:${PM})$`).test(part);
		if (pm && h < 12) h += 12;
		if (part && !pm && h === 12) h = 0;
		out.Time = `${String(h % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
		out.Either = !part && h >= 1 && h < 12;
		return true;
	};
	const hu = T2.exec(s);
	if (hu && put(num(hu[3]), Number(hu[4] ?? 0), hu[2], hu[1] ?? hu[6])) {
		if (/^(?:ra|re|ig| orara| oraig)$/.test(hu[5])) out.By = true;
		s = s.replace(hu[0], '');
	} else {
		s = s.replace(T1, (all, prep, half, h, m, unit, part) => {
			if (out.Time || !(m || unit || part || (prep && (/^\d/.test(h) || prep !== 'po'))) || !put(num(h), Number(m ?? 0), half, part)) return all;
			if (prep && new RegExp(`^(?:${BEFORE})$`).test(prep)) out.By = true;
			return '';
		});
	}
	for (const [n, day] of DAYS) if (day.test(s)) {
		if (/ morning/.test(s) || / tonight| ma este/.test(s)) out.Either = out.Either && !/ morning/.test(s);
		if (n) out.Day = n;
		s = s.replace(day, '');
		break;
	}
	return s;
}

const HU = { From: /^(.{3,}?)(?:rol|bol|tol)$/, To: /^(.{3,}?)(?:hoz|hez|nak|nek|ra|re|ba|be|ig)$/, At: /^(.{3,}?)(?:ban|ben|nal|nel|on|en|n)$/ };
const HUSTOP = /^(?:\||a|az|es|en|szeretnek|szeretnenk|menni|megyek|megyunk|kell|akarok|mennem|menjek|hogyan|hogy|jutok|jutni|jussak|el|kerem|segitseg|mikor|megy|busz|vonat|eljutni|utazni|kene|most|gyorsan|vagyok|vagyunk|allok|varok|be|merre|innen|itt|ott|van|hol|egy|segitsen|ragadtam)$/;
const HUMARK = / (?:szeretnek|menni|kell|akarok|mennem|hogyan|hogy|jutok|jutni|kerem|segitseg|mikor|megy|megyek|vagyok|vagyunk|allok|eljutni|utazni|innen|hol|merre|van|segitsen)(?= )/;

function hungarian(s) {
	const list = s.trim().split(' ');
	const name = (i, base) => {
		let k = i;
		while (k > 0 && !HUSTOP.test(list[k - 1]) && !HU.From.test(list[k - 1]) && !HU.To.test(list[k - 1]) && i - k < 3) k--;
		return [...list.slice(k, i), base].join(' ');
	};
	const pick = (end) => {
		const i = list.findIndex((w) => !HUSTOP.test(w) && end.test(w));
		return i < 0 ? '' : name(i, end.exec(list[i])[1]);
	};
	const at = list.findIndex((w) => /^(?:vagyok|vagyunk|allok|allunk|varok|ragadtam)$/.test(w));
	let From = pick(HU.From);
	if (!From && at >= 0) {
		const i = list.findIndex((w, k) => Math.abs(k - at) <= 3 && !HUSTOP.test(w) && HU.At.test(w));
		if (i >= 0) From = name(i, HU.At.exec(list[i])[1]);
	}
	const To = pick(HU.To);
	if (To && (From || HUMARK.test(s))) return { Kind: 'route', From, To, Rank: From ? 0 : 2 };
	const where = / (?:hol van|hol talalom|hol|merre van)(?: a| az)? (.+)$/.exec(s);
	return where ? { Kind: 'place', From: '', To: where[1], Rank: 2 } : null;
}

function trim(s, g) {
	let x = s.split('|')[0].trim();
	if (g) x = x.replace(rx(` (?:${g.And} )?(?:${g.Me} )*${g.Want}(?: .*)?$`), '');
	for (let was = ''; was !== x;) {
		was = x;
		x = ` ${x} `.replace(LEAD_PAD, ' ').trim().replace(TAIL, '').trim();
	}
	return x;
}
const LEAD_PAD = new RegExp(LEAD.source.replace(/^\^/, '^ '));

function prepare(text) {
	return String(text ?? '').normalize('NFC').replace(/['’`´ʼ]/g, '').replace(/\b([ap])\.\s?m\b\.?/gi, '$1m').replace(/(\d)\.(?=\d\d\b)/g, '$1:').replace(/(\d)\./g, '$1 ')
		.replace(/(^|\s)(nám|nam|zel|žel|hl|st|aut|ul|sv|obch|nem|univ|veľ|razc|rázc)\./giu, '$1$2 ')
		.replace(/-(kor|ra|re|ról|ről|ból|ből|tól|től|ba|be|ban|ben|hoz|hez|on|en|ön|n)(?![\p{L}\p{N}])/giu, '$1')
		.replace(/\s*(?:->|→|=>|—|–|\s-\s)\s*/g, ' > ').replace(/[,;.!?…\n]+/g, ' | ').replace(/[^\p{L}\p{N}\p{M}:|>/]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

// Every reading of the text, the most certain first: { Kind: 'route' | 'place', From, To, Here, Time, Day, In, By, Either, Weak }.
export function readings(text, lang = 'en') {
	const words = prepare(text).split(' ').filter(Boolean);
	if (words.length < 2 && !(words.length === 1 && lang === 'hu')) return [];
	const plain = words.map((w) => fold(w) || w);
	const when = { Time: '', Day: 0, In: 0, By: false, Either: false };
	const s = ` ${clock(` ${plain.join('  ')} `.replace(/ {2}/g, ' '), when).replace(MEANS, '').trim()} `.replace(/^(?: \|)+/, '').replace(/ +/g, ' ');
	const found = [];
	const add = (x, g, order) => {
		const From = trim(x.From ?? '', g);
		const To = trim(x.To ?? '', g);
		if (g && rx(`^(?:(?:${g.Want}|${g.Me}|${g.Be}) ?)+$`).test(`${From} `.trim())) x.Lead = true;
		if (!To || HERE.test(To) || VAGUE.test(To) || To === From || To.split(' ').length > 6 || From.split(' ').length > 6) return;
		const Here = !From || x.Lead || HERE.test(From) || VAGUE.test(From);
		if (x.Rank === 4 && Here) return;
		found.push({ ...when, Kind: x.Kind ?? 'route', From: Here ? '' : back(From), To: back(To), Here, Weak: x.Rank >= 3, Sort: x.Rank * 10 + order });
	};
	const back = (name) => {
		const n = name.split(' ');
		const i = plain.findIndex((_, k) => n.every((w, j) => plain[k + j] === w));
		return i < 0 ? name : words.slice(i, i + n.length).join(' ');
	};
	const marks = Object.fromEntries(Object.entries(G).map(([k, g]) => [k, (s.match(rx(` (?:${g.Want}|${g.From}|${g.Be}|${g.Where}|${g.Me})(?= )`, 'g')) ?? []).length + (GROUP[lang] === k ? .5 : 0)]));
	const order = Object.keys(G).sort((a, b) => marks[b] - marks[a]);
	const hu = lang === 'hu' || HUMARK.test(s) ? hungarian(s) : null;
	if (hu) add(hu, null, HUMARK.test(s) ? 0 : 9);
	order.forEach((k, i) => {
		const g = G[k];
		const run = (rank, src, from, to, kind) => {
			const m = rx(src).exec(s);
			if (m) add({ Kind: kind, From: from ? m[from] : '', To: m[to], Rank: rank }, g, i);
			return !!m;
		};
		const free = `(?: (?!${g.Want} |\\|)${W}){0,3}?`;
		const be = `(?: ${g.Be}${free}|^${free}) ${g.At}(?: the| der| dem| den)?`;
		const been = run(0, `${be} (.+?)${g.Gap} ${g.To} (.+)$`, 1, 2);
		if (!run(0, ` ${g.From} (.+?)(?:${g.Gap})? ${g.To} (.+)$`, 1, 2)) run(0, ` ${g.To} (.+?)(?: ${g.Me}| ${g.Want})* ${g.From} (.+)$`, 2, 1);
		if (!been) run(1, ` ${g.Be}${free} ${g.At} (.+?) ${g.To} (.+)$`, 1, 2);
		if (!been) run(1, ` ${g.To} (.+?)(?:${g.Gap})?(?: \\|)?(?: ${g.And})?(?: ${g.Me})? ${g.Be}${free} ${g.At} (.+)$`, 2, 1);
		run(2, `(?: ${g.Want}|\\|)(?: ${W})*? ${g.To} (.+)$`, 0, 1);
		run(2, `(?:^| \\|| ${g.And}| ${g.Me}| ${g.Want}) ${g.Where} (.+)$`, 0, 1, 'place');
		run(3, `^ ${g.To} (.+)$`, 0, 1);
		run(3, `^.* ${g.Want}(?: ${g.To})? (.+)$`, 0, 1, 'place');
		run(4, `^ (.+?) ${g.To} (.+)$`, 1, 2);
	});
	const two = /^ ([^|>]+) [|>] ([^|>]+?) (?:\| )*$/.exec(s);
	if (two) add({ From: two[1], To: two[2], Rank: 4 }, null, 0);
	const pair = s.trim().split(' ');
	if (pair.length === 2 && !s.includes('|')) add({ From: pair[0], To: pair[1], Rank: 4 }, null, 1);
	const seen = new Set();
	return found.sort((a, b) => a.Sort - b.Sort).filter((x) => {
		const key = `${x.Kind}|${x.From}|${x.To}`;
		return !seen.has(key) && seen.add(key);
	}).slice(0, 6).map(({ Sort, ...x }) => x);
}

export const reading = (text, lang) => readings(text, lang)[0] ?? null;

const ZONE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bratislava', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const local = (sec) => Object.fromEntries(ZONE.formatToParts(new Date(sec * 1000)).map((p) => [p.type, Number(p.value)]));

// Slovak time of day to epoch seconds, wherever the phone thinks it is.
function epoch(now, day, h, m) {
	const p = local(now);
	const want = Date.UTC(p.year, p.month - 1, p.day + day, h, m) / 1000;
	const q = local(want);
	return want - (Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute) / 1000 - want);
}

const EARLY = 5400;

// When to go, in epoch seconds, or null for now. The planner searches by departure, so for a time to be there (By)
// it starts an hour and a half earlier.
export function moment({ Time = '', Day = 0, In = 0, By = false, Either = false }, now) {
	let at = null;
	if (In) at = now + Math.round(In * 60);
	else if (Time) {
		const [h, m] = Time.split(':').map(Number);
		at = epoch(now, Day, h, m);
		if (!Day && at < now - 900 && Either) at = epoch(now, 0, h + 12, m);
		if (!Day && at < now - 900) at = epoch(now, 1, h, m);
	} else if (Day) at = epoch(now, Day, 6, 0);
	if (at !== null && at <= now + 60) at = null;
	if (!By || !Time || !at) return { Time: at, By: null };
	return { Time: at - EARLY > now ? at - EARLY : null, By: at };
}
