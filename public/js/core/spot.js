import { ALIAS, landmarkIn, latin, stem, tidy } from './names.js';

// Finds the names of real stops inside speech that was written down by a machine: split, joined and misspelled, by
// how they sound. Then the words around them tell which one is the start and which the destination.

// One letter for each sound, whatever language the spelling comes from: Schilina, Shaca, Coal Iba, Vroot Key.
export function ear(s) {
	return s.replace(/tsch|tch|cz/g, 'c').replace(/sch|sh|sz/g, 's').replace(/zh|rz/g, 'z').replace(/t[sz]|z(?=z)/g, 'c').replace(/dz/g, 'c').replace(/ck/g, 'k').replace(/ph/g, 'f').replace(/oo|ou/g, 'u').replace(/ee|ea/g, 'i').replace(/w/g, 'v').replace(/x/g, 'ks').replace(/q/g, 'k').replace(/th/g, 't')
		.replace(/ch/g, 'h').replace(/[jy]/g, 'i').replace(/i+(?=[aeou])/g, 'i').replace(/([a-z0-9])\1+/g, '$1');
}

const SOFT = new Map();
for (const [pair, cost] of [['bp', .35], ['dt', .3], ['gk', .35], ['gh', .4], ['hk', .5], ['fv', .3], ['sz', .25], ['cs', .4], ['ck', .5], ['cz', .45], ['ie', .3], ['ao', .4], ['ou', .35], ['ae', .4], ['eo', .55], ['iu', .5], ['ai', .6], ['au', .5], ['eu', .6], ['io', .6], ['mn', .4], ['lr', .6], ['bv', .5], ['ct', .5]]) SOFT.set(pair, cost).set(pair[1] + pair[0], cost);
const VOWEL = new Set('aeiou');
const drop = (c) => (VOWEL.has(c) ? .55 : c === 'h' || c === 'i' ? .5 : 1);

// How far two sounds are apart, given up once it is over the limit.
function apart(a, b, limit) {
	let prev = [0];
	for (let j = 1; j <= b.length; j++) prev[j] = prev[j - 1] + drop(b[j - 1]);
	for (let i = 1; i <= a.length; i++) {
		const row = [prev[0] + drop(a[i - 1])];
		let low = row[0];
		for (let j = 1; j <= b.length; j++) {
			const x = a[i - 1], y = b[j - 1];
			row[j] = Math.min(prev[j - 1] + (x === y ? 0 : SOFT.get(x + y) ?? 1), prev[j] + drop(x), row[j - 1] + drop(y));
			if (row[j] < low) low = row[j];
		}
		if (low > limit) return limit + 1;
		prev = row;
	}
	return prev[b.length];
}

// Which kinds of consonants are in a word. Two words that differ in many cannot be the same name.
const KIND = { b: 1, p: 1, v: 1, f: 1, d: 2, t: 2, g: 4, k: 4, h: 4, s: 8, c: 8, z: 8, m: 16, n: 16, l: 32, r: 64 };
const masks = new Map();
function mask(k) {
	let m = masks.get(k);
	if (m === undefined) {
		m = 0;
		for (const c of k) m |= KIND[c] ?? (c >= '0' && c <= '9' ? 128 : 0);
		if (masks.size > 20000) masks.clear();
		masks.set(k, m);
	}
	return m;
}

// Everything in the index that sounds like the key.
function alikes(key, index) {
	const old = index.Seen.get(key);
	if (old) return old;
	const m = mask(key), out = new Map();
	for (const [k, list] of index.Kinds) {
		let x = k ^ m;
		x &= x - 1;
		if (x & (x - 1)) continue;
		for (const { K, X } of list) {
			const s = closeness(key, K, X.Part ? Math.max(.93, FLOOR(X.Size)) : FLOOR(X.Size));
			if (s && s > (out.get(X) ?? 0)) out.set(X, s);
		}
	}
	if (index.Seen.size > 3000) index.Seen.clear();
	index.Seen.set(key, out);
	return out;
}

function closeness(a, b, floor) {
	if (a === b) return 1;
	const n = Math.max(a.length, b.length), most = n * (1 - floor) + .001;
	if (Math.abs(a.length - b.length) * .5 > most) return 0;
	const x = mask(a) ^ mask(b);
	if (x && (x & (x - 1)) && ((x & (x - 1)) & ((x & (x - 1)) - 1))) return 0;
	const d = apart(a, b, most);
	return d > most ? 0 : 1 - d / n - (a[0] !== b[0] && !SOFT.has(a[0] + b[0]) ? .06 : 0);
}

const list = (s) => new Set(s.split(' '));
// Words that are never a stop by themselves.
const COMMON = list('ono pol polovica bukvu bukva pismeno slovensko slovensku beeil dich noch pole poli zavod zavode zavodu zavodi fabrika fabrike tovaren tovarne a i o u v z s k aj ale ako aky by bo co ci cez dnes do ho hej ja je jak jedno kde ked ktory ktorym len mi mna mne moj my na nad nam nas nejak nejaky nic nie no od odtial okolo on ona oni ono pani po pod potom pre pred pri prosim sa si so som sme ste su ta tak tam ten tento teraz teda to tu tuto ty uz uzko vas vo vsetko za zo zase ze zajtra rano vecer obed hned rychlo autobus autobusom bus busom vlak vlakom trolejbus trolejbusom elektricka linka linkou spoj spojenie cesta cestu zastavka zastavku zastavke zastavky ulica ulicu ulice namestie dedina dediny mesto mesta meste skola skoly byt byva byvam ide idem ideme ist isiel isla chcem chceme chcel chcela potrebujem potrebujeme musim musime mozem dostat dostanem dostaneme dostanete vystupit vystupim nastupit nastupujem nastupujeme prestupit prestup stojim stojime cakam cakame sedim nachadzam niekde niekam najst najblizsi najblizsia ahoj dobry den vecer dakujem diky pomoc pomozte robota roboty robote praca prace domov dom doma babka babke mama mame deti detmi kamarat kamaratke strateny stratena stratil stratila meskam ponahlam hodin hodine hodinu minut priamo smer smerom dalej este lebo alebo mozno neviem vediet viete povedz povedal povedala myslim hovorim volaju '
	+ 'the a an i im am is are at in on to from of for and or but by with near next me my we you it this that there here where how when what which can could would should will want need get go going take bring way bus train tram stop street village town city station please help thanks thank hello hi hey sorry lost now today tomorrow morning evening oclock pm it its be have has got just really right left some any one two not dont do does '
	+ 'ich bin wir sind von vom nach zum zur zu mit bus zug der die das den dem ein eine einen und oder aber ist es mir mich uns bitte danke hallo wie komme kommen fahren fahre will mochte muss brauche jetzt heute morgen abend uhr hier dort wo stehe warte strasse haltestelle dorf stadt '
	+ 'jsem jsme jste jak bych chci chteli potrebuji potrebuju musim jet jit dostanu prosim dekuji dobry ted zitra zastavce ulici '
	+ 'jestem jestesmy chce chcialbym chcialabym potrzebuje musze jechac dojechac dostac prosze dziekuje dzien teraz jutro przystanek ulicy '
	+ 'vagyok vagyunk szeretnek szeretnenk akarok kell menni mennem eljutni hogyan hogy jutok jo napot kivanok most holnap megallo megalloban utca es egy az ez nem igen kerem koszonom '
	+ 'ia mi mene nam meni potribno treba choci chocu choceli ide iidu iihati ak kak kudi kuda de hde zaraz seichas pozalujsta bud laska dakuiu spasibo dopomozit pomohite zupinka ostanovka avtobus poizd poiezd');

const cue = (s, east = '') => new RegExp(`^(?:${s}${east ? `|${east.split(' ').map(latin).join('|')}` : ''})$`);
const FROM = cue('start|abfahrt|z|zo|ze|od|odo|spod|spred|spoza|from|leaving|departing|starting|von|vom|ab|aus|ot|iz|s|so|vid|zpod|sprzed|spod', 'із з зі від од из с со от');
const TO = cue('ciel|ciela|ziel|destination|ciel|ciela|ziel|destination|do|na|k|ku|ke|ci|smer|smerom|az|to|towards|toward|into|reach|nach|zum|zur|zu|richtung|bis|ins|dla|kierunek|kierunku', 'до к ко');
const AT = cue('na|v|vo|ve|pri|u|pred|za|vedla|kolo|blizko|nedaleko|at|in|near|by|on|outside|around|beside|next|am|an|im|bei|beim|vor|neben|w|we|przy|kolo|obok|bilia|bila|vozle|okolo|pid|pod', 'на в во у біля около возле при под рядом');
const BE = cue('budem|budeme|som|sme|su|utknalem|zustal|zostal|ostal|ostala|zostala|finished|landed|started|wychodze|stojim|stojime|cakam|cakame|sedim|sedime|nachadzam|nachadzame|nastupujem|nastupujeme|nastupim|trcim|uviazol|uviazla|zasekol|zasekla|vystupil|vystupila|prave|ia|mii|jsem|jsme|cekam|cekame|im|am|were|stuck|standing|waiting|staying|currently|sitting|lost|stranded|bin|sind|stehe|stehen|warte|warten|sitze|befinde|hange|jestem|jestesmy|stoje|stoimy|czekam|czekamy|vagyok|vagyunk|allok|allunk|varok|varunk|stoiu|stoimo|stoim|cekaiu|zdu|znahodzus|nahozus|zastriah|zastriala|ia|mii', 'стою стоїмо стоим знаходжусь знаходимось нахожусь находимся зараз сейчас застряг застрягла застряли жду чекаю чекаємо вийшов вышел вышла приїхав приехал спустились');
// Where somebody works, lives or is awaited: the start only when nothing else is.
const HOME = cue('bivam|bivame|loading|unloading|koncim|skoncil|skoncila|vyjdem|idem z|byvam|byvame|pracujem|pracujeme|robim|robime|zacinam|caka|cakaju|lezi|mam|mame|objednali|stretneme|bydlim|bydlime|pracuji|pracuju|delam|mieszkam|pracuje|working|work|live|living|hotel|airbnb|booking|parked|meeting|appointment|arbeite|wohne|wohnen|termin|lakom|lakunk|dolgozom|zivemo|zivu|pracuiu|zyvu|robota|rabotaiu', 'живу живемо живем працюю работаю робота работа зміни смены чекає ждет');
const WANT = cue('prist|domov|domu|heim|haza|mochten|see|visit|zoberte|zober|vezmi|vezmite|chcem|chceme|chcel|chcela|chceli|potrebujem|potrebujeme|musim|musime|idem|ideme|ist|dostat|dostanem|dostaneme|potrebuji|potrebuju|chci|chteli|chtel|chtela|musime|jet|jit|dostanu|want|need|go|going|get|getting|take|bring|heading|travel|drive|reach|must|have|mochte|will|muss|mussen|brauche|komme|kommen|fahren|fahre|wollen|chce|chcemy|chcialbym|chcialabym|potrzebuje|musze|musimy|jechac|jade|dojechac|dostac|szeretnek|szeretnenk|akarok|akarunk|kell|menni|mennem|megyek|megyunk|eljutni|jutok|potribno|treba|hocu|hocemo|hotiv|hotila|hotel|hotela|mushu|idu|iidu|iidemo|iihati|ehat|nuzno|nado|dobratisia|dobratsa|popast|vystupim', 'треба потрібно нужно надо хочу хочемо хотим хотів хотела хотели мушу маю іду їду едем еду іхати їхати доїхати доехать ехать дістатися добраться попасть потрапити везіть везите поехать поїхати отвезите побачити');
const OR = cue('alebo|abo|bud|ci|nebo|or|either|oder|albo|vagy|або|ili|libo|chi');
// "X, and from there...": X is the start.
const THEN = cue('odtial|odtud|stamtad|onnan|onnet|dalej|dal|potom|dalse|zvidti|ottuda|dalse|weiter|dorthin', 'звідти оттуда далі дальше');
const NO = cue('nie|ne|not|dont|nicht|kein|keine|nem|ni|net', 'не ні нет');
// Towns people name wherever they are. Praha and Wien count as well.
const FAR = 'Bratislava|Košice|Prešov|Žilina|Banská Bystrica|Nitra|Trnava|Trenčín|Martin|Poprad|Prievidza|Zvolen|Považská Bystrica|Michalovce|Nové Zámky|Spišská Nová Ves|Komárno|Humenné|Levice|Bardejov|Liptovský Mikuláš|Lučenec|Piešťany|Ružomberok|Topoľčany|Čadca|Trebišov|Rimavská Sobota|Partizánske|Vranov nad Topľou|Dunajská Streda|Pezinok|Šaľa|Hlohovec|Senica|Brezno|Snina|Nové Mesto nad Váhom|Dolný Kubín|Rožňava|Púchov|Bánovce nad Bebravou|Handlová|Malacky|Kežmarok|Galanta|Stará Ľubovňa|Detva|Skalica|Senec|Levoča|Námestovo|Tvrdošín|Turčianske Teplice|Kremnica|Banská Štiavnica|Žiar nad Hronom|Šamorín|Štúrovo|Nitra|Kysucké Nové Mesto|Bytča|Rajec|Vrútky|Praha|Brno|Ostrava|Olomouc|Zlín|Břeclav|Wien|Budapest|Kraków|Katowice|Zakopane|Bohumín|Česká Třebová|Hradec Králové|Pardubice|Užhorod|Čop|Berlin|Zürich'.split('|');

const HU_FROM = /(?:rol|bol|tol|nal|ban|ben|on|en|n)$/;
const HU_AWAY = /(?:rol|bol|tol)$/;
const HU_TO = /(?:ra|re|ba|be|hoz|hez|ig)$/;
const HU_END = /(?:rol|bol|tol|nal|nel|ban|ben|hoz|hez|ra|re|ba|be|ig|on|en)$/;

export const BREAK = '<<';

const NUMBER = { jedna: '1', dva: '2', dve: '2', dvojka: '2', tri: '3', styri: '4', two: '2', three: '3', four: '4', zwei: '2', drei: '3', dwa: '2', trzy: '3', ii: '2', iii: '3', iv: '4' };
const SAID = { knm: 'kysucke nove mesto', allatkert: 'zoo', tiergarten: 'zoo', zoopark: 'zoo', zoologicka: 'zoo', zimak: 'zimny stadion', zimaku: 'zimny stadion', tesca: 'tesco', tescu: 'tesco', tescom: 'tesco', autobusovka: 'autobusova stanica', autobusovky: 'autobusova stanica', autobusovku: 'autobusova stanica', autobusovke: 'autobusova stanica', autobusbahnhof: 'autobusova stanica', stancia: 'stanica', stanciia: 'stanica', stancii: 'stanica', stanciu: 'stanica', museum: 'muzeum', eisenbahnmuseum: 'zeleznicne muzeum', national: 'narodny', railway: 'railway', statue: 'socha', cave: 'jaskyna', theatre: 'divadlo', theater: 'divadlo', teatr: 'divadlo', szinhaz: 'divadlo', bridge: 'most', brucke: 'most', hid: 'most', garden: 'zahrada', gardens: 'zahrada', garten: 'zahrada', botanical: 'botanicka', botanischer: 'botanicka', presidential: 'prezidentska', monastery: 'klastor', kloster: 'klastor', klasztor: 'klastor', cemetery: 'cintorin', friedhof: 'cintorin', junction: 'razcestie', factory: '', fabryka: '', roosevelt: 'roosevelt', roosvelt: 'roosevelt', roosvelte: 'roosevelt', rooseveltova: 'roosevelt', rooseveltovej: 'roosevelt', rooseveltky: 'roosevelt', velkej: 'velkej', poliklinika: 'poliklinika', autobusak: 'autobusova stanica', autobusaku: 'autobusova stanica', autobusaka: 'autobusova stanica', autobusky: 'autobusova stanica', autobusku: 'autobusova stanica', autobuska: 'autobusova stanica', autobusovu: 'autobusova stanica', autobusovej: 'autobusova stanica', zeleznicnu: 'zeleznicna stanica', zeleznicnej: 'zeleznicna stanica', buszallomas: 'buszpalyaudvar', buszallomasra: 'buszpalyaudvar', buszallomasrol: 'buszpalyaudvarrol', szpital: 'nemocnica', krematoriu: 'krematorium', busak: 'autobusova stanica', hlavak: 'hlavna stanica', hlavaku: 'hlavna stanica', hlavaka: 'hlavna stanica', hlavnej: 'hlavnej', fakultka: 'nemocnica', fakultky: 'nemocnica', fakultku: 'nemocnica', fakultke: 'nemocnica', spital: 'nemocnica', spitala: 'nemocnica', spitalu: 'nemocnica', spitali: 'nemocnica', ikey: 'ikea', ikeu: 'ikea', ikei: 'ikea', kie: 'kia', kii: 'kia', kiu: 'kia', ufo: 'most snp', pressburger: '', volkswagen: 'volkswagen', vw: 'volkswagen', jaguar: 'jlr', jaguaru: 'jlr', jaguari: 'jlr', autovokzal: 'avtovokzal', autovokzalu: 'avtovokzal', avtobusna: 'autobusova stanica', sqare: 'namestie', square: 'namestie', namestje: 'namestie', namestia: 'namestie', namesti: 'namestie', platz: 'namestie', plac: 'namestie', ter: 'namestie' };
const SHORT = { prezident: 'prezidentska', spis: 'spisska', nam: 'namestie', zel: 'zeleznicna', aut: 'autobusova', nem: 'nemocnica', vel: 'velka', razc: 'razcestie', ul: '', st: 'stanica', sv: 'svateho', gen: 'generala', horn: 'horne', hor: 'horne', lietav: 'lietavska', povaz: 'povazsky' };
// Streets named after a day: "dvadsiateho deviateho augusta" is "29. augusta".
const DAY = { prv: 1, druh: 2, tret: 3, stvrt: 4, piat: 5, siest: 6, siedm: 7, osm: 8, deviat: 9, desiat: 10, jedenast: 11, sedemnast: 17 };
const day = (s) => s.replace(/(?:(dvadsiat|tridsiat)(?:y|e|eho|ej|a) )?(?:(prv|druh|tret|stvrt|piat|siest|siedm|osm|deviat|desiat|jedenast|sedemnast)(?:y|i|e|eho|ieho|ej|a) )(?=(?:januar|februar|marc|april|maj|jun|jul|august|septemb|oktob|novemb|decemb)[a-z]*)/g, (_, ten, one) => `${(ten === 'dvadsiat' ? 20 : ten ? 30 : 0) + DAY[one]} `)
	.replace(/(^| )auto busov/g, '$1autobusov').replace(/(^| )a es(?= |$)/g, '$1autobusova stanica').replace(/(^| )(?:na|v)(?= (?:(?:autobusovej|zeleznicnej|hlavnej|vlakovej) )?(?:stanici|nemocnici|letisku|plavarni|poste|univerzite|policii)(?: |$))/g, '$1vedla').replace(/(^| )(z|zo|na|od|k|ku|do|zo) as(?= |$)/g, '$1$2 autobusova stanica').replace(/sta[ck]j[aei] kolejow[a-z]*|dworz?e?c[a-z]* kolejow[a-z]*/g, 'zeleznicna stanica').replace(/slov[a-z]* n[a-z]* (?:theat[a-z]*|divadl[a-z]*|teatr[a-z]*|szinhaz[a-z]*)/g, 'snd');
const tokens = (s) => day(latin(s)).replace(/avtobus[a-z]* stan[a-z]*/g, 'autobusova stanica').replace(/(?:zeleznic|zaliznic|zelezn|zeleznodoroz)[a-z]* stan[a-z]*/g, 'zeleznicna stanica').replace(/autobusov[a-z]* stan[a-z]*/g, 'autobusova stanica').replace(/autobus[a-z]* (?:nadraz[a-z]*|allomas)/g, 'autobusova stanica').split(/[^\p{L}\p{N}|<]+/u).filter(Boolean).flatMap((w) => (w in SHORT ? SHORT[w] : w in SAID ? SAID[w].split(' ') : w in ALIAS && !/hbf/.test(ALIAS[w]) ? ALIAS[w].split(' ') : NUMBER[w] ?? w)).filter(Boolean);
// "Nem" is Hungarian for "no", not a hospital.
// "To" is "it" in Slovak and "to" in English.
const noEnglish = (w) => (w.some((x) => /^(?:do|na|z|zo|ze|som|sme|je|chcem|idem|ideme|jsem|jsme|jestem|sa|ma|mi|ja|w|ti)$/.test(x)) && !w.some((x) => /^(?:from|the|i|im|want|go|get|need|how|at|is|of|my|we|please)$/.test(x)) ? w.map((x) => (x === 'to' ? 'ono' : x)) : w.some((x) => /^(?:the|im|i|from|want|get)$/.test(x)) ? w.map((x) => (x === 'an' ? 'a' : x)) : w);
const spokenTokens = (s) => tokens(s.replace(/(^| )(nem|st|hor|horn|gen|aut)(?= |$)/g, '$1$2zz')).map((w) => (/^(?:nem|st|hor|horn|gen|aut)zz$/.test(w) ? w.slice(0, -2) : w));
// Dubeň, Dubňa: the last vowel comes and goes.
const short = (w) => (/iec$/.test(w.at(-1)) && w.at(-1).length > 5 ? [ear([...w.slice(0, -1).map(stem), w.at(-1).replace(/iec$/, 'c')].join(''))] : w.at(-1)?.length > 4 && /[^aeiou][eo][bcdklmnprstvz]$/.test(w.at(-1)) ? [ear([...w.slice(0, -1).map(stem), w.at(-1).replace(/[eo](.)$/, '$1')].join(''))] : []);
const keysOf = (w) => [...new Set([ear(w.map(stem).join('')), ear(stem(w.join(''))), ear(w.join('')), ...short(w)])].filter((k) => k.length >= 2);

// Every way people call the stops: the whole name, or the part of it that is not the town.
export function indexStops(stops, town = '') {
	const home = tokens(town).join(' ');
	const out = new Map();
	for (const p of stops) {
		const parts = (town && p.Name.startsWith(`${town}-`) ? p.Name.replace('-', ', ') : tidy(p.Name)).split(', ').map((x) => tokens(x)).filter((x) => x.length);
		const own = parts.length > 1 && parts[0].join(' ') === home ? parts.slice(1) : parts;
		const add = (w, Whole) => {
			const plain = w.join(' ');
			// A stop called "To the station" is not what anyone means by that.
			if (w[0] === 'na' && w[1]?.startsWith('stanic')) return;
			if (plain.length < 2 || (!Whole && w.every((x) => COMMON.has(x)))) return;
			const old = out.get(plain);
			if (!old) out.set(plain, { Plain: plain, Keys: keysOf(w), Words: w.length, Whole, Stops: [p] });
			else {
				old.Stops[Whole && !old.Whole ? 'unshift' : 'push'](p);
				old.Whole ||= Whole;
			}
		};
		add(own.flat(), true);
		if (own.length > 1) own.forEach((w, i) => (i === 0 || w.join('').length >= 5) && add(w, false));
		if (own !== parts) add(parts.flat(), true);
		const real = own.flat().filter((x) => !['namestie', 'ulica'].includes(x));
		if (real.length !== own.flat().length && real.join('').length >= 5) add(real, false);
	}
	// "Kia", "Solinky", "Mobis": one word that belongs to few stops stands for them.
	const lone = new Map();
	for (const p of stops) for (const w of new Set(tidy(p.Name).split(', ').flatMap(tokens))) {
		if (w.length < 3 || COMMON.has(w) || PLAIN.test(w) || /^\d+$/.test(w)) continue;
		// Short ones only when they are letters of a name, like KIA. A first name is no stop.
		if (w.length < 5 && !new RegExp(`(?:^|[^\\p{L}])${w}(?![\\p{L}])`, 'iu').test((p.Name.match(/\p{Lu}{2,}/gu) ?? []).join(' '))) continue;
		if (!lone.has(w)) lone.set(w, []);
		lone.get(w).push(p);
	}
	for (const [w, of] of lone) if (!out.has(w) && w !== home && new Set(of.map((p) => tidy(p.Name))).size <= 6) out.set(w, { Plain: w, Keys: keysOf([w]), Words: 1, Whole: false, Part: true, Stops: of });
	for (const name of FAR) if (tokens(name).join(' ') !== home) {
		const w = tokens(name), plain = w.join(' ');
		if (!out.has(plain)) out.set(plain, { Plain: plain, Keys: keysOf(w), Words: w.length, Whole: true, Far: name, Stops: [{ Name: name, Stops: [`far:${plain}`] }] });
	}
	for (const [short, name] of [['Vranov', 'Vranov nad Topľou'], ['Mikuláš', 'Liptovský Mikuláš'], ['Kubín', 'Dolný Kubín'], ['Bánovce', 'Bánovce nad Bebravou'], ['Šahy', 'Šahy']]) {
		const plain = tokens(short)[0];
		if (!out.has(plain)) out.set(plain, { Plain: plain, Keys: keysOf([plain]), Words: 1, Whole: true, Far: name, Short: true, Stops: [{ Name: name, Stops: [`far:${plain}`] }] });
	}
	if (home && !out.has(home)) out.set(home, { Plain: home, Keys: keysOf(tokens(town)), Words: 1, Whole: true, Home: true, Stops: [{ Name: town, Stops: ['home:'] }] });
	else if (home) out.get(home).Home = true;
	const all = [...out.values()].filter((x) => x.Keys.length).map((x) => ({ ...x, Size: Math.min(...x.Keys.map((k) => k.length)) }));
	all.Kinds = new Map();
	for (const X of all) for (const K of X.Keys) {
		const m = mask(K);
		if (!all.Kinds.has(m)) all.Kinds.set(m, []);
		all.Kinds.get(m).push({ K, X });
	}
	all.Seen = new Map();
	all.Home = home;
	all.Exact = new Map(all.map((x) => [x.Plain, x]));
	return all;
}

// Words many stops share.
const PLAIN = /^(?:namesti|ulic|stanic|zelezn|autobus|hlavn|nemocnic|skol|kostol|cintorin|obec|obecn|urad|jednota|razcest|zastavk|centr|most$|dolny|dolna|dolne|horny|horna|horne|velk|mal[yae]|nov[yae]|star[yae]|vysn|nizn|koniec|sidlisk|sporto|obchodn|konecna|posta|mlyn|potok|park$|hotel|ihrisk|dom$|svat|general|pod$|nad$|pri$|razc|materska|zakladna|krizovatka|pozi?arn|kultur|druzstv|namest|site|hyp$|stred$|zdrav|horar|sad$|ocu$|zst$|szu$|dpm|nam$|sidl)/;

const THING = /^(?:(?:obecny|materska|zakladna) )?(?:namestie|ulica|kostol|cintorin|skola|jednota|razcestie|posta|obec|hotel|most|mlyn|urad|skolka)$/;

const FLOOR = (n) => (n <= 3 ? .99 : n === 4 ? .9 : n === 5 ? .84 : n === 6 ? .8 : n === 7 ? .76 : .72);

// Hours and halves are no places.
const CLOCK = /^(?:jeden|dvan|dvaa?n|trin|strn|patn|sestn|sedem|sedm|siedm|osem|osm|devat|deviat|devit|desat|desiat|deset|dziewi|dziesi|odinad|polnoc|poludn|poled|stvrt|ctvrt|hodin|godin|half|noon|midnight|eight|seven|nine|eleven|twelve|halb|viertel|sieben|zwolf|mittag)/;

const LOOSE = /^(?:station|bus|train|center|centre|centrum|city|main|rail|railway|hlavna|zeleznicna|autobusova)$/;
const loose = (w) => !LOOSE.test(w) && (COMMON.has(w) || FROM.test(w) || TO.test(w) || AT.test(w) || BE.test(w) || WANT.test(w) || HOME.test(w) || CLOCK.test(w));

// Villages that come in twos: Horný and Dolný Hričov.
const TWIN = /^(?:horn|doln|nizn|vysn|velk|mal|star|nov)(?:y|a|e|i|eho|ej|emu|om|ou|u|ych)(?= |$)/;

function spans(all, index, hu) {
	const plain = (words, only) => spansAt(words, index, hu, only);
	const words = all, found = spansAt(words, index, hu);
	// "Zlie tavskej lúčky", "skežmarku": the "from" was written together with the name.
	for (let i = 0; i < words.length; i++) {
		if (!/^[zs][^aeiou]?[a-z]{2,}/.test(words[i]) || loose(words[i]) || (i > 0 && (FROM.test(words[i - 1]) || TO.test(words[i - 1]) || AT.test(words[i - 1])))) continue;
		if (found.some((f) => f.At === i && f.Score >= .9)) continue;
		for (const cut of [1, 2]) {
			if (cut === 2 && !/^z[oe]|^so/.test(words[i])) continue;
			const rest = words[i].slice(cut);
			if (rest.length < 2) continue;
			for (const f of plain(words.map((w, k) => (k === i ? rest : w)), i)) if (f.Score >= .88) found.push({ ...f, Score: f.Score - .03, Best: f.Best.map((b) => ({ ...b, Score: b.Score - .03 })), Said: f.Said, Glued: true });
		}
	}
	// "From Horný Hričov, no, from Dolný": the twin of a village named before.
	for (let i = 1; i < words.length; i++) {
		if (!TWIN.test(words[i]) || !(FROM.test(words[i - 1]) || TO.test(words[i - 1]) || AT.test(words[i - 1]) || words[i - 1] === '|')) continue;
		if (found.some((f) => f.At === i && f.End > i + 1 && f.Score >= .9)) continue;
		const pair = found.filter((f) => f.End <= i && f.Score >= .95 && TWIN.test(f.Best[0].Entry.Plain) && f.Best[0].Entry.Plain.split(' ').length === 2).at(-1)?.Best[0].Entry.Plain.split(' ');
		const x = pair && index.find((e) => e.Whole && e.Plain.split(' ').length === 2 && stem(e.Plain.split(' ')[0]) === stem(words[i]) && e.Plain.split(' ')[1] === pair[1]);
		if (x) found.push({ At: i, End: i + 1, Score: 1.02, Size: 8, Best: [{ Score: 1.02, Size: 8, Raw: 1, Entry: x }], Said: words[i], Common: false });
	}
	return found;
}

function spansAt(words, index, hu, only = -1) {
	const found = [];
	for (let i = Math.max(0, only); i < (only < 0 ? words.length : only + 1); i++) {
		if (words[i] === '|' || words[i] === BREAK) continue;
		for (let n = 1; n <= 6 && i + n <= words.length; n++) {
			const w = words.slice(i, i + n);
			if (w.includes(BREAK) || w.at(-1) === '|') break;
			const said = w.filter((x) => x !== '|');
			if (said.length < n - 1) break;
			const common = said.filter((x) => COMMON.has(x)).length;
			// After "from" and "to" a name begins, whatever its first piece looks like: "zo su čian".
			const led = said.length > 1 && i > 0 && (FROM.test(words[i - 1]) || TO.test(words[i - 1]));
			const edge = !led && (COMMON.has(said[0]) || COMMON.has(said.at(-1)));
			const forms = [said];
			if (hu && HU_END.test(said.at(-1)) && said.at(-1).length > 4) forms.push(tokens([...said.slice(0, -1), said.at(-1).replace(HU_END, '')].join(' ')));
			const plain = said.join(' ');
			if (plain.length > 34) break;
			const keys = [...new Set(forms.flatMap(keysOf))];
			// "ch" and "c" as an Englishman writes them.
			if (/c/.test(plain)) for (const w of forms) keys.push(...keysOf(w.map((x) => x.replace(/ch/g, 'c'))), ...keysOf(w.map((x) => x.replace(/c(?=[aou])/g, 'k'))));
			if (/ov$/.test(said.at(-1)) && said.at(-1).length > 5) keys.push(...keysOf([...said.slice(0, -1), said.at(-1).slice(0, -2)]));
			let best = [];
			const exact = index.Exact.get(plain) ?? index.Exact.get(forms.at(-1).join(' '));
			const base = forms.at(-1).join(' ');
			const mark = said.length <= 4 && !/^(?:bus|train|main|city|rail)$/.test(plain) && !loose(said[0]) && !loose(said.at(-1)) ? landmarkIn(base) : null;
			if (mark && !mark.Rest.length && !exact?.Whole && !['mall'].includes(mark.Kind)) best.push({ Score: 1.01, Size: Math.min(9, plain.length), Entry: { Plain: plain, Mark: mark.Kind, Keys: [], Whole: true, Stops: [{ Name: plain, Stops: [`mark:${mark.Kind}`] }] } });
			// A name is never made of "waiting" or "from". Only a short one may be a piece of it: "Brod na".
			const spoken = said.some((x) => x.length > 3 && !/^(?:mest|namest|ulic)/.test(x) && loose(x));
			const heard = new Map();
			if (common < said.length && (!spoken || (led && !loose(said.at(-1)) && said.length < 4))) for (const k of keys) for (const [x, s] of alikes(k, index)) if (s > (heard.get(x) ?? 0)) heard.set(x, s);
			if (exact && !(mark && !mark.Rest.length && !exact.Whole)) heard.set(exact, 1.02);
			if (mark && !mark.Rest.length) for (const x of heard.keys()) if (!x.Whole) heard.delete(x);
			for (let [x, s] of heard) {
				const size = x.Size, floor = FLOOR(size);
				if (s && s < 1 && edge) s -= .07;
				if (s < .95 && said.length > 1 && [said[0], said.at(-1)].some((y) => FROM.test(y) || TO.test(y) || (AT.test(y) && !x.Plain.split(' ').includes(y)))) continue;
				if (x.Part) s -= .05;
				// "Závodskej" is Závodská, not Závodského.
				if (s < 1.02 && /(?:ej|ou)$/.test(said.at(-1)) && /eho$/.test(x.Plain)) s -= .06;
				// "Trenčín, from the bus station" is no name.
				if (s < 1 && said.slice(1, -1).some((y) => (FROM.test(y) || TO.test(y)) && !x.Plain.split(' ').includes(y))) s -= .1;
				if (x.Far && s < 1.02) s -= .03;
				if (s < .87 && said.length > x.Words && common && !led) continue;
				if (s < floor - (x.Part && s >= .94 ? .1 : 0)) continue;
				// Several words that only together sound like one name are a weaker sign.
				if (s < .97 && said.length > x.Words) s -= .02 * (said.length - x.Words);
				if (s < floor - (x.Part && s >= .94 ? .1 : 0)) continue;
				best.push({ Score: s, Size: size, Entry: x });
			}
			// "Poštová" is a street, not the post office.
			for (const b of best) if (b.Entry.Mark && best.some((x) => !x.Entry.Mark && !x.Entry.Part && x.Score >= .97)) b.Score = .96;
			if (!best.length) continue;
			best = best.map((x) => ({ ...x, Raw: x.Score < 1 || x.Entry.Mark ? 0 : closeness(x.Entry.Plain.replace(/ /g, ''), plain.replace(/ /g, ''), .3) })).sort((a, b) => b.Score - a.Score || b.Raw - a.Raw || b.Entry.Whole - a.Entry.Whole).slice(0, 6);
			found.push({ At: i, End: i + n, Score: best[0].Score, Size: best[0].Size, Best: best, Said: plain, Common: common === said.length });
		}
	}
	return found;
}

// The names that explain the most of what was said, without overlaps.
function pick(found, length) {
	const gain = (s) => (s.Score - .55) * (s.Size + .5) - .6 - (s.Common && s.Score < 1 ? 3 : 0);
	const best = Array.from({ length: length + 1 }, () => ({ G: 0, L: [] }));
	for (let i = 1; i <= length; i++) {
		best[i] = best[i - 1];
		for (const s of found) if (s.End === i && best[s.At].G + gain(s) > best[i].G) best[i] = { G: best[s.At].G + gain(s), L: [...best[s.At].L, s] };
	}
	return best[length].L;
}

// 2: said plainly, 1: likely, 0: no hint.
function roleOf(words, span, before, hu, east) {
	const gap = words.slice(before, span.At).filter((x) => x !== '|' && x !== BREAK);
	const last = words[span.End - 1] ?? '';
	// The "ra" of Nitra is not the Hungarian "to".
	if (span.Glued) return ['From', 2];
	const ending = hu && !!span.Best[0].Entry.Mark || hu && span.Best[0].Entry.Plain.split(' ').at(-1) !== last;
	const after = words.slice(span.End, span.End + 3), stop = after.findIndex((x) => x === '|' || x === BREAK);
	const next = stop < 0 ? after : after.slice(0, stop);
	const stands = (x) => BE.test(x);
	if (ending) {
		if (HU_AWAY.test(last)) return ['From', 2];
		if (HU_TO.test(last) && last.length > 4) return ['To', 2];
		if (/(?:nal|nel|ban|ben|on|en)$/.test(last) && last.length > 5) return ['From', [...gap, ...next].some(stands) ? 2 : 1];
	}
	// Only the words since the last pause belong to the name.
	const raw = words.slice(before, span.At);
	while (raw.at(-1) === '|' && raw.length > 1 && (FROM.test(raw.at(-2)) || TO.test(raw.at(-2)) || AT.test(raw.at(-2)))) raw.pop();
	const line = raw.slice(Math.max(raw.lastIndexOf('|'), raw.lastIndexOf(BREAK)) + 1);
	// "Pod hájom som", "Na Prieložnú idem", "Nová menza, tam som".
	const tail = next.length ? next : after[0] === '|' && /^(?:tam|tu|there|dort|da|ott|itt)$/.test(after[1] ?? '') ? [after[2] ?? ''] : [];
	const said = line.some((x) => FROM.test(x) || BE.test(x) || WANT.test(x));
	if (!said && tail.length && stands(tail[0])) return ['From', 2, 1];
	if (!said && tail.length && WANT.test(tail[0])) return ['To', 2, 1];
	const near = [line.at(-1) ?? '', line.at(-2) ?? '', line.at(-3) ?? ''];
	const say = near.find((x, i) => (i < 2 || /^(?:from|von|vom|nach|zum|zur|do|zo|od)$/.test(x)) && (FROM.test(x) || TO.test(x) || AT.test(x))) ?? '';
	// "z Námestia Ľudovíta Štúra", when only the last word was a name.
	if (!say) {
		const far = line.findLast((x) => FROM.test(x) || (TO.test(x) && x !== 'to'));
		if (far && far !== 's') return [FROM.test(far) ? 'From' : 'To', 1];
	}
	// "from the Tesco on Košická".
	if (say && AT.test(say) && !TO.test(say) && line.slice(-5).some((x) => FROM.test(x) && x.length > 1)) return ['From', 2];
	const be = gap.findLastIndex(stands), want = gap.findLastIndex((x) => WANT.test(x)), home = gap.findLastIndex((x) => HOME.test(x));
	if (home > be && home > want && (!say || AT.test(say))) return ['', .5];
	// "В Мартин" is "to Martin", "в Мартине" is "in Martin".
	if (east && (say === 'v' || say === 'na') && be <= want && words.slice(span.At, span.End).join(' ') === span.Best[0].Entry.Plain) return ['To', 2];
	if (say && FROM.test(say) && !(say === 's' && !east && near[0] !== 's')) return ['From', 2];
	if (say && AT.test(say) && be >= 0 && be > want) return ['From', 2];
	if (say && AT.test(say) && !TO.test(say)) return next.some(stands) ? ['From', 2] : want >= 0 ? ['To', 1] : ['From', 1];
	if (say && TO.test(say)) return ['To', 2];
	if (be > want) return ['From', 1];
	if (want >= 0) return ['To', 1];
	return ['', 0];
}

// Something was named after "from" or "to" that is no stop here.
function unknown(words, all, east) {
	const taken = new Set(all.flatMap((s) => Array.from({ length: s.End - s.At }, (_, i) => s.At + i)));
	const out = { From: '', To: '' };
	words.forEach((w, i) => {
		if (taken.has(i) || COMMON.has(w) || w.length < 4 || CLOCK.test(w) || w === '|' || w === BREAK) return;
		const c = words[i - 1] ?? '';
		if (taken.has(i - 1) || !c) return;
		const be = words.slice(Math.max(0, i - 4), i).some((x) => BE.test(x));
		const role = FROM.test(c) && c !== 's' ? 'From' : AT.test(c) && be ? 'From' : TO.test(c) ? 'To' : '';
		if (!role || out[role]) return;
		const name = [w];
		for (let j = i + 1; j < words.length && name.length < 3 && !taken.has(j) && words[j] !== '|' && words[j] !== BREAK && !loose(words[j]) && !CLOCK.test(words[j]); j++) name.push(words[j]);
		out[role] = name.join(' ');
	});
	return out;
}

const town1 = (name) => tidy(name).split(', ')[0];

// text: words without diacritics needed, "|" for a pause and BREAK where the person took something back.
// Returns { From, To, Missing }. From and To are null or { Stops, Mark, Far, Town, Score, Others, Doubt }.
export function spot(text, index, { hu = false, east = false } = {}) {
	const words = noEnglish(spokenTokens(east ? text.replace(/(^|[^\p{L}])я(?![\p{L}])/gu, '$1ia').replace(/(^|[^\p{L}])ми(?![\p{L}])|(^|[^\p{L}])мы(?![\p{L}])/gu, '$1$2mii') : text));
	const all = pick(spans(words, index, hu), words.length);
	if (!all.length) return null;
	const place = (s) => s.Best[0].Entry;
	const lost = unknown(words, all, east);
	let before = 0;
	const said = all.map((s) => {
		const gap = words.slice(before, s.At);
		const no = gap.findLastIndex((x) => NO.test(x));
		// "not to X", but "no, to X".
		const Not = no >= 0 && gap.length - no <= 4 && !gap.slice(no).some((x) => x === '|' || x === BREAK);
		const cut = gap.indexOf(BREAK);
		// "Hutka, Csány, I mean Čaňa": what was taken back is no place known here.
		const Back = cut >= 0 && !gap.slice(0, cut).some((x, i) => x !== '|' && x.length > 3 && !loose(x) && gap[i - 1] === '|');
		const Or = gap.some((x) => OR.test(x));
		const [Role, Sure, Used = 0] = roleOf(words, s, before, hu, east);
		const Gap = gap.filter((x) => x !== '|').length;
		const Away = gap.slice(-3).some((x) => FROM.test(x)) || (hu && HU_AWAY.test(words[s.End - 1]));
		// What belongs to this name says nothing about the next one.
		before = s.End + (Used && !/^[|<]/.test(words[s.End] ?? '|') ? 1 : 0);
		if (Used && words[s.End] === '|') before = s.End + 3;
		return { ...s, Not, Back, Or, Role, Sure, Gap, Away };
	});
	// "In Vranov, or no, not in Vranov, in Vranie".
	for (let i = 1; i < said.length - 1; i++) if (said[i].Back && said[i].Role && said[i].Role === said[i - 1].Role && place(said[i]) === place(said[i - 1])) said[i].Not = true;
	for (let i = said.length - 1; i >= 0; i--) if (said[i].Not) {
		// "Not Bytčica, Bytčianska street": the next one is what was meant.
		if (said[i + 1] && i && (!said[i + 1].Role || said[i + 1].Role === said[i].Role)) said[i + 1] = { ...said[i + 1], Back: true };
		said.splice(i, 1);
	}
	// What was taken back does not count when it is only mentioned again later.
	for (let i = 1; i < said.length; i++) if (said[i].Back && said[i].Role && said[i].Role === said[i - 1].Role) for (let j = said.length - 1; j > i; j--) if (place(said[j]) === place(said[i - 1]) && !said[j].Back && !said[j].Or) said.splice(j, 1);
	// A vague likeness is noise when enough was heard clearly.
	if (said.filter((s) => s.Score >= .95).length > 1) for (let i = said.length - 1; i >= 0; i--) if (said[i].Score < (said[i].Sure ? .84 : .9) && said[i].Sure < 2) said.splice(i, 1);
	// "To the station Žilina".
	for (let i = said.length - 1; i > 0; i--) if (place(said[i]).Home && place(said[i - 1]).Mark && !said[i].Gap) {
		said[i - 1] = { ...said[i - 1], Town: 'home' };
		said.splice(i, 1);
	}
	// "Vrútky Martin", "Sabinov Prešov": nothing else was said.
	if (said.length === 2 && !said[0].Role && !said[1].Role && place(said[1]).Home && !place(said[0]).Home && !place(said[0]).Mark && (place(said[0]).Stops.length > 0) && tokens(town1(place(said[0]).Stops[0].Name)).join(' ') !== index.Home) {
		said[0].Role = 'From', said[0].Sure = 2, said[1].Role = 'To', said[1].Sure = 2;
		if (words.length === said[0].End - said[0].At + said[1].End - said[1].At) said[1].Loose = true;
	}
	// A town next to something in it: "in Martin, at the station", "Trenčianske Teplice, at the post office".
	const real = [];
	for (const s of said) {
		const old = real.at(-1);
		const e = place(s), o = old && place(old);
		// "Jaguar, the JLR junction": the same place in more words.
		if (old && !s.Role && !s.Back && !s.Or && e !== o && !o.Mark && o.Plain.split(' ').every((w) => e.Plain.split(' ').includes(w))) {
			real[real.length - 1] = { ...s, Role: old.Role, Sure: old.Sure, Or: old.Or, Back: old.Back };
			continue;
		}
		// "The station Petržalka".
		if (o?.Mark === 'station' && !e.Mark && !e.Home && !s.Role && s.At === old.End) {
			real[real.length - 1] = { ...s, Role: old.Role, Sure: old.Sure, Or: old.Or, Back: old.Back };
			continue;
		}
		const between0 = words.slice(old?.End ?? 0, s.At).includes('|');
		// "Králiky, the ones above Bystrica".
		if (old && s.Gap <= 4 && (e.Home || e.Far || e.Part || (s.Gap === 1 && !between0)) && /^(?:nad|pri|kolo|vedla|za|nedaleko|near|bei|blizko|pobliz|obok|bilia|vozle|to)$/.test(words[s.At - 1] ?? '') && !(words[s.At - 1] === 'to' && words[s.At - 2] !== 'next') && !BE.test(words[s.At - 2] ?? '')) continue;
		const way = words.slice(old?.End ?? 0, s.At).some((x) => (FROM.test(x) || TO.test(x)) && !/^(?:na|az|s|ku?)$/.test(x)) || (hu && (e.Mark || e.Plain.split(' ').at(-1) !== words[s.End - 1]) && (HU_TO.test(words[s.End - 1]) || HU_AWAY.test(words[s.End - 1])));
		const between = words.slice(old?.End ?? 0, s.At);
		// "The station, Sabinov" and "the station and Praha" are two places, "the station in Sabinov" is one.
		const apart = !!o?.Mark && !e.Mark && !e.Home && (!!old.Town || (between.length > 0 && !AT.test(between.at(-1))));
		const kindOf = (p) => landmarkIn(tidy(p.Name).split(', ').at(-1))?.Kind;
		// "Devin castle", "the castle in Budatin", "Slávičie cemetery": one stop that has both in its name.
		if (old && s.Gap <= 2 && !s.Back && !s.Town && !way && !apart && !(s.Sure === 2 && old.Sure === 2 && s.Role !== old.Role) && !!o.Mark !== !!e.Mark) {
			const [thing, name] = o.Mark ? [o, e] : [e, o];
			const w = ear(stem(name.Plain.split(' ')[0]));
			const hit = !name.Home && index.flatMap((x) => (x.Whole ? x.Stops : [])).sort((a, b) => a.Name.length - b.Name.length).find((p) => kindOf(p) === thing.Mark && tokens(tidy(p.Name)).some((x) => ear(stem(x)).startsWith(w.slice(0, Math.max(4, w.length - 1)))));
			if (hit) {
				real[real.length - 1] = { ...old, Best: [{ Score: 1, Size: 9, Entry: { Plain: latin(tidy(hit.Name)), Keys: [], Whole: true, Stops: [hit] } }] };
				continue;
			}
		}
		if (old && s.Gap <= 3 && !s.Back && !s.Or && !(s.Town && !o.Home) && !apart && !(way && !(s.Role === old.Role && s.Role)) && !(s.Sure === 2 && old.Sure === 2 && s.Role !== old.Role)) {
			const inside = (town, thing) => {
				const w = town.Plain;
				if (w === index.Home) return undefined;
				return thing.Best.flatMap((b) => b.Entry.Stops).find((p) => tidy(p.Name).includes(', ') && tokens(tidy(p.Name).split(', ')[0]).join(' ') === w);
			};
			if (e.Home && !o.Home) { old.Town = 'home'; continue; }
			if (o.Home && !e.Home && (between.every((x) => x === '|') || between.some((x) => x !== 'das' && (AT.test(x) || FROM.test(x) || TO.test(x))))) {
				real[real.length - 1] = { ...s, Role: s.Sure >= old.Sure ? s.Role || old.Role : old.Role, Sure: Math.max(s.Sure, old.Sure), Or: old.Or, Back: old.Back, Town: 'home' };
				continue;
			}
			const [town, thing, first] = e.Mark && !o.Mark ? [o, s, old] : o.Mark && !e.Mark ? [e, old, old] : [null];
			// "Poprad Tatry, train station".
			if (e.Mark && !o.Mark && !between.length && ['station', 'bus'].includes(e.Mark) && !o.Far && !o.Home && !o.Part) continue;
			if (town && (town.Far || (thing === s && ['station', 'bus'].includes(e.Mark) && !between.includes('|') && AT.test(between.at(-1) ?? '') && !o.Part && !o.Home) || (!town.Part && !town.Stops.some((p) => !tidy(p.Name).includes(', ') || tokens(tidy(p.Name).split(', ')[0]).join(' ') === index.Home)))) {
				const hit = !town.Far && town.Stops.find((p) => landmarkIn(tidy(p.Name).split(', ').slice(1).join(' '))?.Kind === place(thing).Mark);
				if (hit || town.Far || !between.includes('|')) real[real.length - 1] = { ...first, Best: [{ Score: 1, Size: 9, Entry: hit ? { ...town, Stops: [hit] } : { ...place(thing), Town: town } }] };
				else real.push(s);
				continue;
			}
			// The pool in a village without a stop at the pool: the village.
			if (e.Mark && !o.Mark && !o.Home && !o.Far && !o.Part && !between.includes('|') && !['station', 'bus'].includes(e.Mark)) continue;
			const both = inside(o, s) ?? inside(e, old) ?? null;
			if (both) {
				real[real.length - 1] = { ...old, Score: Math.min(old.Score, s.Score), Best: [{ Score: Math.min(old.Score, s.Score), Size: 12, Entry: { Plain: `${o.Plain} ${e.Plain}`, Keys: [], Whole: true, Stops: [both] } }] };
				continue;
			}
		}
		real.push(s);
	}
	// The own town, or "the center", said besides two real places only tells where those are.
	for (const weak of [(e) => e.Home, (e) => e.Mark === 'center']) if (real.filter((s) => !weak(place(s))).length > 1) for (let i = real.length - 1; i >= 0; i--) if (weak(place(real[i])) && !(real[i].Sure === 2 && place(real[i]).Home && !real.some((s, j) => j !== i && s.Role === real[i].Role))) real.splice(i, 1);
	const out = { From: null, To: null };
	const other = { From: 'To', To: 'From' };
	const inner = (a, b) => b.Plain.split(' ').every((w) => a.Plain.split(' ').some((x) => ear(stem(x)) === ear(stem(w))));
	real.forEach((s, i) => {
		s.Role0 = s.Role;
		let role = s.Role;
		// One place alone is where to go: "в лікарню".
		if (real.length === 1 && role === 'From' && s.Sure === 1) role = 'To';
		if (!role && s.Or && i) role = real[i - 1].Role;
		if (!role && (real.length === 1 && (lost.To || THEN.test(words[s.End]) || THEN.test(words[s.End + 1]) || THEN.test(words[s.End + 2])))) role = 'From';
		// "I work at X, now I am at Y": X is where to go.
		if (s.Sure === .5 && s.Back && i && real[i - 1].Role) role = real[i - 1].Role;
		else if (s.Sure === .5) role = real.some((x) => x !== s && x.Role === 'From') ? 'To' : real.some((x) => x !== s && x.Role === 'To') ? 'From' : '';
		if (!role) role = s.Back && i ? real[i - 1].Role : i === 0 && real.slice(1).some((x) => x.Role !== 'From') && !real.some((x) => x.Role === 'From') ? 'From' : out.From && !out.To ? 'To' : !out.From && out.To && real.some((x) => x.Role === 'To') ? 'From' : 'To';
		// Two places with a weak hint each are the start and the destination, not one replacing the other.
		else if (s.Sure === 1 && out[role] && !out[other[role]] && !s.Back) role = other[role];
		s.Role = role;
		if (s.Sure < 2 && out[other[role]] && place(out[other[role]]) === place(s)) return;
		// Both ends are known, and this one was only mentioned.
		if (!s.Role0 && out.From && out.To && !s.Back && !s.Or) return;
		const old = out[role];
		const known = old && (place(old).Stops.some((p) => place(s).Stops.some((q) => p.Stops[0] === q.Stops[0])) || inner(place(old), place(s)));
		if (known) {
			// "To Divinka or to Divina".
			if (s.Or && !s.Back && place(old) !== place(s)) {
				out[role] = { ...old, Clash: s, Pick: true };
				return;
			}
			if (!inner(place(old), place(s)) && s.Score * s.Size > old.Score * old.Size) out[role] = { ...s, Clash: old.Clash };
			return;
		}
		// "To the center, to that mall": the same place in other words.
		if (old && !s.Back && words.slice(s.At - 2, s.At).some((x) => /^(?:toho|tej|tomu|tom|tu|ten|that|dem|den|tego)$/.test(x))) return;
		// "From Vrútky, from the church": a word many stops share does not replace a name.
		if (old && !s.Back && !place(old).Home && THING.test(place(s).Plain) && !THING.test(place(old).Plain) && !place(old).Mark) return;
		// "To Strečno, we want to see the castle".
		if (old && !s.Back && s.Sure < old.Sure && place(s).Mark && !place(old).Mark && !place(old).Home) return;
		// The own town said next to a real stop is only where that stop is.
		if (old && place(s).Home && !s.Back) return;
		out[role] = { ...s, Clash: old && !s.Back && !place(old).Home ? old : null, Pick: !!old && s.Or && !s.Back };
	});
	// Two places were named, and only one of them clearly. The other one is the other end.
	const used = () => [out.From, out.To].filter(Boolean).map(place);
	for (const role of ['To', 'From']) if (!out[role] && out[other[role]]) {
		const free = real.filter((s) => s.Sure < 2 && !s.Or && !used().some((e) => e === place(s) || inner(e, place(s)) || inner(place(s), e)));
		if (free.length === 1) {
			out[role] = { ...free[0], Clash: null, Pick: false };
			if (out[other[role]].Clash) out[other[role]] = { ...out[other[role]], Clash: null, Pick: false };
		}
	}
	// Someone who names two places wants to get to one of them.
	if (!out.To && out.From?.Clash) out.To = { ...out.From.Clash, Pick: true }, out.From = { ...out.From, Clash: null };
	// Two destinations and no start: the first one may be the start.
	if (!out.From && out.To?.Clash && !out.To.Pick) out.From = { ...out.To.Clash, Clash: null, Pick: true }, out.To = { ...out.To, Clash: null };
	// "In Prešov, to the hospital": the town is not where to start.
	if (out.From && out.To && place(out.From).Home && !place(out.To).Far && !out.From.Town && !out.From.Away && !(!out.From.Role0 && TO.test(words[out.From.End] ?? ''))) out.From = null;
	const tell = (s) => {
		if (!s) return null;
		const [top] = s.Best;
		const rival = s.Best.slice(1).filter((x) => !x.Entry.Plain.startsWith(`${top.Entry.Plain} `) && ((top.Entry.Short && !x.Entry.Far) || x.Score > top.Score - .08 && !(top.Raw > (x.Raw ?? 0) + .08) && !x.Entry.Stops.some((p) => top.Entry.Stops.includes(p))));
		return { Stops: top.Entry.Stops, Mark: top.Entry.Mark, Town: top.Entry.Town, Far: top.Entry.Far, Home: top.Entry.Home, Plain: top.Entry.Plain, Whole: top.Entry.Whole, Part: top.Entry.Part, Score: Math.min(1, top.Score), Said: s.Said, Others: [...(s.Clash ? [place(s.Clash)] : []), ...rival.map((x) => x.Entry)], Doubt: !!s.Pick || real.filter((x) => !x.Role0).length > 2 || (!!top.Entry.Short && rival.length > 0) || (!!top.Entry.Home && s.Sure < 2 && !s.Away && real.length === 1) || (!!s.Clash && s.Sure < 2) || rival.some((x) => x.Score > top.Score - .04) };
	};
	return { From: tell(out.From), To: tell(out.To), Missing: { From: out.From ? '' : lost.From, To: out.To ? '' : lost.To }, Count: real.length };
}
