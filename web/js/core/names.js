// Finds which stop a person means: without diacritics, in any case of the word, with typos, or as a landmark.
const CYR = { а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', ё: 'e', є: 'e', ж: 'z', з: 'z', и: 'i', і: 'i', ї: 'i', й: 'j', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'ch', ц: 'c', ч: 'c', ш: 's', щ: 'st', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'u', я: 'a' };
const PLAIN = { ł: 'l', ß: 'ss', đ: 'd', ø: 'o' };

export const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[łßđø]/g, (c) => PLAIN[c]);
// Towns that other languages call something else.
const ALIAS = { hauptbahnhof: 'hbf', wieden: 'wien', viden: 'wien', vienna: 'wien', becs: 'wien', viedne: 'wien', prag: 'praha', prague: 'praha', praga: 'praha', prahy: 'praha', budapeszt: 'budapest', budapesti: 'budapest', kassa: 'kosice', koshice: 'kosice', kaschau: 'kosice', eperjes: 'presov', prasiv: 'presov', prasev: 'presov', preschau: 'presov', pressburg: 'bratislava', pozsony: 'bratislava', presporok: 'bratislava', nyitra: 'nitra', neutra: 'nitra', nagyszombat: 'trnava', tyrnau: 'trnava', trencsen: 'trencin', trentschin: 'trencin', zsolna: 'zilina', sillein: 'zilina', zhilina: 'zilina', poprad: 'poprad', besztercebanya: 'banska bystrica', neusohl: 'banska bystrica' };
export const latin = (s) => fold(String(s ?? '').normalize('NFC').toLowerCase().replace(/[иы]й(?![а-яёєіїґ])/g, 'y').replace(/[а-яёєіїґ]/g, (c) => CYR[c] ?? c)).replace(/[a-z]+/g, (w) => ALIAS[w] ?? w);

const SHORT = { nam: 'namestie', zel: 'zeleznicna', zelezn: 'zeleznicna', hl: 'hlavna', aut: 'autobusova', autobus: 'autobusova', nem: 'nemocnica', univ: 'univerzita', obch: 'obchodne', vel: 'velka', razc: 'razcestie', zst: 'zeleznicna stanica', ul: '', st: 'stanica' };
const ROMAN = { ii: '2', iii: '3', iv: '4' };
// Added to a name without changing which place it is: "Bratislava hl. st." is Bratislava.
const PLAINLY = new Set(['hlavna', 'stanica', 'zeleznicna', 'autobusova']);
const DULL = new Set(['zastavka', 'zastavky', 'zastavke', 'zastavku', 'zastavce', 'ulica', 'ulici', 'ulicu', 'ulice', 'stop', 'street', 'the', 'pri', 'na', 'pod', 'nad', 'za', 'konecna']);

const split = (s) => latin(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean).flatMap((w) => (w in SHORT ? SHORT[w].split(' ') : ROMAN[w] ?? w)).filter(Boolean);
function words(s) {
	const all = split(s);
	const real = all.filter((w) => !DULL.has(w));
	return real.length ? real : all;
}

const ENDS = ['iach', 'ach', 'och', 'ami', 'ymi', 'imi', 'ych', 'ich', 'eho', 'emu', 'oho', 'omu', 'ovi', 'aja', 'uju', 'oji', 'ou', 'om', 'em', 'am', 'ej', 'oj', 'oi', 'ii', 'ie', 'ia', 'iu', 'im', 'ym', 'a', 'e', 'i', 'o', 'u', 'y'];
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

function alike(want, has) {
	if (want === has) return 1;
	const [a, b] = [stem(want), stem(has)];
	if (a === b) return .97;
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

// "hospital" or "Bahnhof" is no name of a stop. Gives the names such places have here, or null.
export function landmark(want, city = '') {
	const s = latin(want).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^(?:the|a|an|der|die|das|dem|den|az|nearest|closest|najblizsi\S*|nejblizsi\S*) /, '');
	const near = city ? s.replace(new RegExp(` ?(?:in|v|vo|ve|w) ?${stem(latin(city))}\\S*$| ${stem(latin(city))}\\S*$|^${stem(latin(city))}\\S* `), '') : s;
	const hit = MARKS.find(([rx]) => rx.test(s) || rx.test(near));
	return hit ? hit[1].map((n) => n.replace('{city}', city)).filter(Boolean) : null;
}
