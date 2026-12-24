// Finds which stop a person means: without diacritics, in any case of the word, with typos, or as a landmark.
const CYR = { а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', ё: 'e', є: 'e', ж: 'z', з: 'z', и: 'i', і: 'i', ї: 'i', й: 'j', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'ch', ц: 'c', ч: 'c', ш: 's', щ: 'st', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'u', я: 'a' };
const PLAIN = { ł: 'l', ß: 'ss', đ: 'd', ø: 'o' };

export const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[łßđø]/g, (c) => PLAIN[c]);
// Towns that other languages call something else.
export const ALIAS = { hauptbahnhof: 'hbf', wieden: 'wien', viden: 'wien', vienna: 'wien', becs: 'wien', viedne: 'wien', prag: 'praha', prague: 'praha', praga: 'praha', prahy: 'praha', budapeszt: 'budapest', budapesti: 'budapest', kassa: 'kosice', koshice: 'kosice', kaschau: 'kosice', eperjes: 'presov', prasiv: 'presov', prasev: 'presov', preschau: 'presov', pressburg: 'bratislava', pozsony: 'bratislava', pozsonyi: 'bratislava', kassai: 'kosice', nyitrai: 'nitra', zsolnai: 'zilina', presporok: 'bratislava', nyitra: 'nitra', neutra: 'nitra', nagyszombat: 'trnava', tyrnau: 'trnava', trencsen: 'trencin', trentschin: 'trencin', zsolna: 'zilina', sillein: 'zilina', zhilina: 'zilina', poprad: 'poprad', besztercebanya: 'banska bystrica', neusohl: 'banska bystrica', rajecfurdo: 'rajecke teplice', trencsenteplic: 'trencianske teplice', kesmark: 'kezmarok', kasmark: 'kezmarok', locse: 'levoca', leutschau: 'levoca', bartfa: 'bardejov', bartfeld: 'bardejov', nagymihaly: 'michalovce', ersekujvar: 'nove zamky', dunaszerdahely: 'dunajska streda', somorja: 'samorin', parkany: 'sturovo', leva: 'levice', rimaszombat: 'rimavska sobota', privigye: 'prievidza', zolyom: 'zvolen', altsohl: 'zvolen', losonc: 'lucenec', postyen: 'piestany', pistyan: 'piestany', rozsahegy: 'ruzomberok', rosenberg: 'ruzomberok', liptoszentmiklos: 'liptovsky mikulas', otatrafured: 'stary smokovec', altschmecks: 'stary smokovec', tatralomnic: 'tatranska lomnica', csorbato: 'strbske pleso', deveny: 'devin', theben: 'devin' };
export const latin = (s) => fold(String(s ?? '').normalize('NFC').toLowerCase().replace(/[иы]й(?![а-яёєіїґ])/g, 'y').replace(/[а-яёєіїґ]/g, (c) => CYR[c] ?? c)).replace(/[a-z]+/g, (w) => ALIAS[w] ?? w);

const SHORT = { nam: 'namestie', zel: 'zeleznicna', zelezn: 'zeleznicna', hl: 'hlavna', aut: 'autobusova', autobus: 'autobusova', nem: 'nemocnica', univ: 'univerzita', obch: 'obchodne', osob: 'osobna', vel: 'velka', razc: 'razcestie', zst: 'zeleznicna stanica', ul: '', st: 'stanica', shop: 'shopping' };
const ROMAN = { ii: '2', iii: '3', iv: '4', dva: '2', tri: '3', three: '3', drei: '3' };
// Added to a name without changing which place it is: "Bratislava hl. st." is Bratislava.
const PLAINLY = new Set(['hlavna', 'stanica', 'zeleznicna', 'autobusova', 'os', 'osobna', 'n', 'hbf']);
const DULL = new Set(['zastavka', 'zastavky', 'zastavke', 'zastavku', 'zastavce', 'ulica', 'ulici', 'ulicu', 'ulice', 'stop', 'street', 'the', 'pri', 'na', 'pod', 'nad', 'za', 'konecna']);

const split = (s) => latin(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean).flatMap((w) => (w in SHORT ? SHORT[w].split(' ') : ROMAN[w] ?? w)).filter(Boolean);
function words(s) {
	const all = split(s);
	const real = all.filter((w) => !DULL.has(w));
	return real.length ? real : all;
}

const ENDS = ['iach', 'ach', 'och', 'ami', 'ymi', 'imi', 'ych', 'ich', 'eho', 'emu', 'ij', 'oho', 'omu', 'ovi', 'aja', 'uju', 'oji', 'ou', 'om', 'em', 'am', 'ej', 'oj', 'oi', 'ii', 'ie', 'ia', 'iu', 'im', 'ym', 'a', 'e', 'i', 'o', 'u', 'y'];
export function stem(w) {
	if (/\d/.test(w)) return w;
	const end = ENDS.find((e) => w.endsWith(e) && w.length - e.length >= 3);
	return end ? w.slice(0, -end.length) : w;
}

// Typing mistakes between two words. Two letters swapped count as one.
function typos(a, b, max) {
	if (Math.abs(a.length - b.length) > max) return max + 1;
	const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
	for (let j = 1; j <= b.length; j++) d[0][j] = j;
	for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
		d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
	}
	return d[a.length][b.length];
}

// Letters that other languages write differently for the same sound: Limbowa, Bratysława, Mitto.
const sound = (w) => w.replace(/w/g, 'v').replace(/y/g, 'i').replace(/([a-z])\1/g, '$1');
// Vowels that come and go: Hlohovec, do Hlohovca; Moravce, do Moraviec.
const bone = (w) => (w.length >= 5 ? w.replace(/(?:ie|e|o|i)([bcdklmnrt])$/, '$1') : w);

function alike(want, has) {
	if (want === has) return 1;
	const [a, b] = [sound(stem(want)), sound(stem(has))];
	// "Trnového" is Trnové, not Trnovo.
	if (a === b) return /(?:eho|emu)$/.test(want) && /o$/.test(has) ? .8 : .97;
	if (Math.min(a.length, b.length) >= 5 && (bone(a) === b || bone(b) === a)) return .96;
	if (/\d/.test(want + has)) return 0;
	const max = a.length >= 7 ? 2 : a.length >= 4 ? 1 : 0;
	const n = max ? typos(a, b, max) : 1;
	const typed = n <= max ? .9 - n * .08 : 0;
	return Math.max(typed, a.length >= 4 && b.startsWith(a) ? .8 : 0, b.length >= 5 && a.startsWith(b) ? .7 : 0);
}

// 0 to 1: how well the name of a stop answers what was said.
export function fits(want, name) {
	const w = words(want);
	const has = words(name);
	if (!w.length || !has.length) return 0;
	const each = w.map((x) => Math.max(...has.map((y) => alike(x, y))));
	const low = Math.min(...each);
	const mean = each.reduce((a, b) => a + b, 0) / w.length;
	const used = has.filter((y) => PLAINLY.has(y) || w.some((x) => alike(x, y) >= .7)).length / has.length;
	return (low < .5 ? mean * .6 : mean) * (.85 + .15 * used);
}

export const SURE = .72;

// What to type into the stop search, from the most exact to the most forgiving. Every word has to be in the name there.
export function queries(want) {
	const all = words(want).map(stem);
	const long = [...all].sort((a, b) => b.length - a.length)[0] ?? '';
	const parts = [];
	for (let i = 1; i + 3 <= long.length && parts.length < 4; i++) parts.push(long.slice(i, i + 3));
	return [[all.join(' ')], all.length > 1 ? all.filter((w) => w.length >= 4) : [], [long.slice(0, 4)], [long.slice(0, 3), ...parts]].map((list) => [...new Set(list)].filter((q) => q.length >= 2)).filter((l) => l.length);
}

const MARKS = [
	[/^(?:(?:main |central |hlavn\S* |centraln\S* |vlakov\S* |zeleznicn\S* |zelezn\S* |glown\S* |holovn\S* |hlavn\S* |zaliznicn\S* )?(?:train |railway |rail )?station|(?:the )?trains?|gare|(?:haupt)?bahnhof|hbf|(?:hlavn\S* |vlakov\S* |zeleznicn\S* )?nadrazi\S*|(?:hlavn\S* |vlakov\S* |zeleznicn\S* )?stanic\S*|zst|(?:dworz?\S*)(?: kolejow\S*| glown\S*)?|(?:foo?|fo)?(?:vasuti ?)?palyaudvar|vasutallomas|allomas|(?:zeleznodorozn\S* |zaliznicn\S* |hlavn\S* |holovn\S* )?vokzal\S*)$/, ['Železničná stanica', 'Hlavná stanica', 'Hlavná železničná stanica', 'Železničné stanice', 'žel. st.', '{city}']],
	[/^(?:(?:central |main )?(?:bus|coach) (?:station|terminal)|autobusov\S* (?:stanic\S*|nadrazi\S*)|busbahnhof|zob|dworz?\S* autobusow\S*|buszpalyaudvar|autobuszallomas|avtovokzal\S*|avtostanci\S*|autobusn\S* vokzal\S*)$/, ['Autobusová stanica', 'Aut. st.', 'aut.st.', 'Autobus. nástupište', 'Autobusové nástupište', '{city}, AS', '{city}, aut. st.', 'Železničná stanica']],
	[/^(?:(?:univer\S*|uni|fakultn\S*|city|mestsk\S*) )?(?:hospital|clinic|emergency(?: room)?|er|(?:fakultn\S* )?nemocnic\S*|pohotovost\S*|krankenhaus|klinik|notaufnahme|szpital\S*|korhaz|likarn\S*|bolnic\S*|hospital\S*|spital)$/, ['Fakultná nemocnica', 'Nemocnica', 'nem.', 'Roosevelt']],
	[/^(?:university|uni|campus|univerzit\S*|universitat|uniwersytet\S*|egyetem|universitet\S*|vysok\S* skol\S*)$/, ['Žilinská univerzita', 'Prešovská univerzita', 'Ekonom. univerzita', 'univerzita', 'STU', 'Univerzitná']],
	[/^(?:airport|letisk\S*|letist\S*|flughafen|lotnisk\S*|repuloter|repter|aeroport\S*|letovist\S*)$/, ['Letisko / Airport', 'Letisko']],
	[/^(?:shopping (?:mall|center|centre)|mall|shopping|shops|nakupn\S* centr\S*|obchodn\S* centr\S*|einkaufszentrum|centrum handlow\S*|galeri\S*|bevasarlokozpont|plaza|torhov\S* centr\S*|torhiveln\S* centr\S*|trc|trts)$/, ['Aupark', 'obch. centrum', 'OC', 'Shopping', 'Nákupné', 'Eperia']],
	[/^(?:police(?: station)?|cops|polici\S*|polizei(?:wache|station)?|policj\S*|komisariat\S*|rendorseg|policij\S*|polizi\S*)$/, ['Polícia', 'Policajné', 'Policajn']],
	[/^(?:(?:city |town |the )?(?:center|centre)|downtown|old town|(?:do )?centr\S*(?: mest\S*)?|mest\S*|stadtmitte|innenstadt|zentrum|stadtzentrum|srodmiesci\S*|belvaros|kozpont|varoskozpont|centr\S* (?:mist\S*|horod\S*))$/, ['Centrum', 'Hlavné námestie', 'Štefánikovo nám.', 'Nám. SNP', 'Štúrovo nám.', 'Mestský úrad']],
	[/^(?:(?:main )?post(?: office)?|post\S*|posta|poczt\S*|pocht\S*|post(?:amt)?)$/, ['Hlavná pošta', 'Veľká pošta', 'Pošta', 'Poštová']],
	[/^(?:(?:swimming )?pool|plavar\S*|kupalisk\S*|schwimmbad|basen\S*|uszoda|basejn\S*)$/, ['Plaváreň', 'Kúpalisko']],
	[/^(?:castle|hrad\S*|burg|schloss|zamek|zamk\S*|var|zam(?:ok|ku))$/, ['Hrad', 'Budatínsky hrad']],
	[/^(?:cemeter\S*|cintorin\S*|hrbitov\S*|friedhof|cmentar\S*|temeto|kladbis\S*|cvintar\S*|kladovyst\S*)$/, ['Cintorín', 'K cintorínu', 'Cintorínska']],
	[/^(?:stadium|stadion\S*|arena)$/, ['Štadión', 'Zimný štadión', 'Športové centrum']],
];

const KINDS = ['station', 'bus', 'hospital', 'university', 'airport', 'mall', 'police', 'center', 'post', 'pool', 'castle', 'cemetery', 'stadium'];
const LINK = new Set(['in', 'im', 'of', 'the', 'near', 'at', 'der', 'die', 'das', 'v', 'vo', 've', 'w', 'we', 'u', 'na', 'pri', 'mesta', 'a']);
const NIVY = /^(?:mlynsk\S* )?niv(?:y|ach|am)?$/;

// Whether these words say the name of that town, in any case, and which words are left over.
function townIn(rest, town) {
	const name = split(town).map((w) => sound(stem(w)));
	const at = rest.findIndex((_, i) => name.every((n, k) => rest[i + k] && (sound(stem(rest[i + k])) === n || (n.length >= 6 && sound(rest[i + k]).startsWith(n)))));
	return at < 0 ? null : rest.filter((_, i) => i < at || i >= at + name.length);
}

// "hospital in Martin" → { Kind: 'hospital', Names, City, Rest: [] }. City only when it was said, Rest are words
// that are neither, null when no landmark was named.
export function landmarkIn(want, cities = []) {
	const all = split(want).filter((w, i) => i || !/^(?:nearest|closest|najblizs\S*|nejblizs\S*)$/.test(w));
	for (let n = all.length; n > 0; n--) for (let i = 0; i + n <= all.length; i++) {
		const k = MARKS.findIndex(([rx]) => rx.test(all.slice(i, i + n).join(' ')));
		if (k < 0) continue;
		const rest = all.filter((w, j) => (j < i || j >= i + n) && !LINK.has(w));
		const City = cities.find((c) => townIn(rest, c.Name)) ?? null;
		return { Kind: KINDS[k], Names: MARKS[k][1], City, Rest: City ? townIn(rest, City.Name) : rest };
	}
	return null;
}

export const km = (a, b) => Math.hypot((a.Lat - b.Lat) * 111, (a.Lon - b.Lon) * 73);
export const tidy = (s) => String(s).replace(/,\s*,/g, ', ').replace(/,(?=\S)/g, ', ').replace(/\s*\*$/, '');
const same = (a, b) => a.length > 0 && a.length === b.length && a.every((w, i) => alike(w, b[i]) >= .95);
const FREIGHT = /\b(?:nakl|cargo|depo|zriad)/;
// Not where anyone who only says "hospital" wants to go.
const OTHER = /veterin|psych|detsk/;
const MAIN = /^(?:poprad tatry|zvolen os|[a-z]+ (?:hl|hbf|keleti))\b/;
const ABROAD = /^zssk:(?!56)/;
const HEART = [/^(?:as|aut|autobus[a-z]*)\b/, /^(?:centrum|nam|stred)/, /^(?:ocu|msu|obecny|kostol|skola|zs)\b/];
const UNSURE = .7;

// The stops a name can mean, the likeliest first. Fit of at least SURE means the name leaves no real doubt; anything
// less has to be asked about. search(q, providers) looks into the timetables, where every word has to be in the name.
// home: the person's town { Name, Lat, Lon, Suggested }. type(p): 'city', 'regional' or 'rail'.
export async function findStops(name, { search, home, cities = [], type = () => '', near = home }) {
	if (latin(name).trim().length < 2) return [];
	const mark = landmarkIn(name, cities);
	const plain = latin(tidy(name)).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
	const spoken = words(name);
	// "Bystrica" said in Banská Bystrica.
	const own = home && spoken.length === 1 && split(home.Name).length > 1 && split(home.Name).some((w) => alike(spoken[0], w) >= .95) ? home.Name : name;
	const want = words(own);
	const got = new Map();
	const add = (p, Fit, Rank) => {
		const id = p.Stops.join();
		if (Fit >= .55 && (got.get(id)?.Rank ?? -9) < Rank) got.set(id, { ...p, Fit, Rank });
	};
	const far = (p) => (home ? km(p, home) : 0);
	const close = (p) => Math.max(0, .12 - far(p) / 210) - Math.min(near ? km(p, near) : 0, 100) / 5000;

	// How well a stop answers the name as it was said.
	const judge = (p) => {
		const rail = type(p) === 'rail';
		const text = latin(tidy(p.Name));
		const parts = text.split(rail ? /, | ?- ?/ : ', ').map((x) => words(x));
		const has = words(text);
		const each = want.map((w) => Math.max(...has.map((y) => (alike(w, y) >= .95 || ((w[0] === y[0] || (w.length >= 7 && y[1] === w[0])) && Math.min(w.length, y.length) >= 5) ? alike(w, y) : 0))));
		if (Math.min(...each) < (want.length > 1 ? .7 : want[0].length >= 9 ? .73 : .79)) return;
		const mean = each.reduce((a, b) => a + b, 0) / each.length;
		const exact = Math.min(...each) >= .95;
		const mine = home && same(parts[0], words(home.Name));
		const rest = has.filter((y) => !PLAINLY.has(y) && !want.some((w) => alike(w, y) >= .95) && !(mine && words(home.Name).includes(y)) && !(y === 'namestie' && want.some((w) => has.includes(w))));
		const first = same(want, parts[0]) || same(want, parts[0].filter((x) => !PLAINLY.has(x)));
		const part = parts.some((x) => same(want, x));
		const freight = FREIGHT.test(text) && !FREIGHT.test(plain);
		const abroad = p.Stops.some((x) => ABROAD.test(x));
		const sure = !freight && !(abroad && want.length === 1 && !MAIN.test(text.replace(/[^a-z0-9]+/g, ' '))) && (exact ? !rest.length || first || (part && (mine || type(p) === 'city')) || (want.length > 1 && rest.length < 2 && (mine || type(p) === 'city')) : want.length > 1 && mean >= .9 && !rest.length);
		if (!sure && !first && want.length === 1 && far(p) > 25) return;
		const inner = first && parts.length > 1 ? parts.slice(1).flat().join(' ') : '';
		const heart = inner ? HEART.findIndex((x) => x.test(inner)) : -1;
		const Rank = mean + (sure ? .3 : 0) + close(p) + (type(p) === 'city' ? .02 : 0) + (MAIN.test(text.replace(/[^a-z0-9]+/g, ' ')) ? .12 : 0) + (rail && first && far(p) > 8 ? .06 : 0) + (heart >= 0 ? .05 - heart * .012 : inner && type(p) !== 'city' ? -.1 : 0) - rest.length * .02 - (freight ? .5 : 0) - (abroad ? .15 : 0);
		add(rest.length && sure && !first ? { ...p, Loose: true } : p, sure ? Math.max(.85, mean - rest.length * .02) : Math.min(UNSURE, mean * .85), Rank);
	};
	const look = async (q, take) => (await search(q)).forEach(take);
	const best = () => Math.max(0, ...[...got.values()].map((p) => p.Fit));
	// "Nové Mesto" is part of the names of two places: neither is sure.
	const list = () => {
		const all = [...got.values()].sort((a, b) => b.Rank - a.Rank);
		if (all[0]?.Loose && all.some((p) => p !== all[0] && p.Fit >= SURE && p.Rank > all[0].Rank - .1 && km(p, all[0]) > .3)) all[0] = { ...all[0], Fit: UNSURE };
		return all;
	};

	const nivy = home?.Name === 'Bratislava' && NIVY.test(plain);
	const known = nivy ? { Kind: 'bus', Names: ['Autobusová stanica'], City: null, Rest: [] } : mark;
	if (known && !(known.City && known.City !== home && known.Kind === 'castle')) {
		// The very name of a stop here comes before any landmark: "Poštová", "Nemocnica Ružinov".
		if (!nivy) for (const p of await search(plain)) if (latin(tidy(p.Name)).replace(/[^\p{L}\p{N}]+/gu, ' ').trim() === plain && far(p) < 15) add(p, 1, 2 + close(p));
		if (got.size) return list();
		if (!known.Rest.length || known.City) {
			const found = await marked(known, { search, home: known.City ?? home, away: known.City && known.City !== home, asked: !!known.City, cities, type });
			if (found.length) return found;
			// Only the station of a town can stand in for something it does not have.
			return [];
		}
	}
	await look(plain, judge);
	if (best() < SURE) for (const tier of queries(own)) {
		await Promise.all(tier.map((q) => look(q, judge)));
		if (best() >= SURE) break;
	}
	// "train station in Zvolen": a town that is not among the big ones.
	if (best() < SURE && known?.Rest.length && known.Kind !== 'center') {
		const town = known.Rest.join(' ');
		const there = (await search(stem(known.Rest[0]))).filter((p) => same(known.Rest, words(tidy(p.Name).split(/, | ?- ?/)[0]).filter((x) => !PLAINLY.has(x))));
		const hits = there.map((p) => ({ p, Fit: Math.max(0, ...known.Names.filter((n) => !n.includes('{')).map((n) => fits(`${town} ${n}`, tidy(p.Name)))) })).filter((x) => x.Fit >= .9);
		if (known.Kind === 'bus') for (const p of there) if (/\bas$|aut/.test(latin(p.Name))) hits.push({ p, Fit: .95 });
		if (known.Kind === 'station') for (const p of there) if (type(p) === 'rail' && !FREIGHT.test(latin(p.Name))) hits.push({ p, Fit: .96 - words(p.Name).filter((x) => !PLAINLY.has(x)).length * .02 });
		got.clear();
		for (const { p, Fit } of hits) add(p, Fit, Fit);
	}
	return list();
}

// The trip out of all readings of a text: the first that is certain, or the best one to ask about. route(reading)
// finds the stops. A start that was named must not be dropped just because no stop is called that.
export async function settle(said, route) {
	const firm = said.filter((r) => !r.Weak);
	let maybe = null;
	for (const r of firm.slice(0, 4)) {
		if (firm[0].From && !r.From) continue;
		const x = await route(r);
		if (x && (!maybe || (maybe.Missing && !x.Missing) || (!!maybe.Missing === !!x.Missing && x.Fit > maybe.Fit + .1))) maybe = x;
		if (maybe && !maybe.Missing && maybe.Fit >= SURE) break;
	}
	return maybe;
}

// A landmark in one town. Stops of other places never count as sure, and those far out do not count at all.
async function marked({ Kind, Names }, { search, home, away, asked, cities, type }) {
	if (!home) return [];
	const town = words(home.Name);
	const from = away ? home.Suggested : undefined;
	const out = new Map();
	const label = (p) => (away && !latin(p.Name).includes(latin(home.Name)) ? { ...p, Name: `${home.Name}, ${tidy(p.Name)}` } : p);
	const put = (p, Fit) => {
		const id = p.Stops.join();
		if ((out.get(id)?.Fit ?? 0) < Fit) out.set(id, { ...label(p), Fit, Rank: Fit - km(p, home) / 1000 + (type(p) === 'city' ? .02 : 0) });
	};
	const reach = Kind === 'airport' ? 16 : 12;
	const stops = await Promise.all(Names.map((n) => search(latin(n.replace('{city}', home.Name).replace(/,/g, '')), from)));
	stops.forEach((list, i) => {
		const own = Names[i] === '{city}';
		for (const p of list) {
			const d = km(p, home);
			const text = latin(tidy(p.Name));
			const parts = text.split(', ');
			const foreign = type(p) !== 'city' && parts.length > 1 && !same(words(parts[0]), town);
			if (own ? type(p) !== 'rail' : false) continue;
			if (d > reach || FREIGHT.test(text) || (Kind === 'hospital' && OTHER.test(text))) continue;
			const bare = words(text).filter((w) => !town.includes(w)).join(' ') || text;
			const raw = own ? (same(words(text).filter((x) => !PLAINLY.has(x)), town) || MAIN.test(text.replace(/[^a-z0-9]+/g, ' ')) ? 1 : 0) : fits(Names[i].replace('{city}', ''), bare);
			if (raw < (Kind === 'center' ? .95 : .84)) continue;
			let Fit = own ? .96 : raw * (.98 - i * .012);
			// Someone else's center, station or hospital.
			if (Kind !== 'airport' && (foreign || d > 5)) {
				if (Kind !== 'hospital') continue;
				Fit = Math.min(Fit, UNSURE);
			}
			put(p, Fit);
		}
	});
	let found = [...out.values()];
	if (Kind === 'center' && !found.length) return [{ Name: `${home.Name}, centrum`, Stops: [`${home.Lat},${home.Lon}`], Lat: home.Lat, Lon: home.Lon, Modes: [], Lines: [], Providers: [], Fit: .9, Rank: 1 }];
	// Most people who say only "the airport" fly from Bratislava, so that one is always offered too.
	// Košice has an airport of its own that no timetable here serves.
	const flight = Kind === 'airport' && !asked && !['Bratislava', 'Košice'].includes(home.Name) ? cities.find((c) => c.Name === 'Bratislava') : null;
	if (flight) {
		found = found.map((p) => ({ ...p, Fit: UNSURE }));
		for (const p of (await search('letisko airport', flight.Suggested)).slice(0, 1)) found.push({ ...p, Name: `Bratislava, ${p.Name}`, Fit: UNSURE, Rank: .5 });
	}
	found.sort((a, b) => b.Rank - a.Rank);
	const top = found[0];
	// Several of them in town, none more likely: which one has to be asked.
	const plainly = (p) => words(p.Name).filter((w) => !town.includes(w)).join(' ');
	const rivals = found.filter((p) => p.Fit > top.Fit - .05 && km(p, top) > .6 && plainly(p) !== plainly(top));
	return rivals.length && !['station', 'bus', 'airport', 'center'].includes(Kind) ? found.map((p) => ({ ...p, Fit: Math.min(p.Fit, UNSURE) })) : found;
}

// "hospital" or "Bahnhof" is no name of a stop. Gives the names such places have here, or null.
export function landmark(want, city = '') {
	const s = latin(want).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^(?:the|a|an|der|die|das|dem|den|az|nearest|closest|najblizsi\S*|nejblizsi\S*) /, '');
	const near = city ? s.replace(new RegExp(` ?(?:in|v|vo|ve|w) ?${stem(latin(city))}\\S*$| ${stem(latin(city))}\\S*$|^${stem(latin(city))}\\S* `), '') : s;
	const hit = MARKS.find(([rx]) => rx.test(s) || rx.test(near));
	return hit ? hit[1].map((n) => n.replace('{city}', city)).filter(Boolean) : null;
}

// How a name sounds, for text that a machine wrote down from speech: Vranie, Vranje, Wranye, Franie.
const ear = (w) => sound(w).replace(/[jy]/g, 'i').replace(/i+e/g, 'e').replace(/^[fb]/, 'v').replace(/ch|h/g, 'h').replace(/[gq]/g, 'k').replace(/d/g, 't').replace(/z/g, 's').replace(/([a-z])\1/g, '$1');
// 0 to 1. The beginning of a word is heard best, so it counts more.
function alikeBySound(a, b) {
	if (!a || !b) return 0;
	const plain = 1 - typos(a, b, 99) / Math.max(a.length, b.length);
	let k = 0;
	while (k < 4 && a[k] && a[k] === b[k]) k++;
	return plain + (1 - plain) * k * .12 - (k < 2 ? .15 : 0);
}

// Stops around the person that sound like what was heard, the closest sound first. town: left out of the names.
export function soundsLike(said, stops, town = '') {
	const heard = words(said).filter((w) => !words(town).includes(w));
	if (heard.join('').length < 4) return [];
	const forms = (list) => [ear(list.join('')), ear(list.map(stem).join(''))];
	const want = forms(heard);
	const out = new Map();
	for (const p of stops) {
		const own = tidy(p.Name).split(', ').map((x) => words(x)).filter((x) => x.join(' ') !== words(town).join(' '));
		const Sound = Math.max(0, ...own.filter((x) => x.join('').length >= 4).flatMap((x) => forms(x)).flatMap((x) => want.map((w) => (w[0] === x[0] ? alikeBySound(w, x) : 0))));
		const key = latin(tidy(p.Name));
		if (Sound >= .6 && (out.get(key)?.Sound ?? 0) < Sound) out.set(key, { ...p, Sound });
	}
	return [...out.values()].sort((a, b) => b.Sound - a.Sound);
}

// Names worth telling the speech recognition: quarters and villages, which it does not know, before streets, which it does.
export function hintNames(stops, town = '', most = 480) {
	const names = [...new Set(stops.map((p) => tidy(p.Name).split(', ').filter((x) => x !== town)[0]).filter((x) => x && /^[\p{L}][\p{L} .-]{2,24}$/u.test(x)))];
	const street = (x) => (/(?:ova|sk[aá]|ck[aá]|n[aá]|eho|ého)$/i.test(x) || /nám\.|žel\.|ul\./.test(x) ? 1 : 0) + (x.includes(' ') ? 1 : 0);
	let size = 0;
	return names.sort((a, b) => street(a) - street(b) || a.localeCompare(b, 'sk')).filter((x) => (size += x.length + 2) <= most);
}
