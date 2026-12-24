// Checks how stops are found inside spoken sentences, without a browser or network: node scripts/test-spot.js
import { indexStops, spot } from '../web/js/core/spot.js';
import { lastWhen, spoken } from '../web/js/core/say.js';

const NAMES = 'Limbová|Brodno|Vranie|Železničná stanica|Fakultná nemocnica|Žilinská univerzita|Plaváreň|Hálkova|Hollého|Mostná|Rybné námestie|Chlmecké námestie|Závodská|Závodského|Poštová|Jaseňová|Bytčica|Bytčianska|Rosinky|Nededza, Jednota|Nededza, rázc.|Smreková|Horný Hričov|Dolný Hričov|Lietavská Lúčka|Lietava, OcÚ|Rajecké Teplice|Rajecké Teplice, aut.st.|Teplička nad Váhom, KIA Site|Divinka, OcÚ|Divina, OcÚ|Budatínsky hrad|Pod hájom|Prieložná|Považský Chlmec|Strečno|Žilina-Solinky|Matice slovenskej|Kysucké Nové Mesto';
const index = indexStops(NAMES.split('|').map((Name) => ({ Name, Stops: [Name] })), 'Žilina');
const name = (x) => (!x ? '-' : `${x.Mark ?? x.Far ?? x.Stops[0].Name.split(', ')[0]}${x.Doubt ? '?' : ''}`);

let bad = 0, count = 0;
const check = (what, got, want) => {
	count++;
	if (got === want) return;
	bad++;
	console.log(`WRONG ${what}\n  want ${want}\n  got  ${got}`);
};
// sentence | start > destination ("-" for none, "?" when it has to be asked about) | language
for (const line of `
som, počkaj, som, som na limbovej a chcel by som ísť do vrania, alebo nie do brodna do brodna | Limbová > Brodno
Som na Limbovej, idem do Vrania. | Limbová > Vranie
z brod no na hálko vu | Brodno > Hálkova
do Brodna z Mostnej | Mostná > Brodno
Pod hájom som. Na Prieložnú idem. | Pod hájom > Prieložná
Bývam na Mostnej, teraz som na Hollého, chcem ísť na Jaseňovú | Hollého > Jaseňová
Idem z Vrania do Brodna, nie počkaj, naopak, z Brodna do Vrania. | Brodno > Vranie
Ideme z Horného Hričova. Vlastne z Dolného, do Považského Chlmca. | Dolný Hričov > Považský Chlmec
zlie tavskej lúčky do rajeckých teplic | Lietavská Lúčka > Rajecké Teplice
z ne deci na smre kovú | Nededza > Smreková
Chumelecké námestie, tam chcem, a som na Hollého | Hollého > Chlmecké námestie
Buď do Divinky, alebo do Diviny, z Hálkovej. | Hálkova > Divina?
zo stanice do nemocnice | station > hospital
z Mostnej do Prahy | Mostná > Praha
Som na Limbovej. | Limbová > -
I'm at Schilina train station and I need to get to Brood no | station > Brodno | en
Not to Bytcica, to Bytcianska, from Limbova | Limbová > Bytčianska | en
Ich bin in der Limbova und will nach Vranie | Limbová > Vranie | de
я на Смрековій, а їхати на Голлего | Smreková > Hollého | uk
Mostnáról Brodnóra | Mostná > Brodno | hu
z Mostnej do Powaskiego Chlmca | Mostná > Považský Chlmec | pl
`.trim().split('\n')) {
	const [text, want, lang = 'sk'] = line.split(' | ');
	const got = spot(spoken(text), index, { hu: lang === 'hu', east: lang === 'uk' || lang === 'ru' });
	check(text, `${name(got?.From)} > ${name(got?.To)}`, want.trim());
}
for (const [text, want] of [['o šiestej, nie, o siedmej', '07:00'], ['sedem štyridsať', '07:40'], ['pätnásť pätnásť', '15:15'], ['fünf vor halb zehn', '09:25'], ['za piętnaście ósma', '07:45'], ['за чверть восьма', '07:45'], ['päť minút pred ôsmou', '07:55'], ['ku sestre idem', undefined]]) check(text, lastWhen(text)?.Time, want);

console.log(`${count - bad} of ${count} right`);
process.exit(bad ? 1 : 0);
