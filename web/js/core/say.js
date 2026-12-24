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
		To: `(?:(?:over |back |up |down )?(?:(?:to )?be (?:at|in)|to(?! (?:get|go|be|reach|travel|catch|come|arrive|see|take|leave|find|make|do|know) )(?! the bus (?!station|terminal|stop))|towards?|into|reach|catch the (?:train|bus) at))`,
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
		From: any('spred|spod|odo|od|zo|ze|z'), To: any('smerom na|smer|byt na|byt vo|byt v|byt pri|byc na|byc w|az na|az do|na|do|ku|ke|k'),
		Be: any('som|sme|jsem|jsme|sm|stoj*|cakam*|cekam*|nachadza*|nachazi*|jestem|jestesmy|stoje|stoimy|czekam*|znajduj*|trcim*|teraz|tu|tady|ted|prave|aktualne|utkn*'), At: any('na|vo|v|ve|pri|u|blizko|vedla|vedle|pred|w|we|przy|kolo|obok|pod|niedaleko|nedaleko'),
		Want: any('potreb*|chc*|chte*|mus*|mam|mame|idem*|ide|jdu|jdeme|jedu|jedem*|jede|jedzie*|jade|ist|jit|jet|jist|jechac|isc|dostat|dostan*|dostac|dostane|dojechac|dojet|dojst|ako|jak|kedy|kdy|kiedy|cestujem*|cestovat|potrzeb*|trzeba|prist|pojd*|rada|rad|hladam|hledam|szukam|prosim|prosze|pomoc|pomoz*|vezmi*|zober*|ukaz*'),
		And: any('ale|a|i|tak'), Me: any('ja|my|mi|by|sa|se|bych'), Where: any('kde je|kde su|kde jsou|kde najdem|kde|gdzie jest|gdzie sa|gdzie|hladam|hledam|szukam|najblizsi*|nejblizsi*'),
	},
	east: {
		From: any('із|зі|з|від|од|со|с|из|от'), To: any('быть на|быть в|бути на|бути в|бути у|до|на|в|во|у|к|ко'),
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

// Hours as people say them: "eight", "o ôsmej", "na ôsmu", "po dziewiątej", "половина девятого".
const HOURS = {
	1: 'перша|one|jednej|jedne|jednu|jedna|prvej|prvu|pierwszej|pierwsza|eins|ein|egy|першіи|першои|першу|час|первого|jeden', 2: 'друга|two|druhej|druhe|druhu|dve|drugiej|druga|zwei|ket|ketto|другіи|другу|два|второго', 3: 'третя|three|tretej|treti|tretiu|tri|trzeciej|trzecia|drei|harom|третіи|третю|три|третьего',
	4: 'четверта|four|stvrtej|stvrtu|styri|ctvrte|ctvrtou|ctyri|czwartej|czwarta|vier|negy|четвертіи|четверту|четыре|четвертого', 5: 'пята|five|piatej|piatu|pat|pate|patou|pet|piata|funf|ot|пятіи|пяту|пять|пятого', 6: 'шоста|six|siestej|siestu|sest|seste|sestou|szostej|szosta|sechs|hat|шостіи|шосту|шесть|шестого',
	7: 'сьома|seven|siedmej|siedmu|sedem|sedme|sedm|sedmou|siodmej|siodma|sieben|het|сьоміи|сьому|семь|седьмого', 8: 'восьма|eight|osmej|osmu|osem|osme|osm|osmou|osma|acht|nyolc|восьміи|восьму|восемь|восьмого', 9: 'девята|nine|deviatej|deviatu|devat|devate|devet|devatou|dziewiatej|dziewiata|neun|kilenc|девятіи|девяту|девять|девятого',
	10: 'десята|ten|desiatej|desiatu|desat|desate|deset|desatou|dziesiatej|dziesiata|zehn|tiz|десятіи|десяту|десять|десятого', 11: 'одинадцята|eleven|jedenastej|jedenastu|jedenast|jedenacte|jedenact|jedenactou|jedenasta|elf|tizenegy|одинадцятіи|одинадцяту|одиннадцать|одиннадцатого', 12: 'дванадцята|дванадцяту|twelve|dvanastej|dvanastu|dvanast|dvanacte|dvanact|dvanactou|dwunastej|dwunasta|zwolf|tizenketto|tizenket|дванадцятіи|дванадцяту|двенадцать|двенадцатого',
	13: 'trinast|trinastu|thirteen|trinastej|trinact|trinacte|trzynastej|dreizehn|tizenharom|тринадцятіи|тринадцать', 14: 'чотирнадцята|czternasta|strnast|strnastu|fourteen|strnastej|ctrnact|ctrnacte|czternastej|vierzehn|tizennegy|чотирнадцятіи|четырнадцать', 15: 'patnast|пятнадцята|pietnasta|patnastu|patnastej|patnacte|pietnastej|tizenot|пятнадцятіи', 16: 'шістнадцята|szesnasta|sestnast|sestnastu|sixteen|sestnastej|sestnact|sestnacte|szesnastej|sechzehn|tizenhat|шістнадцятіи|шестнадцать',
	17: 'сімнадцята|siedemnasta|sedemnast|sedemnastu|seventeen|sedemnastej|sedmnact|sedmnacte|siedemnastej|siebzehn|tizenhet|сімнадцятіи|семнадцать', 18: 'вісімнадцята|osiemnasta|osemnast|osemnastu|eighteen|osemnastej|osmnact|osmnacte|osiemnastej|achtzehn|tizennyolc|вісімнадцятіи|восемнадцать', 19: 'девятнадцята|dziewietnasta|devatnast|devatnastu|nineteen|devatnastej|devatenact|devatenacte|dziewietnastej|neunzehn|tizenkilenc|девятнадцятіи|девятнадцать',
	20: 'двадцята|dwudziesta|dvadsiatu|dvadsiatej|dvacate|dwudziestej|двадцятіи', 21: 'dvadsat jedna|dvadsiatej prvej|dvadsatjeden|dvacate prvni|dwudziestej pierwszej|einundzwanzig|huszonegy|двадцять першіи|двадцать один', 22: 'dvadsat dva|dvadsiatej druhej|dvadsatdva|dvacate druhe|dwudziestej drugiej|zweiundzwanzig|huszonket|двадцять другіи|двадцать два', 23: 'dvadsat tri|dvadsiatej tretej|dvadsattri|dvacate treti|dwudziestej trzeciej|dreiundzwanzig|huszonharom|двадцять третіи|двадцать три',
};
const MINUTES = { 0: 'oclock', 5: 'five|pat|piec', 10: 'ten|desat|deset|zehn|tiz|dziesiec|десять', 15: 'fifteen|patnast|patnact|funfzehn|tizenot|pietnascie|пятнадцять|пятнадцать', 20: 'twenty|dvadsat|dvacet|zwanzig|husz|dwadziescia|двадцять|двадцать', 25: 'twenty five|dvadsatpat|dvadsat pat|funfundzwanzig', 30: 'thirty|tridsat|tricet|dreissig|harminc|trzydziesci|тридцять|тридцать', 35: 'thirty five|tridsatpat|tridsat pat', 40: 'forty|styridsat|ctyricet|vierzig|negyven|czterdziesci|сорок', 45: 'forty five|styridsatpat|styridsat pat|ctyricet pet|funfundvierzig|negyvenot|czterdziesci piec|сорок пять|сорок пять', 50: 'fifty|patdesiat|patdesat|padesat|funfzig|otven|piecdziesiat|пятдесят|пятьдесят', 55: 'fifty five|patdesiatpat' };
const COUNTS = { 1: 'an|one|einer|eine|einem|jednu|hodinu|egy|одну|a', 2: 'two|dve|dva|zwei|ket|dwie|dwa|дві|два|две', 3: 'three|tri|drei|harom|trzy|три', 4: 'four|styri|ctyri|vier|negy|cztery|чотири|четыре', 5: 'five|pat|pet|funf|ot|piec|пять', 6: 'six|sest|sechs|hat|szesc|шість|шесть', 10: 'ten|desat|deset|zehn|tiz|dziesiec|десять', 15: 'fifteen|patnast|patnact|funfzehn|tizenot|pietnascie|пятнадцять|пятнадцать', 20: 'twenty|dvadsat|dvacet|zwanzig|husz|dwadziescia|двадцять|двадцать', 30: 'thirty|tridsat|tricet|dreissig|harminc|trzydziesci|тридцять|тридцать', 45: 'forty five|styridsatpat|styridsat pat|funfundvierzig|negyvenot|сорок пять', .5: 'half an|half a|einer halben|einer halbe|pol|pul|fel|пів|полчаса|półgodziny|polgodziny|pivhodyny|півгодини|a half' };
const lookup = (table) => new Map(Object.entries(table).flatMap(([n, list]) => list.split('|').map((w) => [w, Number(n)])));
const either = (map) => [...map.keys()].sort((a, b) => b.length - a.length).join('|');
const [HOUR, MINUTE, COUNT] = [lookup(HOURS), lookup(MINUTES), lookup(COUNTS)];
const hour = (s) => (/^\d+$/.test(s) ? Number(s) : HOUR.get(s));

const MONTH = '(?! (?:maj[^ ]*|aug[^ ]*|feb[^ ]*|okt[^ ]*|oct[^ ]*|novem[^ ]*|decem[^ ]*|apr[^ ]*|mar[^ ]*|jan[^ ]*|jun[^ ]*|jul[^ ]*|sept[^ ]*|мая|травн[^ ]*|серп[^ ]*|авг[^ ]*|min[^ ]*|мин[^ ]*|хв[^ ]*|perc[^ ]*|proc[^ ]*|проц[^ ]*|кор) )';
// Parts of a day, said before or after the hour. A number is the time meant when no hour is named.
const PARTS = [
	['am', 8, 'in the morning|this morning|morning|rano|rana|dopoludnia|dopoledne|fruh|morgens|am morgen|heute morgen|vormittag|vormittags|reggel|delelott|утра|утром|ранку|вранці|зранку|przed poludniem'],
	['pm', 14, 'in the afternoon|this afternoon|afternoon|poobede|po obede|popoludni|odpoledne|nachmittag|nachmittags|delutan|po poludniu|дня|днем|после обеда|після обіду|пополудні'],
	['pm', 19, 'in the evening|this evening|evening|vecer|navecer|abend|abends|este|wieczorem|wieczor|вечера|вечером|вечора|ввечері|увечері|tonight'],
	['night', 22, 'at night|in the night|night|v noci|nachts|in der nacht|ejjel|w nocy|ночи|ночью|ночі|вночі'],
];
const NOON = / (?:(?:at|um|v|o|na|w|в|о|до|by|до) )?(?:(noon|midday|mittag|mittags|obed|poludnie|poledne|delben|полдень|опівдні)|(midnight|mitternacht|polnoci|pulnoci|polnocy|ejfelkor|полночь|опівночі))(?= )/;
const GREET = / (?:good (?:morning|afternoon|evening|night|day)|dobry (?:den|vecer)|dobre (?:rano|odpoledne|dopoludnie)|dobre rano|guten (?:tag|morgen|abend)|jo (?:napot|reggelt|estet)(?: kivanok)?|dzien dobry|dobry wieczor|добрии (?:день|вечір|вечер|ранок)|доброе утро|доброго (?:дня|ранку|вечора)|hello|hallo|hi|hey|ahoj|czesc|привет|привіт|здравствуите|excuse me|sorry|uh|umm|uhm|erm|eh|hmm|yeah|okay|ok|ahm|aeh)(?= )/g;
const BEFORE = 'no later than|not later than|before|until|till|by|najneskor o|najneskor|nejpozdeji v|spatestens um|do|pred|bis|vor|przed|до|к|перед|не позже';
const PREP = 'at about|at around|leaving at|at|around|about|after|o|okolo|kolem|po|um|gegen|ab|v|ve|kolo|о|об|в|около|после|після|близько';
const UNIT = 'uhr|hodine|hodin[ayeu]?|hod|h|oclock|orakor|ora|godzin[aeiy]|годині|годин[иа]?|часов|часа|час';
const OFFSETS = [
	['half past|half|пол после', (h) => [h, 30]], ['halb|pol|pul|wpol do|w pol do|fel|пів на|половине|половина|половину', (h) => [h - 1, 30]],
	['(?:a )?quarter past|viertel nach|kwadrans po|чверть на(?= минула)|negyed ora mulva', (h) => [h, 15]], ['(?:a )?quarter to|viertel vor|za kwadrans|за чверть|без четверти|трі чверті на|dreiviertel|tri stvrte na|tristvrte na|trictvrte na|tri ctvrte na|haromnegyed', (h) => [h - 1, 45]],
	['stvrt na|ctvrt na|negyed|чверть на|четверть', (h) => [h - 1, 15]],
];
const HOURWORD = `\\d{1,2}|${either(HOUR)}`;
const T1 = new RegExp(` (?:(${BEFORE}|${PREP}) )?(?:the )?(?:(${OFFSETS.map(([x]) => x).join('|')}) )?(?:(\\d{1,2}|${either(MINUTE)}) (past|to|nach|vor|minut po) )?(${HOURWORD})(?::(\\d\\d))?(?: ?(${UNIT}))?(?: ([0-5]\\d|${either(MINUTE)})(?: (?:minut[^ ]*|min))?)?(?: (${UNIT}))?(?= )${MONTH}`);
const FOUR = new RegExp(` (${BEFORE}|${PREP}) ([01]\\d|2[0-3])([0-5]\\d)(?: (?:hours|uhr|hod|h))?(?= )`);
const NA = new RegExp(' na (prvu|druhu|tretiu|stvrtu|piatu|siestu|siedmu|osmu|deviatu|desiatu|jedenastu|dvanastu|trinastu|strnastu|patnastu|sestnastu|sedemnastu|osemnastu|devatnastu|dvadsiatu)(?= )');
const NAUK = /(?<! пів| половину| чверть| четверть| чверті) на (першу|другу|третю|четверту|пяту|шосту|сьому|восьму|девяту|десяту|одинадцяту|дванадцяту)(?= )(?! (?:вул|зуп))/;
// "Fünf vor halb zehn" and "za piętnaście ósma".
const HALB = new RegExp(` (?:(?:um|gegen) )?(funf|zehn|5|10) (vor|nach) halb (${either(HOUR)}|\\d{1,2})(?= )`);
const ZA = new RegExp(` (?:за|za) (\\d{1,2}|${either(new Map([...MINUTE, ...COUNT].filter(([, n]) => n >= 5)))}) (${either(HOUR)})(?= )`);
const HUT = new RegExp(` (?:(fel|haromnegyed|negyed) )?(${HOURWORD})(?::(\\d\\d))?(kor|ra|re|ig|tol| orakor| orara| oraig)(?= )`);
const DAYS = [
	[2, / (?:the )?day after tomorrow(?= )| (?:pozajtra|pozitri|ubermorgen|holnaputan|pojutrze|послезавтра|післязавтра)(?= )/],
	[1, / (?:tomorrow|tommorow|tomorow|zajtra|zitra|morgen|holnap|jutro|завтра)(?= )/],
	[0, / (?:today|dnes|heute|ma|dzisiaj|dzis|сегодня|сьогодні)(?= )/],
];
// Sunday is 0. Slavic ones need "in" before them: Dunajská Streda and Spišská Sobota are places.
const IN = '(?:(?:v|vo|ve|w|we|в|во|у|на|na) )(?:buduci |buducu |tento |tuto |pristi |tuhle |ten |te |najblizsi |najblizsiu |przyszly |przyszla |эту |этот |цю |цеи |следующии |следующую |наступнии |наступну )?';
const WEEK = [
	`(?:on |next |this |am |nachsten |kommenden |jovo |most )*(?:sundays?|sonntags?|vasarnap)|${IN}(?:nedelu|nedeli|niedziele|неділю|воскресенье)`, `(?:on |next |this |am |nachsten |kommenden |jovo |most )*(?:mondays?|montags?|hetfon)|${IN}(?:pondelok|pondeli|poniedzialek|понеділок|понедельник)`,
	`(?:on |next |this |am |nachsten |kommenden |jovo |most )*(?:tuesdays?|dienstags?|kedden)|${IN}(?:utorok|utery|wtorek|вівторок|вторник)`, `(?:on |next |this |am |nachsten |kommenden |jovo |most )*(?:wednesdays?|mittwochs?|szerdan)|${IN}(?:stredu|srode|середу|среду)`,
	`(?:on |next |this |am |nachsten |kommenden |jovo |most )*(?:thursdays?|donnerstags?|csutortokon)|${IN}(?:stvrtok|ctvrtek|czwartek|четвер|четверг)`, `(?:on |next |this |am |nachsten |kommenden |jovo |most )*(?:fridays?|freitags?|penteken)|${IN}(?:piatok|patek|piatek|пятницю|пятницу)`,
	`(?:on |next |this |am |nachsten |kommenden |jovo |most )*(?:saturdays?|samstags?|sonnabends?|szombaton)|${IN}(?:sobotu|sobote|суботу|субботу)`,
].map((x) => new RegExp(` (?:${x})(?= )`));
const SOON = new RegExp(` (?:in|within|o|za|через|за) (?:(?:about|asi|cca|ungefahr|okolo|etwa) )?(?:(\\d{1,3}|${either(COUNT)}) )?(minut[^ ]*|min|mins|мин[^ ]*|хв[^ ]*|hours?|hodin|hodiny|hodinu|stunden?|godzin[eya]?|час|часа|часов|годин[^ ]*|полчаса|півгодини|polhodinu|polhodiny|pulhodinu)(?= )| (\\d{1,3}|${either(COUNT)}) (perc|ora) mulva(?= )`);
const ARRIVE = / (?:arriv[^ ]*|be there|be (?:at|in)|get there (?:by|at|before)|(?:musim|musime|potrebujem|chcem|potrebuji|chci|musime) byt|byt (?:tam|na mieste|na|v|pri)|(?:bol|bola|som|budem|budu|byl|byla) tam|tam byt|prichod[^ ]*|ankommen|ankunft|(?:dort|da) sein|odaer[^ ]*|ott (?:lenni|legyek|kell)|byc (?:tam|na|w)|dotrzec|прибы[^ ]*|быть (?:там|на|в)|бути (?:там|на|в)|прибути) /;
// "My flight is at six": the time belongs to that, so one has to be there before it.
const LEAVES = / (?:(?:my|our|the) (?:flight|plane|train|bus|coach) (?:is|leaves|departs|goes|departure is)|(?:flight|plane) (?:is|leaves|departs|at)|(?:mam |moj |muj )?(?:let|lietadlo|letadlo|vlak|odlet)(?: mi| mam| mame)?(?: ide| jede| odchadza| odlieta| odjizdi| leti| je)?(?= (?:o|v|ve|za) )|(?:mein|unser) (?:flug|flieger|zug|bus) (?:geht|fahrt|fliegt|ist)|(?:a )?(?:gepem|vonatom|jaratom|repulom)(?: indul| megy)?|(?:moj |mam )?(?:samolot|pociag|lot)(?: mam| jest| odjezdza| odlatuje)?(?= (?:o|za) )|(?:мои |міи |мене )?(?:саmолет|самолет|реис|літак|поезд|поізд|потяг|виліт|вылет)(?: уходит| вылетает| відправляється| вілітає| вилітає| идет)?(?= (?:в|о|через|за) ))/;
const MEANS = / (?:(?:by|on|with|take|mit|mit dem|der|autobusom|linkou|trolejbusom) )?(?:the )?(?:is )?(?:bus|buses|tram|line|number|autobus[^ ]*|linka|linkou|linku|trolejbus[^ ]*|linie|busz|vonal|автобус[^ ]*) (?:number |no |c |cislo |nr )?\d{1,3}(?= )| (?:by (?:bus|train|tram)|mit dem (?:bus|zug)|autobusom|autobusem|vlakom|vlakem|pociagiem|elektrickou|trolejbusom|busszal|vonattal|автобусом|поездом|поіздом|потягом|троллеибусом)(?= )/g;
// What is left of a time that was not understood.
const TIMEISH = new RegExp(` (?:\\d{1,2}:\\d\\d|\\d{1,2} (?:${UNIT})|(?:or|alebo|nebo|oder|vagy|lub|или|або) (?:${HOURWORD})|(?:at|um|about|around) (?:${HOURWORD})(?= )${MONTH}|${WEEK.map((x) => x.source.slice(4, -6)).join('|')}|weekend[^ ]*|vikend[^ ]*|wochenende|hetvegen|later|neskor|pozdeji|spater|pozniej|kesobb|позже|пізніше|next week|stvrt|quarter|viertel|kwadrans)(?= )`, 'g');

// Takes everything about time out of the text and notes it in out.
function clock(text, out) {
	let s = text.replace(GREET, '').replace(/ sestre(?= )/g, ' rodina').replace(/ dvaca[tc]/g, ' dvadsat').replace(/ (?:styrica[tc]|styricat)/g, ' styridsat').replace(/ trica[tc]/g, ' tridsat').replace(/ (?:nula|nul|zero|null|zero) (pat|five|funf|piec|pet)(?= )/g, ' $1').replace(/ (\S+) minut pred (\S+)(?= )/g, (all, few, h) => ((/^\d+$/.test(few) || MINUTE.has(few) || COUNT.has(few)) && hour(h) ? ` za ${few} ${h}` : all));
	const cut = (re) => {
		const m = re.exec(s);
		if (m) s = s.slice(0, m.index) + s.slice(m.index + m[0].length);
		return m;
	};
	if (ARRIVE.test(s)) out.By = true;
	const leaves = LEAVES.test(s);
	const soon = cut(SOON);
	if (soon) {
		const n = soon[1] ?? soon[3];
		const unit = soon[2] ?? soon[4];
		const half = /^(?:полчаса|півгодини|polhod|pulhod)/.test(unit);
		out.In = (/^(?:min|мин|хв|perc)/.test(unit) ? 1 : 60) * (half ? .5 : !n ? 1 : /^\d+$/.test(n) ? Number(n) : COUNT.get(n));
	}
	let part = '';
	let guess = 0;
	const parts = () => {
		const half = rx(` (${HOURWORD}|\\d{1,2}:\\d\\d) ?(am|pm)(?= )`).exec(s);
		if (half) {
			part = half[2];
			const told = rx(` (?:${BEFORE}|${PREP}|to|past|half past|quarter past|quarter to)$`).test(s.slice(0, half.index));
			s = s.replace(half[0], `${told ? '' : ' at'} ${half[1]}`);
		}
		for (const [kind, at, list] of PARTS) {
			// "Este" is evening in Hungarian, "yet" in Slovak.
			if (list.includes('|este|') && / este /.test(s) && !/ (?:ma|holnap|[^ ]+(?:kor|on|en|rol|bol|tol)) /.test(s)) s = s.replace(/ este(?= )/, '');
			const m = cut(rx(` (?:(?:am|um|v|w|на|in|po) )?(?:${list})(?= )`));
			if (!m) continue;
			if (/ tonight/.test(m[0]) || / heute morgen/.test(m[0])) out.Today = true;
			part ||= kind;
			guess ||= at;
		}
	};
	// "Morgen früh" is tomorrow morning, "am Morgen" is just the morning.
	parts();
	for (const [n, day] of DAYS) if (cut(day)) {
		out.Day = n;
		out.Today ||= n === 0;
		break;
	}
	for (let i = 0; i < 7; i++) if (cut(WEEK[i])) {
		out.Week = i;
		break;
	}
	parts();
	const put = (h, m) => {
		if (m < 0 || m > 59 || h < 0 || h > 24) return false;
		const said = h;
		if (part === 'pm' && h < 12) h += 12;
		if (part === 'am' && h === 12) h = 0;
		if (part === 'night') h = h === 12 ? 0 : h >= 6 && h < 12 ? h + 12 : h;
		if (part === 'pm' && said === 12 && guess === 19) h = 24;
		out.Time = `${String(h % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
		out.Late = h === 24 || (part === 'night' && h < 6);
		out.Either = !part && said >= 1 && said < 12;
		return true;
	};
	const noon = out.In ? null : cut(NOON);
	if (noon) {
		out.Time = noon[1] ? '12:00' : '00:00';
		out.Late = !noon[1];
		if (/ (?:by|до) /.test(noon[0])) out.By = true;
	}
	const has = () => out.Time || out.In;
	const four = has() ? null : cut(FOUR);
	if (four) {
		put(Number(four[2]), Number(four[3]));
		out.Either = false;
		if (rx(`^(?:${BEFORE})$`).test(four[1])) out.By = true;
	}
	const hu = has() ? null : HUT.exec(s);
	if (hu && hour(hu[2]) <= 24) {
		const h = hour(hu[2]);
		const [a, b] = hu[1] === 'fel' ? [h - 1, 30] : hu[1] === 'negyed' ? [h - 1, 15] : hu[1] ? [h - 1, 45] : [h, Number(hu[3] ?? 0)];
		if (put(a || 12, b)) {
			if (/^(?:ra|re|ig| orara| oraig)$/.test(hu[4])) out.By = true;
			cut(HUT);
		}
	}
	const halb = has() ? null : cut(HALB);
	if (halb) put(hour(halb[3]) - 1, 30 + (halb[2] === 'vor' ? -1 : 1) * (/^\d/.test(halb[1]) ? Number(halb[1]) : COUNT.get(halb[1])));
	const za = has() ? null : cut(ZA);
	if (za) put(hour(za[2]) - 1 || 12, 60 - (/^\d/.test(za[1]) ? Number(za[1]) : MINUTE.get(za[1]) ?? COUNT.get(za[1])));
	const na = has() ? null : cut(NA) ?? cut(NAUK);
	if (na) {
		put(hour(na[1]), 0);
		out.By = true;
	}
	if (!has()) {
		let from = 0;
		for (let k = 0; k < 12; k++) {
			const m = T1.exec(s.slice(from));
			if (!m) break;
			const [all, prep, off, few, way, h, mm, unit, more, unit2] = m;
			const n = hour(h);
			const min = mm ?? (more === undefined ? undefined : /^\d/.test(more) ? more : MINUTE.get(more));
			const good = n !== undefined && n <= 24 && (off || few || mm || unit || unit2 || prep || (MINUTE.get(more) >= 10 && !/^\d/.test(h)) || (/^(?:pat|piec)$/.test(more) && prep) || (part && /^\d/.test(h)) || (out.Day || out.Week !== null) && /^\d/.test(h));
			if (good) {
				let [a, b] = [n, Number(min ?? 0)];
				if (off) [a, b] = OFFSETS.find(([x]) => rx(`^(?:${x})$`).test(off))[1](n);
				if (few) {
					const f = /^\d/.test(few) ? Number(few) : MINUTE.get(few);
					[a, b] = /^(?:to|vor)$/.test(way) ? [n - 1, 60 - f] : [n, f];
				}
				if (put(a <= 0 && n > 0 && b ? 12 : a, b)) {
					if (/^0\d$/.test(h)) out.Either = false;
					if (prep && !(prep === 'vor' && few) && rx(`^(?:${BEFORE})$`).test(prep)) out.By = true;
					const at = from + m.index;
					s = s.slice(0, at) + s.slice(at + all.length);
					break;
				}
			}
			from += m.index + 1;
		}
	}
	if (!has() && guess) {
		put(guess % 12 || 12, 0);
		out.Vague = true;
	} else if (!has() && (out.Day || out.Week !== null)) out.Vague = true;
	if (leaves && has()) {
		out.By = true;
		s = s.replace(LEAVES, ' |');
	}
	if (s.replace(TIMEISH, '') !== s) {
		out.Vague = true;
		s = s.replace(TIMEISH, '');
	}
	return `${s} `.replace(/ +/g, ' ').replace(/ (?:um|v|o|am|на|в) (?=\||$)/g, ' ');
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

const VIA = / (?:via|through|cez|pres|uber|przez|через)(?: .*)?$/;
function trim(s, g) {
	let x = ` ${s.split('|')[0].trim()}`.replace(VIA, '').trim();
	if (g) x = x.replace(rx(` (?:${g.And} )?(?:${g.Me} )*${g.Want}(?: .*)?$`), '');
	for (let was = ''; was !== x;) {
		was = x;
		x = ` ${x} `.replace(LEAD_PAD, ' ').trim().replace(TAIL, '').trim();
	}
	return x;
}
const LEAD_PAD = new RegExp(LEAD.source.replace(/^\^/, '^ '));

function prepare(text) {
	return String(text ?? '').normalize('NFC').replace(/['’`´ʼ]/g, '').replace(/(^|\s)ešte(?=\s)/gi, '$1').replace(/\b([ap])\.\s?m\b\.?/gi, '$1m').replace(/(\d)\.(?=\d\d\b)/g, '$1:').replace(/(\d)\./g, '$1 ')
		.replace(/(^|\s)(nám|nam|zel|žel|hl|st|aut|ul|sv|obch|nem|univ|veľ|razc|rázc)\./giu, '$1$2 ')
		.replace(/-(kor|ra|re|ról|ről|ból|ből|tól|től|ba|be|ban|ben|hoz|hez|on|en|ön|n)(?![\p{L}\p{N}])/giu, '$1')
		.replace(/\s*(?:->|→|=>|—|–|\s-\s)\s*/g, ' > ').replace(/[,;.!?…\n]+/g, ' | ').replace(/[^\p{L}\p{N}\p{M}:|>/]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

const NOT = / (?:not|dont|doesnt|didnt|never|wont|isnt|no longer|nie|ne|nicht|kein|keine|keinen|nem|не|nechcem|nechceme|nejdem|nejdeme|nemusim|nepotrebujem|nechci|nejedu|nejdu|nepotrebuji|niesom|nejsem|nemam|nemam)(?= )/;
const REFUSE = / (?:(?:dont|do not|didnt|never|no longer) (?:want|need|wanna|wish)|not (?:going|go|want|need)|nechcem|nechceme|nejdem|nejdeme|nepotrebujem|nemusim|nechci|nejedu|nejdu|nepotrebuji|nie (?:chce|jade|ide|potrzebuje|musze)|(?:will|mochte|muss|fahre) (?:[^ |]+ ){0,4}nicht|nicht (?:nach|zum|zur)|nem (?:akarok|megyek|kell|szeretnek)|не (?:хочу|еду|іду|надо|нужно|треба|потрібно|мне))(?= )/;
const PAST = / (?:i |we |ich |som |jsem |я )?(?:came|come|arrived|got here|got on|prisiel|prisla|prisli|prisel|gekommen|jottem|przyjechalem|przyjechalam|приехал|приехала|приіхав|приіхала)(?= )/;
const SPLIT = / (?:\||and now|but|instead|ale|aber|sondern|hanem|de|lecz|но|але|а теперь|а зараз|a teraz|und jetzt|es most)(?= )/;

// "I'm not at Limbová, I'm at Hájik": only what the person does mean. Null when they only said what they do not want.
function meant(s, lang) {
	const bits = s.split(SPLIT).map((x) => ` ${x.trim()} `);
	if (bits.length < 2) return REFUSE.test(s) ? null : s;
	if (!NOT.test(s) && !PAST.test(s)) return s;
	const keep = bits.filter((x) => x.trim() && !NOT.test(x) && !PAST.test(x));
	const left = ` ${keep.map((x) => x.trim()).join(' | ')} `;
	if (keep.length && parse(left, lang).some((x) => x.To)) return left;
	return REFUSE.test(s) ? null : s;
}

function prepared(text) {
	const words = prepare(text).split(' ').filter(Boolean);
	const plain = words.map((w) => fold(w) || w);
	const when = { Time: '', Day: 0, Week: null, In: 0, By: false, Either: false, Late: false, Today: false, Vague: false };
	const s = ` ${clock(` ${plain.join(' ')} `, when).replace(MEANS, '').trim()} `.replace(/^(?: \|)+/, '').replace(/ +/g, ' ');
	return { words, plain, when, s };
}

// Only what the text says about time, or null when it says nothing.
export function whenIn(text) {
	const { when } = prepared(text);
	return when.Time || when.In || when.Day || when.Week !== null || when.Vague ? when : null;
}

// Every reading of the text, the most certain first: { Kind: 'route' | 'place', From, To, Here, Weak } and what moment()
// needs to work out the time.
function read(text, lang) {
	const { words, plain, when, s: all } = prepared(text);
	if (words.length < 2 && !(words.length === 1 && lang === 'hu')) return [];
	const s = meant(all, lang);
	if (s === null) return [];
	const back = (name) => {
		const n = name.split(' ');
		const i = plain.findIndex((_, k) => n.every((w, j) => plain[k + j] === w));
		return i < 0 ? name : words.slice(i, i + n.length).join(' ');
	};
	const list = parse(s, lang);
	// What was picked out after a "no, not there" is meant, however short it is.
	const sure = s !== all && list[0] && list[0].Rank === 3;
	return list.map(({ Sort, Rank, ...x }, i) => ({ ...when, ...x, From: x.From && back(x.From), To: back(x.To), Weak: Rank >= 3 && !(sure && !i) }));
}

// What people say when they take something back in the middle of a sentence: "to Vranie, or no, to Brodno".
const REDO = [
	'alebo nie', 'alebo vlastne', 'alebo radsej', 'alebo teda', 'nie nie', 'teda nie', 'vlastne nie', 'nie pockaj', 'pockaj nie', 'pockaj', 'pockajte', 'moment', 'vlastne', 'teda', 'radsej', 'oprava', 'pardon', 'prepac', 'prepacte', 'chcem povedat', 'chcel som povedat', 'chcela som povedat', 'myslim teda', 'pomylil som sa', 'pomylila som sa',
	'nebo ne', 'nebo radsi', 'ne pockej', 'pockej ne', 'pockej', 'pockejte', 'vlastne ne', 'teda ne', 'radsi', 'spis', 'chci rict', 'chtel jsem rict', 'chtela jsem rict',
	'or no', 'or not', 'or actually', 'or rather', 'no no', 'no wait', 'wait no', 'wait', 'no sorry', 'sorry no', 'no actually', 'actually no', 'actually', 'i mean', 'i meant', 'scratch that', 'make that', 'correction', 'hold on',
	'oder nein', 'oder doch', 'oder lieber', 'nein nein', 'nein warte', 'warte nein', 'warte', 'warten sie', 'nein doch', 'doch lieber', 'ich meine', 'ich meinte', 'quatsch', 'entschuldigung', 'beziehungsweise',
	'albo nie', 'albo raczej', 'nie czekaj', 'czekaj nie', 'czekaj', 'znaczy', 'to znaczy', 'przepraszam', 'wlasciwie', 'raczej', 'mialem na mysli', 'chcialem powiedziec',
	'vagy nem', 'vagy inkabb', 'nem nem', 'nem varj', 'varj nem', 'varj', 'varjon', 'vagyis', 'inkabb', 'megsem', 'bocsanat', 'azaz', 'illetve',
	'або ні', 'або краще', 'ні ні', 'ні чекаи', 'чекаи ні', 'чекаи', 'зачекаи', 'точніше', 'вірніше', 'тобто', 'вибачте', 'вибач', 'краще',
	'или нет', 'или лучше', 'нет нет', 'нет подожди', 'подожди нет', 'подожди', 'подождите', 'погоди', 'точнее', 'вернее', 'то есть', 'извините', 'извини', 'лучше',
].map((x) => x.split(' ')).sort((x, y) => y.length - x.length);
// A lone "no" counts only between two pauses.
const LONE = new Set(['nie', 'ne', 'no', 'nein', 'nem', 'ні', 'нет']);
const DUMMY = 'zzqxz';
const ONWARD = { en: `to ${DUMMY}`, de: `nach ${DUMMY}`, west: `do ${DUMMY}`, east: `до ${DUMMY}` };

// "som, som na", "do Brodna, do Brodna": said twice counts once.
function once(words, plain) {
	const w = [...words], q = [...plain];
	for (let n = 4; n > 0; n--) for (let i = 0; i + n < w.length; i++) {
		if (q[i] === '|') continue;
		let k = i + n;
		while (q[k] === '|') k++;
		const part = q.slice(i, i + n);
		if (part.at(-1) === '|' || !part.every((x, j) => q[k + j] === x) || /^\d+$/.test(part.join('')) || (n === 1 && k === i + 1 && MINUTE.has(part[0]) && HOUR.has(part[0]))) continue;
		w.splice(i + n, k - i);
		q.splice(i + n, k - i);
		i--;
	}
	return [w, q];
}

function pieces(text) {
	const words = prepare(text).split(' ').filter(Boolean);
	const plain = words.map((w) => fold(w) || w);
	const out = [[]];
	for (let i = 0; i < words.length; i++) {
		const hit = REDO.find((r) => r.every((w, k) => plain[i + k] === w));
		const lone = !hit && LONE.has(plain[i]) && plain[i - 1] === '|' && plain[i + 1] === '|';
		if (hit || lone) {
			i += (hit?.length ?? 1) - 1;
			if (out.at(-1).length) out.push([]);
		} else out.at(-1).push(i);
	}
	return out.map((list) => {
		const [w, q] = once(list.map((i) => words[i]), list.map((i) => plain[i]));
		while (q[0] === '|') w.shift(), q.shift();
		while (q.at(-1) === '|') w.pop(), q.pop();
		return w.join(' ').replaceAll(' | ', ', ');
	}).filter(Boolean);
}

// The last time that was said: "at six, no, at seven". A part of the day said before still holds.
const HALVES = / (?:rano|rana|vecer|poobede|dopoludnia|odpoledne|dopoledne|morning|evening|afternoon|morgens|abends|nachmittags|reggel|este|delutan|wieczorem|po poludniu|ранку|вечора|утра|вечера)(?= )/;
export function lastWhen(text) {
	const all = pieces(text).flatMap((x) => {
		const bits = x.split(/[,.;!?]?\s+(?:ale|nie|stačí|staci|but|not|aber|nicht|hanem|lecz|але|но)\s+(?=o |na |v |ve |at |um |az |až |stačí |staci |o |до |о )/i);
		return bits.length > 1 && bits.filter(whenIn).length > 1 ? bits : [x];
	}).filter(whenIn);
	const last = all.at(-1);
	if (!last) return whenIn(text);
	const words = (x) => ` ${prepare(x).split(' ').map((w) => fold(w) || w).join(' ')} `;
	const half = HALVES.test(words(last)) ? null : all.slice(0, -1).map((x) => HALVES.exec(words(x))?.[0]).filter(Boolean).at(-1);
	const now = whenIn(last);
	return (half && now.Time && now.Either && whenIn(`${last}${half}`)) || now;
}

// The words for spot.js: without times, "|" for a pause, and "<<" where something was taken back.
export function spoken(text) {
	return pieces(text).map((x) => prepared(x).s.trim()).filter(Boolean).join(' << ');
}

export function readings(text, lang = 'en') {
	const parts = pieces(text);
	const whole = () => read(parts.join(', ') || text, lang);
	if (parts.length < 2) return whole();
	// Each part is read by itself. What a later one says replaces it, the rest stays as it was said before.
	let now = null, when = null;
	for (const [i, part] of parts.entries()) {
		const own = read(part, lang);
		const firm = own.find((r) => !r.Weak);
		const start = firm ? '' : Object.values(ONWARD).map((x) => read(`${part} ${x}`, lang).find((r) => !r.Weak && r.From && fold(r.To) === DUMMY)?.From).find(Boolean);
		const got = firm ?? (start ? null : own.find((r) => !r.From && r.Kind === 'route'));
		const time = whenIn(part);
		if (time) when = time;
		if (got) now = { ...now, ...got, From: got.From || now?.From || '' };
		else if (start) now = { Kind: 'route', To: '', ...now, From: start };
		// Only a name after taking back a place: "to Vranie, no, Brodno".
		else if (now?.To && i && !time && part.split(' ').length <= 3) {
			// In Hungarian the ending says "to", which is not a part of the name.
			const bare = lang === 'hu' ? read(`${DUMMY}tól ${part}`, 'hu').find((r) => !r.Weak)?.To : '';
			now = { ...now, To: bare || part.replace(/,/g, '') };
		}
	}
	if (!now?.To) return whole();
	const { Kind, From, To } = now;
	const blank = { Time: '', Day: 0, Week: null, In: 0, By: false, Either: false, Late: false, Today: false, Vague: false };
	return [{ ...blank, ...when, Kind: Kind ?? 'route', From, To, Here: !From, Weak: false }];
}

function parse(s, lang) {
	const found = [];
	const add = (x, g, order) => {
		const From = trim(x.From ?? '', g);
		const To = trim(x.To ?? '', g);
		if (g && rx(`^(?:(?:${g.Want}|${g.Me}|${g.Be}) ?)+$`).test(`${From} `.trim())) x.Lead = true;
		if (!To || HERE.test(To) || VAGUE.test(To) || To === From || To.split(' ').length > 6 || From.split(' ').length > 6) return;
		const Here = !From || x.Lead || HERE.test(From) || VAGUE.test(From);
		if (x.Rank === 4 && Here) return;
		found.push({ Kind: x.Kind ?? 'route', From: Here ? '' : From, To, Here, Rank: x.Rank, Sort: x.Rank * 10 + order });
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
			// "To grandma in …, to Višňové", "to the station and then to Brodno": the last place named.
			const last = m && kind !== 'place' && rx(`^.* ${g.To} ([^|]+)`).exec(` ${m[to].split('|')[0].trim()} `);
			if (last) add({ From: from ? m[from] : '', To: last[1], Rank: rank + .5 }, g, i);
			return !!m;
		};
		const free = `(?: (?!${g.Want} |\\|)${W}){0,3}?`;
		const be = `(?: ${g.Be}${free}|^${free}) ${g.At}(?: the| der| dem| den)?`;
		const been = run(0, `${be} (.+?)${g.Gap} ${g.To} (.+)$`, 1, 2);
		if (!run(0, ` ${g.From} (.+?)(?:${g.Gap})? ${g.To} (.+)$`, 1, 2)) run(0, ` ${g.To} (.+?)(?: ${g.Me}| ${g.Want})* ${g.From} (.+)$`, 2, 1);
		if (!been) run(1, ` ${g.Be}${free} ${g.At} (.+?) ${g.To} (.+)$`, 1, 2);
		if (!been) run(1, ` ${g.To} (.+?)(?:${g.Gap})?(?: \\|)?(?: ${g.And})?(?: ${g.Me})? ${g.Be}${free} ${g.At} (.+)$`, 2, 1);
		if (!been) run(2, `${be} ([^|]+?)(?: \\|)?(?: ${g.And})?(?: ${g.Me}){0,3} ${g.Want} (?!(?:[^|]* )?${g.To} )([^|]+)`, 1, 2);
		run(2, `(?: ${g.Want}(?: ${W})*?| \\|) ${g.To} (.+)$`, 0, 1);
		if (k === 'de') run(2, ` ${g.Want}(?: ${W})*? ${g.At} ([^|]+) sein `, 0, 1);
		run(2, `(?:^| \\|| ${g.And}| ${g.Me}| ${g.Want}) ${g.Where} (.+)$`, 0, 1, 'place');
		run(3, `^ ${g.To} (.+)$`, 0, 1);
		run(3, `(?:^| \\|) ([^|]+?) ${g.To} ([^|]+)`, 1, 2);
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
	}).slice(0, 6);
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
// it starts an hour and a half earlier. Vague: something was said about time that is only guessed at here.
export function moment({ Time = '', Day = 0, Week = null, In = 0, By = false, Either = false, Late = false, Today = false, Vague = false }, now) {
	let at = null;
	let day = Day;
	const [h, m] = (Time || '08:00').split(':').map(Number);
	const p = local(now);
	if (Week !== null) day = (Week - new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() + 7) % 7;
	const dated = day > 0 || Week !== null;
	if (In) at = now + Math.round(In * 60);
	else if (Time) {
		at = epoch(now, day + (Late ? 1 : 0), h, m);
		// "Midnight" or "2 at night" said after midnight is this night.
		if (Late && !dated && epoch(now, day, h, m) > now) at = epoch(now, day, h, m);
		if (!dated && !Late && at < now - 900 && Either) at = epoch(now, 0, h + 12, m);
		if (!dated && !Late && at < now - 900) {
			at = epoch(now, 1, h, m);
			Vague ||= Today;
		}
		if (Week !== null && !day && at < now - 900) at = epoch(now, 7, h, m);
	} else if (dated) at = epoch(now, day || 7, h, m);
	if (at !== null && at <= now + 60) at = null;
	if (!By || !(Time || In) || !at) return { Time: at, By: null, Vague };
	return { Time: at - EARLY > now ? at - EARLY : null, By: at, Vague };
}
