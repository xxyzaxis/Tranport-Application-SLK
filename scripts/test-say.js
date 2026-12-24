// Checks how trips said or typed in plain words are understood, without a browser or network: node scripts/test-say.js
import { findStops, fold, settle, SURE, tidy } from '../web/js/core/names.js';
import { moment, readings } from '../web/js/core/say.js';

// Monday, 7:30 in Bratislava.
const NOW = Date.parse('2027-01-11T06:30:00Z') / 1000;

// Real stops: name | operator | lat | lon | A for abroad.
const STOPS = `
Limbová|dpmz|49.196|18.741
Brodno|dpmz|49.255|18.757
Železničná stanica|dpmz|49.226|18.747
Fakultná nemocnica|dpmz|49.217|18.744
Žilinská univerzita|dpmz|49.201|18.755
Univerzitná|dpmz|49.203|18.754
Veľ. okružná, AUPARK|dpmz|49.219|18.741
Polícia|dpmz|49.222|18.738
Štefánikovo nám.|dpmz|49.223|18.747
Stanica Solinky|dpmz|49.199|18.734
Na stanicu|dpmz|49.189|18.734
Autobus. nástupište|dpmz|49.225|18.748
Hurbanova, Kálov|dpmz|49.226|18.739
Športové centrum|dpmz|49.211|18.757
DUBEŇ obch. centrum|dpmz|49.212|18.752
Budatínska|dpmz|49.241|18.762
Budatínsky hrad|dpmz|49.236|18.737
Dolná Trnovská|dpmz|49.199|18.782
Poštová|dpmz|49.213|18.758
Matice slovenskej|dpmz|49.209|18.766
Považský Chlmec|dpmz|49.244|18.711
Žilina|zssk|49.228|18.747
Žilina, AS|sad-zilina-as|49.225|18.748
Žilina, Nemocničná|sad-zilina-as|49.217|18.756
Žilina, Fakultná nemocnica|sad-zilina-as|49.216|18.754
Dolný Hričov, letisko|sad-zilina-as|49.232|18.616
Dolný Hričov, CTPark Žilina letisko|sad-zilina-as|49.235|18.624
Dolný Hričov, Borina|sad-zilina-as|49.239|18.647
Trnovo, rázc.|sad-zilina-as|49.018|18.861
Kysucké Nové Mesto|zssk|49.307|18.784
Terchová, centrum|sad-zilina-as|49.258|19.033
Čadca, nemocnica|sad-zilina-as|49.439|18.774
Čadca|zssk|49.446|18.787
Martin|zssk|49.066|18.915
Martin, aut.st.|sad-zilina-as|49.064|18.916
Vrútky, aut.st.|sad-zilina-as|49.114|18.924
Turčianske Teplice, Diviaky, Hájiky|sad-zilina-as|48.873|18.829
Bystřice (Bystrzyca)|zssk|49.637|18.717|A
Banská Bystrica|zssk|48.736|19.164
Banská Bystrica mesto|zssk|48.733|19.147
Považská Bystrica|zssk|49.124|18.432
Bratislava hl.st.|zssk|48.160|17.106
Bratislava-Vajnory|zssk|48.196|17.207
Bratislava-Petržalka|zssk|48.122|17.099
Bratislava-Rača|zssk|48.210|17.161
Košice|zssk|48.724|21.269
Prešov|zssk|48.984|21.249
Poprad-Tatry|zssk|49.061|20.295
Zvolen osob.st.|zssk|48.570|19.121
Zvolen nákl.st.|zssk|48.574|19.144
Zvolen mesto|zssk|48.578|19.132
Nitra|zssk|48.302|18.079
Trnava|zssk|48.371|17.585
Trenčín|zssk|48.898|18.052
Praha hl.n.|zssk|50.084|14.436|A
Praha-Libeň|zssk|50.102|14.502|A
Wien Hbf|zssk|48.186|16.378|A
Pezinok|zssk|48.283|17.271
Kežmarok|zssk|49.140|20.424
Letisko / Airport|dpb|48.171|17.200
Letisko, cargo|dpb|48.165|17.189
Hlavná stanica|dpb|48.158|17.107
Autobusová stanica|dpb|48.147|17.126
Dúbravská cesta|dpb|48.173|17.067
Líščie nivy|dpb|48.156|17.143
Maximiliána Hella|dpb|48.159|17.162
Patrónka|dpb|48.168|17.077
Zochova|dpb|48.146|17.104
Hodžovo nám.|dpb|48.148|17.108
Centrum|dpb|48.145|17.112
Hrad|dpb|48.142|17.097
Nemocnica Kramáre|dpb|48.168|17.089
Nemocnica Ružinov|dpb|48.157|17.152
Most SNP|dpb|48.140|17.106
Riviéra|dpb|48.149|17.063
MiÚ Nové Mesto|dpb|48.169|17.138
Stn. Nové Mesto|dpb|48.172|17.145
Trnavské mýto|dpb|48.158|17.128
Zlaté piesky|dpb|48.189|17.183
8. mája|dpb|48.128|17.217
29. augusta|dpb|48.147|17.123
Bratislavská|dpb|48.234|17.032
Cintorín Vrakuňa|dpb|48.144|17.190
Poprad AS|sad-poprad-as|49.059|20.293
Poprad, Juh-nemocnica|sad-poprad-as|49.047|20.310
Poprad, Na letisko|sad-poprad-as|49.066|20.278
Svit, žel.st.|sad-poprad-as|49.062|20.199
Svit, AS|sad-poprad-as|49.057|20.200
Vrbov, centrum|sad-poprad-as|49.088|20.424
Kežmarok, nemocnica|sad-poprad-as|49.132|20.424
Košice, AS|eurobus-as|48.721|21.268
Ruskov, centrum|eurobus-as|48.684|21.431
Haniska, žel.st.|eurobus-as|48.701|21.252
Košice, Nemocnica Šaca|eurobus-as|48.643|21.171
Banská Bystrica, AS|sad-zvolen-as|48.735|19.159
Banská Bystrica, Roosevelt.nem.|sad-zvolen-as|48.744|19.119
Zvolen, AS|sad-zvolen-as|48.571|19.119
Sliač, letisko|sad-zvolen-as|48.641|19.141
Banská Bystrica, Šalková, centrum|sad-zvolen-as|48.739|19.218
Nitra, AS|arriva-nitra-as|48.304|18.081
Nitra, Centrum|arriva-nitra-as|48.308|18.086
Veľké Zálužie, Psych.nem.|arriva-nitra-as|48.304|17.941
Trnava, Autobusová stanica|arriva-trnava-as|48.370|17.583
Trnava, Letisko|arriva-trnava-as|48.403|17.608
Trnava, Hlboká|arriva-trnava-as|48.374|17.594
Cífer, Centrum|arriva-trnava-as|48.313|17.491
Cífer, Žel. stanica|arriva-trnava-as|48.323|17.487
Trenčín, AS|sad-trencin-as|48.896|18.051
Trenčianske Teplice, Centrum|sad-trencin-as|48.911|18.164
Trenčín, Električná nem.|sad-trencin-as|48.885|18.028
Skalka nad Váhom, aut.st.|sad-trencin-as|48.926|18.071
Fakultná nemocnica|dpmp|48.996|21.253
Detská nemocnica|dpmp|48.998|21.251
Veterinárna nemocnica  *|dpmp|49.021|21.232
Železničná stanica|dpmp|48.984|21.250
Centrum|dpmp|49.017|21.223
Prešov, AS|sad-presov-sk|48.994|21.253
Pod Hrádkom  *|dpmp|48.972|21.278
Solivar|dpmp|48.978|21.277
Sídlisko III|dpmp|49.023|21.228
`.trim().split('\n').map((x, i) => {
	const [Name, Provider, Lat, Lon, Abroad] = x.split('|');
	return { Name, Providers: [Provider], Lat: Number(Lat), Lon: Number(Lon), Stops: [`${Provider}:${Provider === 'zssk' ? (Abroad ? 54 : 56) : ''}${i}`] };
});
const CITIES = [
	['Žilina', 49.2231, 18.7394, 'dpmz sad-zilina-as zssk'], ['Bratislava', 48.1486, 17.1077, 'dpb ids-bk_regional zssk'], ['Košice', 48.7164, 21.2611, 'eurobus-as zssk'], ['Prešov', 48.9984, 21.2339, 'dpmp sad-presov-sk zssk'], ['Banská Bystrica', 48.7363, 19.1462, 'sad-zvolen-as zssk'],
	['Nitra', 48.3069, 18.0864, 'arriva-nitra-as zssk'], ['Trnava', 48.3774, 17.5872, 'arriva-trnava-as zssk'], ['Trenčín', 48.8945, 18.0444, 'sad-trencin-as zssk'], ['Martin', 49.0636, 18.9214, 'sad-zilina-as zssk'], ['Poprad', 49.0614, 20.298, 'sad-poprad-as zssk'],
].map(([Name, Lat, Lon, ids]) => ({ Name, Lat, Lon, Suggested: ids.split(' ') }));
const type = (p) => (p.Providers[0] === 'zssk' ? 'rail' : p.Providers[0].startsWith('dpm') || p.Providers[0] === 'dpb' ? 'city' : 'regional');

// Like the search of the server: every word has to be somewhere in the name.
function finder(home) {
	const search = async (q, more = []) => {
		const ids = [...home.Suggested, ...more];
		return STOPS.filter((p) => ids.includes(p.Providers[0]) && fold(q).trim().split(' ').every((w) => fold(p.Name).includes(w)));
	};
	return (name) => findStops(name, { search, home, cities: CITIES, type });
}

async function understand(town, text, lang) {
	const find = finder(CITIES.find((c) => c.Name === town));
	const route = async (r) => {
		const [from, to] = [r.From ? await find(r.From) : [], await find(r.To)];
		const end = to.find((p) => p.Stops[0] !== from[0]?.Stops[0]);
		return end ? { From: from[0], To: end, Missing: r.From && !from.length, Fit: Math.min(end.Fit, from[0]?.Fit ?? 1), ...moment(r, NOW) } : null;
	};
	const said = readings(text, lang);
	let x = await settle(said, route);
	if (!x && said.every((r) => r.Weak)) for (const r of said) if ((x = await route(r)) && !x.Missing) break;
	return x;
}

const clock = (sec) => (sec ? new Date(sec * 1000).toLocaleString('sv', { timeZone: 'Europe/Bratislava' }).slice(5, 16) : '');
let count = 0;
let bad = 0;
function check(what, got, want) {
	count++;
	if (got === want) return;
	bad++;
	console.log(`BAD ${what}\n    got  ${got}\n    want ${want}`);
}

// Places. "?" after the wanted trip: it has to be asked about. "-": nothing may be offered. "!": the start is unknown.
const TRIPS = `
Žilina|en|I need to get to Bratislava airport, my flight is at 6 pm|here > Letisko / Airport
Žilina|en|from Limbova to Bratislava airport|Limbová > Letisko / Airport
Žilina|en|I am at Bratislava airport and need to go to Zilina|Letisko / Airport > Žilina, AS
Žilina|sk|potrebujem na letisko v Bratislave|here > Letisko / Airport
Žilina|cs|potřebuji na letiště v Bratislavě|here > Letisko / Airport
Žilina|de|Ich muss zum Flughafen Bratislava|here > Letisko / Airport
Žilina|hu|a pozsonyi repülőtérre szeretnék menni|here > Letisko / Airport
Žilina|pl|muszę na lotnisko w Bratysławie|here > Letisko / Airport
Žilina|uk|мені треба в аеропорт Братислава|here > Letisko / Airport
Žilina|ru|мне нужно в аэропорт Братиславы|here > Letisko / Airport
Žilina|en|I must be at Kosice airport by 10|-
Žilina|en|I need to get to Vienna airport|-
Košice|en|take me to the airport|-
Žilina|en|take me to the airport|here > Dolný Hričov, letisko ?
Poprad|en|I need to go to the train station|here > Poprad-Tatry
Poprad|sk|potrebujem na stanicu|here > Poprad-Tatry
Poprad|sk|na stanicu|here > Poprad-Tatry
Poprad|de|ich muss zum Bahnhof|here > Poprad-Tatry
Poprad|en|I need to go to the hospital|here > Poprad, Juh-nemocnica
Košice|en|take me to the city center|here > Košice, centrum
Martin|en|take me to the city center|here > Martin, centrum
Poprad|en|take me to the city center|here > Poprad, centrum
Trnava|en|take me to the city center|here > Trnava, centrum
Trenčín|en|take me to the city center|here > Trenčín, centrum
Banská Bystrica|sk|chcem ísť do centra|here > Banská Bystrica, centrum
Nitra|en|take me to the city center|here > Nitra, Centrum
Žilina|de|bringen Sie mich ins Zentrum|here > Štefánikovo nám.
Bratislava|ru|мне нужно в центр|here > Centrum
Nitra|en|I need to go to the hospital|-
Košice|en|I need to go to the hospital|here > Košice, Nemocnica Šaca ?
Bratislava|en|I need to go to the hospital|here > Nemocnica Kramáre ?
Prešov|en|I need to go to the hospital|here > Fakultná nemocnica
Prešov|en|I need to go to the castle|-
Žilina|hu|a kórházba kell mennem|here > Fakultná nemocnica
Žilina|en|to the bus station|here > Autobus. nástupište
Bratislava|en|take me to the bus station|here > Autobusová stanica
Košice|en|how do I get to the bus station|here > Košice, AS
Prešov|sk|potrebujem na autobusovú stanicu|here > Prešov, AS
Banská Bystrica|en|to the bus station|here > Banská Bystrica, AS
Nitra|cs|potřebuji na autobusové nádraží|here > Nitra, AS
Trnava|de|ich muss zum Busbahnhof|here > Trnava, Autobusová stanica
Trenčín|pl|muszę na dworzec autobusowy|here > Trenčín, AS
Martin|en|to the bus station|here > Martin, aut.st.
Poprad|ru|мне нужно на автовокзал|here > Poprad AS
Žilina|en|I need to get to the bus station in Martin|here > Martin, aut.st.
Bratislava|en|I'm at Eurovea, need to get to the airport tomorrow at 5 am|! > Letisko / Airport
Žilina|sk|som na Vlčincoch, potrebujem do nemocnice|! > Fakultná nemocnica
Bratislava|de|Ich bin in Karlova Ves und muss zum Flughafen|! > Letisko / Airport
Bratislava|cs|jsem u Eurovey, potřebuji na letiště|! > Letisko / Airport
Bratislava|hu|Euroveánál vagyok, a reptérre kell mennem|! > Letisko / Airport
Bratislava|pl|jestem w Eurovea, muszę na lotnisko|! > Letisko / Airport
Bratislava|uk|я біля Єуровеа, мені треба на вокзал|! > Hlavná stanica
Bratislava|ru|я в Эуровеа, мне нужно в аэропорт|! > Letisko / Airport
Bratislava|en|I need to go to Dubravka|here > Dúbravská cesta ?
Bratislava|sk|na Nivy|here > Autobusová stanica
Bratislava|sk|na Mlynské nivy|here > Autobusová stanica
Banská Bystrica|sk|z Bystrice do Zvolena|Banská Bystrica, AS > Zvolen osob.st.
Žilina|en|I need to get to Zvolen|here > Zvolen osob.st.
Žilina|sk|do Trnového|here > Dolná Trnovská ?
Žilina|sk|z hlín na bôrik|! > Dolný Hričov, Borina
Žilina|sk|na bôrik|here > Dolný Hričov, Borina ?
Žilina|sk|z Hájika na stanicu|! > Železničná stanica
Bratislava|en|hello|-
Bratislava|sk|dobrý deň|-
Bratislava|en|I need to go to Nove Mesto|here > MiÚ Nové Mesto ?
Žilina|sk|do Čadce|here > Čadca
Žilina|en|I need to go to Prague|here > Praha hl.n.
Bratislava|sk|do Kežmarku|here > Kežmarok
Žilina|en|I'm not at Limbova, I'm at Aupark, need to get to Brodno|Veľ. okružná, AUPARK > Brodno
Žilina|en|I'm not at Limbova, I'm at Hajik and need to get to Brodno|! > Brodno
Žilina|en|I don't want to go to Brodno, I want to go to Aupark|here > Veľ. okružná, AUPARK
Žilina|en|I don't want to go to Brodno|-
Žilina|sk|nejdem na Brodno ale na Poštovú|here > Poštová
Žilina|sk|nie som na Limbovej, som na Poštovej a potrebujem na Brodno|Poštová > Brodno
Žilina|sk|som, počkaj, som, som na limbovej a chcel by som ísť do vrania, alebo nie do brodna do brodna|Limbová > Brodno
Žilina|sk|som na Limbovej a chcem ísť do Univerzity, vlastne do Brodna|Limbová > Brodno
Žilina|sk|z Limbovej na stanicu, nie, do Brodna|Limbová > Brodno
Žilina|sk|z Limbovej na stanicu alebo nie Brodno|Limbová > Brodno
Žilina|sk|som na Limbovej počkaj a chcem do Brodna|Limbová > Brodno
Žilina|en|from Limbova to the hospital, no wait, to Brodno|Limbová > Brodno
Žilina|en|I'm at Aupark, sorry, I mean I'm at Limbova and need to get to Brodno|Limbová > Brodno
Žilina|de|von Limbova nach Aupark, nein, nach Brodno|Limbová > Brodno
Žilina|cs|z Limbové na nádraží, nebo ne, do Brodna|Limbová > Brodno
Žilina|pl|z Limbovej na dworzec, albo nie, do Brodna|Limbová > Brodno
Žilina|uk|з Лімбової до вокзалу, ні, до Бродна|Limbová > Brodno
Žilina|ru|с Лимбовой до больницы, или нет, до Бродно|Limbová > Brodno
Žilina|hu|Limbovától az állomásra, vagy nem, Brodnóba|Limbová > Brodno
Žilina|sk|z Limbovej do Brodna, pardon, na stanicu|Limbová > Železničná stanica
Žilina|cs|nechci na Brodno, chci na Limbovou|here > Limbová
Žilina|de|ich will nicht nach Brodno, ich will nach Limbova|here > Limbová
Žilina|hu|nem Brodnóra akarok menni, hanem Limbovára szeretnék menni|here > Limbová
Žilina|pl|nie chcę na Brodno, chcę na Limbową|here > Limbová
Žilina|uk|я не хочу на Бродно, я хочу на Лімбову|here > Limbová
Žilina|ru|я не хочу в Бродно, мне нужно на Лимбову|here > Limbová
Žilina|en|I don't know how to get from Limbova to Brodno|Limbová > Brodno
Žilina|en|I came from Limbova by accident and now I'm at Aupark and need to get to Brodno|Veľ. okružná, AUPARK > Brodno
Žilina|en|from Limbova to Brodno via the train station|Limbová > Brodno
Žilina|sk|z Limbovej na stanicu a potom na Brodno|Limbová > Brodno
Žilina|en|help im at limbova need to get to brodno fast|Limbová > Brodno
Žilina|en|limbva to brondo|Limbová > Brodno ?
Žilina|pl|z Limbowej na Brodno|Limbová > Brodno
Žilina|uk|Я на Лімбовій, мені треба на Бродно|Limbová > Brodno
Žilina|ru|Я на Лимбовой, мне нужно в Бродно|Limbová > Brodno
Žilina|en|I'm at the hospital, need the train station|Fakultná nemocnica > Železničná stanica
Žilina|en|It's raining, my phone is at 3 percent, Limbova to Brodno please|Limbová > Brodno
Bratislava|sk|z 8. mája na 29. augusta|8. mája > 29. augusta
Bratislava|en|I'm on Trnavske Mito and want to go to Zlate piesky|Trnavské mýto > Zlaté piesky
Prešov|sk|zo sídliska 3 na Solivar|Sídlisko III > Solivar
`;

// Times, for a trip that is always the same. "?": said, but only guessed at. "<": the time to be there.
const TIMES = {
	en: ['from Limbova to Brodno', `at 8|11 08:00; tonight at 8|11 20:00; at 8 tonight|11 20:00; tomorrow evening at 8|12 20:00; tomorrow at 8 in the evening|12 20:00; tomorrow morning at 7|12 07:00; tomorrow afternoon at 3|12 15:00; in two hours|11 09:30; in half an hour|11 08:00; in 20 minutes|11 07:50; on Friday|15 08:00 ?; on Sunday at 10|17 10:00; next Monday at 9|11 09:00; on Monday at 6 am|18 06:00; at five thirty|11 17:30; at 17 30|11 17:30; at 1730|11 17:30; at 5:30 pm|11 17:30; at half past nine|11 09:30; at quarter to nine|11 08:45; at noon|11 12:00; at midnight|12 00:00; tomorrow|12 08:00 ?; tomorrow evening|12 19:00 ?; by 9|< 11 09:00; by 11 pm|< 11 23:00; before 6 pm|< 11 18:00; 6 pm|11 18:00; half past 6 pm|11 18:30; tomorrow 7 am|12 07:00; at 8 or 9|11 08:00 ?; at the weekend|now ?`],
	sk: ['z Limbovej na Brodno', `o ôsmej|11 08:00; zajtra večer o ôsmej|12 20:00; zajtra o ôsmej večer|12 20:00; dnes večer o 6|11 18:00; zajtra ráno o 7|12 07:00; zajtra popoludní o tretej|12 15:00; o tretej poobede|11 15:00; o dve hodiny|11 09:30; o hodinu|11 08:30; o pol hodinu|11 08:00; o desať minút|11 07:40; v piatok|15 08:00 ?; v piatok o siedmej|15 07:00; v nedeľu o 10|17 10:00; o 17 30|11 17:30; o ôsmej tridsať|11 08:30; o pol deviatej|11 08:30; o štvrť na deväť|11 08:15; o trištvrte na deväť|11 08:45; o dvadsiatej|11 20:00; na ôsmu|< 11 08:00; pozajtra o 9|13 09:00; na obed|11 12:00; o polnoci|12 00:00`],
	cs: ['z Limbové na Brodno', `zítra večer v osm|12 20:00; dnes večer v 8|11 20:00; zítra ráno v 7|12 07:00; ve tři odpoledne|11 15:00; za dvě hodiny|11 09:30; v pátek|15 08:00 ?; v neděli v 10|17 10:00; v půl deváté|11 08:30; ve čtvrt na devět|11 08:15; v 17 30|11 17:30`],
	de: ['von Limbova nach Brodno', `um acht|11 08:00; morgen Abend um acht|12 20:00; heute Abend um acht|11 20:00; morgen früh um 7|12 07:00; morgen um drei Uhr nachmittags|12 15:00; in zwei Stunden|11 09:30; in einer halben Stunde|11 08:00; am Samstag um 9|16 09:00; am Freitag|15 08:00 ?; um halb neun|11 08:30; um Viertel vor neun|11 08:45; um 17 Uhr 30|11 17:30; bis neun Uhr|< 11 09:00; um Mitternacht|12 00:00`],
	hu: ['Limbováról Brodnóra', `nyolckor|11 08:00; ma este nyolckor|11 20:00; holnap este 8-kor|12 20:00; holnap reggel hétkor|12 07:00; délután háromkor|11 15:00; két óra múlva|11 09:30; 20 perc múlva|11 07:50; pénteken|15 08:00 ?; vasárnap tízkor|17 10:00; fél kilenckor|11 08:30; háromnegyed kilenckor|11 08:45`],
	pl: ['z Limbowej na Brodno', `o ósmej|11 08:00; jutro wieczorem o ósmej|12 20:00; dziś wieczorem o 8|11 20:00; jutro rano o 7|12 07:00; o trzeciej po południu|11 15:00; za dwie godziny|11 09:30; w piątek|15 08:00 ?; w niedzielę o 10|17 10:00; o wpół do dziewiątej|11 08:30; o 17 30|11 17:30`],
	uk: ['з Лімбової на Бродно', `о восьмій|11 08:00; завтра ввечері о 8|12 20:00; сьогодні ввечері о восьмій|11 20:00; завтра вранці о 7|12 07:00; о третій годині дня|11 15:00; через дві години|11 09:30; у п'ятницю|15 08:00 ?; в неділю о 10|17 10:00; о 17 30|11 17:30`],
	ru: ['с Лимбовой на Бродно', `в восемь|11 08:00; завтра вечером в 8|12 20:00; завтра в 8 вечера|12 20:00; сегодня вечером в восемь|11 20:00; завтра утром в 7|12 07:00; в три часа дня|11 15:00; через два часа|11 09:30; в пятницу|15 08:00 ?; в воскресенье в 10|17 10:00; в половине девятого|11 08:30; в 17 30|11 17:30`],
};

for (const line of TRIPS.trim().split('\n')) {
	const [town, lang, text, want] = line.split('|');
	const x = await understand(town, text, lang);
	check(`${town} ${lang} "${text}"`, x ? `${x.Missing ? '!' : x.From ? tidy(x.From.Name).replace('Bratislava, L', 'L') : 'here'} > ${tidy(x.To.Name).replace('Bratislava, L', 'L')}${!x.Missing && x.Fit < SURE ? ' ?' : ''}` : '-', want);
}

// The time may come before or after the places.
for (const [lang, [way, list]] of Object.entries(TIMES)) for (const pair of list.split(';')) {
	const [said, want] = pair.trim().split('|');
	for (const text of [`${way} ${said}`, `${said} ${way}`]) {
		const x = await understand('Žilina', text, lang);
		const time = x && (x.By ? `< ${clock(x.By).slice(3)}` : x.Time ? clock(x.Time).slice(3) : 'now');
		check(`${lang} "${text}"`, x ? `${tidy(x.From?.Name ?? '?')} > ${tidy(x.To.Name)} ${time}${x.Vague ? ' ?' : ''}` : '-', `Limbová > Brodno ${want}`);
	}
}

// Nobody's phone may freeze on a long or odd sentence.
const PIECES = 'i am at from to need want get на в до я хочу треба з z na do som chcem potrebujem ale a | , ich bin am zum will und brodno limbova stanica 8 o um at by half past nie not friday večer'.split(' ');
let seed = 7;
const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
let slowest = 0;
for (let k = 0; k < 1500; k++) {
	const some = Array.from({ length: 3 + Math.floor(next() * 6) }, () => PIECES[Math.floor(next() * PIECES.length)]);
	let text = '';
	while (text.length < 240) text += `${some[Math.floor(next() * some.length)]} `;
	const began = performance.now();
	readings(text.slice(0, 240), 'en');
	if (k > 20) slowest = Math.max(slowest, performance.now() - began);
}
check('the longest time for one sentence is under 150 ms', slowest < 150, true);

console.log(`${count - bad} of ${count} right`);
process.exit(bad ? 1 : 0);
