import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Builds web/privacy/index.html: the same policy in every language of the app. Run it after editing a text.
const GIT = 'https://github.com/xxyzaxis/Tranport-Application-SLK/issues';
const DP = 'https://dataprotection.gov.sk';

const T = {
	sk: {
		Name: 'Slovenčina', Title: 'Ochrana osobných údajov', Date: 'Platí od 24. decembra 2026', Lead: 'Spoje môžete používať bez účtu. Nemáme reklamy, údaje nepredávame a nesledujeme, aké spoje si hľadáte.',
		Who: ['Kto za údaje zodpovedá', 'Prevádzkovateľ stránky slovaktransit.xyz a aplikácií Spoje', 'prevádzkovateľ projektu Spoje', 'Kontakt', 'projekt na GitHube', 'je verejný, nepíšte tam osobné údaje'],
		What: 'Čo ukladáme a prečo', Head: ['Údaje', 'Prečo a na akom základe', 'Ako dlho'],
		Rows: [
			['E-mailový účet', 'e-mail, overovacia hodnota hesla (samotné heslo nikdy nedostaneme), kľúč dvojfaktorového overenia (zašifrovaný), zoznam prihlásených zariadení s časom, synchronizované obľúbené, nastavenia, posledné hľadania a aktuálny plán cesty, a jazyk, motív a farba, v ktorých vám posielame e-maily', 'Aby fungovalo prihlásenie a synchronizácia, o ktoré ste požiadali (zmluva, čl. 6 ods. 1 písm. b GDPR)', 'Kým účet nezmažete. Po 2 rokoch bez použitia ho zmažeme sami. Zariadenie odhlásime po 180 dňoch bez použitia.'],
			['Prihlasovací kód', 'kód, ktorým prihlásite ďalšie zariadenie, a typ toho zariadenia', 'Aby sa dalo prihlásiť bez hesla (zmluva)', 'Niekoľko minút'],
			['Synchronizačný kód', 'obľúbené, nastavenia, posledné hľadania a aktuálny plán cesty pod kódom, bez mena a e-mailu', 'Aby fungovala synchronizácia (zmluva)', '2 roky od posledného použitia'],
			['Inteligentné hľadanie', 'text, ktorý napíšete ako otázku alebo na ktorý sa nič nenájde, a vybrané mesto. Spracuje ho AI v Cloudflare, bez mena, účtu a polohy', 'Aby hľadanie rozumelo otázkam (oprávnený záujem). Vypnete v Nastaveniach → Všeobecné.', 'Odpoveď na rovnaký text si pamätáme najviac 7 dní, bez toho, kto sa pýtal'],
			['Hlas', 'nahrávka toho, čo poviete po ťuknutí na mikrofón (najviac 12 sekúnd), a vybrané mesto. AI v Cloudflare (Workers AI) ju zmení na text, bez mena, účtu a polohy. S textom sa potom zaobchádza ako pri inteligentnom hľadaní. Ak naša služba neodpovedá, aplikácia vám to povie a ďalší pokus môže použiť rozpoznávanie reči vášho prehliadača alebo telefónu podľa podmienok jeho výrobcu', 'Aby ste mohli cestu povedať namiesto písania (oprávnený záujem). Bez ťuknutia na mikrofón sa nič nenahráva.', 'Nahrávku neukladáme, po zmene na text zanikne'],
			['Počítanie návštev', 'denné súčty podľa typu zariadenia, verzie a krajiny. Z IP adresy a typu prehliadača vypočítame odtlačok s náhodným kľúčom, aby sme vás za deň nezarátali dvakrát', 'Aby sme vedeli, koľko ľudí Spoje používa (oprávnený záujem, písm. f). Vypnete to v Nastaveniach → Údaje a súkromie.', 'Odtlačok aj kľúč sa vymažú nasledujúci deň pri prvej návšteve. Zostanú len súčty, z ktorých sa nedá zistiť, kto ste.'],
			['Správcovia stránky', 'e-mail a záznam o tom, čo v správe zmenili', 'Bezpečnosť a možnosť vrátiť zmeny (oprávnený záujem)', '180 dní, alebo kým si nezmažú účet'],
			['Ochrana pred zneužitím', 'IP adresa pri obmedzení počtu pokusov', 'Bezpečnosť (oprávnený záujem)', 'Asi minútu'],
		],
		Mail: 'E-maily posielame iba kvôli účtu: potvrdenie adresy, nové heslo, upozornenie na prihlásenie alebo zmenu zabezpečenia.',
		Device: ['Čo zostáva vo vašom zariadení', 'Obľúbené, nastavenia, história, uložené cestovné poriadky a prihlásenie sú v úložisku prehliadača alebo aplikácie. Sú potrebné na to, aby aplikácia fungovala, preto sa na ne nepýtame lištou s cookies. Na počítanie návštev v zariadení nič neukladáme. Všetko zmažete v Nastaveniach → Údaje a súkromie.', 'Poloha sa používa iba v zariadení na zobrazenie blízkych zastávok a na náš server sa neukladá. Kamera slúži iba na naskenovanie QR kódu.'],
		Else: ['Kto ďalší údaje spracúva', 'Stránku, databázu a e-maily prevádzkuje Cloudflare ako náš sprostredkovateľ. Mapy, cestovné poriadky a súbory na stiahnutie načítava vaše zariadenie priamo od týchto služieb, ktoré pritom vidia vašu IP adresu a pri mapách aj zobrazenú oblasť: OpenFreeMap, CARTO a VersaTiles (mapy), GitHub (cestovné poriadky, aktualizácie), otvorené dáta miest a dopravcov. Cloudflare a GitHub môžu údaje spracúvať aj v USA na základe rámca ochrany údajov EÚ – USA a štandardných zmluvných doložiek.', 'Správcovia stránky vidia iba anonymné súčty. Hlavný správca vidí aj e-maily účtov, ktorým dal prístup do správy. Obsah účtov správa nezobrazuje.'],
		Rights: 'Vaše práva', List: [
			['Prístup a prenos', 'Nastavenia → váš účet → Stiahnuť moje údaje.'], ['Výmaz', 'na tom istom mieste Zmazať účet. Zo servera sa zmaže okamžite.'],
			['Oprava', 'obľúbené a nastavenia zmeníte priamo v aplikácii. Pri zmene e-mailu si vytvorte účet s novou adresou a starý zmažte, údaje v zariadení zostanú.'],
			['Námietka', 'počítanie návštev vypnete v Nastaveniach → Údaje a súkromie. Rešpektujeme aj signály prehliadača Do Not Track a Global Privacy Control.'], ['Obmedzenie a otázky', 'napíšte nám, odpovieme do jedného mesiaca.']],
		Complain: ['Sťažnosť', 'Úrad na ochranu osobných údajov SR', 'alebo úrad vo vašej krajine'], End: 'O nikom automaticky nerozhodujeme ani ho neprofilujeme. Ak máte menej ako 16 rokov, vytvorte si účet so súhlasom rodiča.',
	},
	en: {
		Name: 'English', Title: 'Privacy policy', Date: 'In effect from December 24, 2026', Lead: 'You can use Spoje without an account. There are no ads, we do not sell data, and we do not track which connections you look up.',
		Who: ['Who is responsible', 'The operator of slovaktransit.xyz and the Spoje apps', 'the operator of the Spoje project', 'Contact', 'the project on GitHub', 'it is public, so do not post personal data there'],
		What: 'What we store and why', Head: ['Data', 'Why, and the legal basis', 'How long'],
		Rows: [
			['Email account', 'email, a value that verifies your password (we never receive the password itself), the two-factor key (encrypted), the list of signed-in devices with times, synced favorites, settings, recent searches and the current trip plan, and the language, theme and color your emails are sent in', 'To provide the sign-in and sync you asked for (contract, Art. 6(1)(b) GDPR)', 'Until you delete the account. We delete it after 2 years without use. Devices are signed out after 180 days without use.'],
			['Sign-in code', 'the code that signs in another device, and the type of that device', 'To let you sign in without the password (contract)', 'A few minutes'],
			['Sync code', 'favorites, settings, recent searches and the current trip plan under the code, without a name or email', 'To provide sync (contract)', '2 years after the last use'],
			['Smart search', 'the text you type as a question or that finds nothing, and the chosen city. AI at Cloudflare processes it, without your name, account or location', 'So that search understands questions (legitimate interest). Turn it off in Settings → General.', 'The answer to the same text is kept for up to 7 days, without who asked'],
			['Voice', 'a recording of what you say after you tap the microphone (at most 12 seconds) and the chosen city. AI at Cloudflare (Workers AI) turns it into text, without your name, account or location. The text is then handled like in smart search. If our service does not answer, the app tells you, and the next try may use the speech recognition of your browser or phone under the terms of its maker', 'So that you can say a trip instead of typing it (legitimate interest). Nothing is recorded unless you tap the microphone.', 'The recording is not stored; it is gone once it has been turned into text'],
			['Visit counting', 'daily totals by device type, version and country. We turn the IP address and browser type into a fingerprint with a random key, so that you are not counted twice in a day', 'To know how many people use Spoje (legitimate interest, point (f)). Turn it off in Settings → Data & privacy.', 'The fingerprint and the key are deleted at the first visit of the next day. Only totals remain, and they cannot show who you are.'],
			['Site admins', 'email and a log of what they changed in the admin panel', 'Security and being able to undo changes (legitimate interest)', '180 days, or until they delete their account'],
			['Abuse protection', 'IP address while limiting the number of attempts', 'Security (legitimate interest)', 'About a minute'],
		],
		Mail: 'We send email only about your account: confirming the address, a new password, and alerts about sign-ins or security changes.',
		Device: ['What stays on your device', 'Favorites, settings, history, saved timetables and your sign-in are kept in the storage of your browser or app. The app needs them to work, so there is no cookie banner for them. We store nothing on your device for visit counting. Delete everything in Settings → Data & privacy.', 'Your location is used only on the device to show nearby stops and is not stored on our server. The camera is used only to scan a QR code.'],
		Else: ['Who else processes data', 'Cloudflare runs the site, database and email as our processor. Your device loads maps, timetables and downloads directly from these services, which see your IP address and, for maps, the area shown: OpenFreeMap, CARTO and VersaTiles (maps), GitHub (timetables, updates), and open data of cities and operators. Cloudflare and GitHub may also process data in the USA under the EU–US Data Privacy Framework and standard contractual clauses.', 'Site admins see only anonymous totals. The owner also sees the emails of accounts that were given admin access. The admin panel does not show what is inside accounts.'],
		Rights: 'Your rights', List: [
			['Access and portability', 'Settings → your account → Download my data.'], ['Erasure', 'Delete account in the same place. It is removed from the server immediately.'],
			['Correction', 'change favorites and settings in the app. To change your email, create an account with the new address and delete the old one. The data on your device stays.'],
			['Objection', 'turn visit counting off in Settings → Data & privacy. We also respect the browser signals Do Not Track and Global Privacy Control.'], ['Restriction and questions', 'write to us. We answer within one month.']],
		Complain: ['Complaint', 'the Slovak data protection authority', 'or the one in your country'], End: 'We make no automated decisions about you and do not profile you. If you are under 16, create an account with a parent’s consent.',
	},
	cs: {
		Name: 'Čeština', Title: 'Ochrana osobních údajů', Date: 'Platí od 24. prosince 2026', Lead: 'Spoje můžete používat bez účtu. Nemáme reklamy, údaje neprodáváme a nesledujeme, jaká spojení hledáte.',
		Who: ['Kdo za údaje odpovídá', 'Provozovatel stránky slovaktransit.xyz a aplikací Spoje', 'provozovatel projektu Spoje', 'Kontakt', 'projekt na GitHubu', 'je veřejný, nepište tam osobní údaje'],
		What: 'Co ukládáme a proč', Head: ['Údaje', 'Proč a na jakém základě', 'Jak dlouho'],
		Rows: [
			['E-mailový účet', 'e-mail, ověřovací hodnota hesla (samotné heslo nikdy nedostaneme), klíč dvoufázového ověření (zašifrovaný), seznam přihlášených zařízení s časem, synchronizované oblíbené, nastavení, poslední hledání a aktuální plán cesty, a jazyk, motiv a barva, ve kterých vám posíláme e-maily', 'Aby fungovalo přihlášení a synchronizace, o které jste požádali (smlouva, čl. 6 odst. 1 písm. b GDPR)', 'Dokud účet nesmažete. Po 2 letech bez použití ho smažeme sami. Zařízení odhlásíme po 180 dnech bez použití.'],
			['Přihlašovací kód', 'kód, kterým přihlásíte další zařízení, a typ toho zařízení', 'Aby se dalo přihlásit bez hesla (smlouva)', 'Několik minut'],
			['Synchronizační kód', 'oblíbené, nastavení, poslední hledání a aktuální plán cesty pod kódem, beze jména a e-mailu', 'Aby fungovala synchronizace (smlouva)', '2 roky od posledního použití'],
			['Chytré hledání', 'text, který napíšete jako otázku nebo na který se nic nenajde, a vybrané město. Zpracuje ho AI v Cloudflare, bez jména, účtu a polohy', 'Aby hledání rozumělo otázkám (oprávněný zájem). Vypnete v Nastavení → Obecné.', 'Odpověď na stejný text si pamatujeme nejvýše 7 dní, bez toho, kdo se ptal'],
			['Hlas', 'nahrávka toho, co řeknete po klepnutí na mikrofon (nejvýše 12 sekund), a vybrané město. AI v Cloudflare (Workers AI) ji převede na text, bez jména, účtu a polohy. S textem se pak zachází jako u chytrého hledání. Pokud naše služba neodpovídá, aplikace vám to řekne a další pokus může použít rozpoznávání řeči vašeho prohlížeče nebo telefonu podle podmínek jeho výrobce', 'Abyste mohli cestu říct místo psaní (oprávněný zájem). Bez klepnutí na mikrofon se nic nenahrává.', 'Nahrávku neukládáme, po převodu na text zanikne'],
			['Počítání návštěv', 'denní součty podle typu zařízení, verze a země. Z IP adresy a typu prohlížeče vypočítáme otisk s náhodným klíčem, abychom vás za den nezapočítali dvakrát', 'Abychom věděli, kolik lidí Spoje používá (oprávněný zájem, písm. f). Vypnete to v Nastavení → Údaje a soukromí.', 'Otisk i klíč se smažou následující den při první návštěvě. Zůstanou jen součty, ze kterých nelze zjistit, kdo jste.'],
			['Správci stránky', 'e-mail a záznam o tom, co ve správě změnili', 'Bezpečnost a možnost vrátit změny (oprávněný zájem)', '180 dní, nebo dokud si nesmažou účet'],
			['Ochrana před zneužitím', 'IP adresa při omezení počtu pokusů', 'Bezpečnost (oprávněný zájem)', 'Asi minutu'],
		],
		Mail: 'E-maily posíláme jen kvůli účtu: potvrzení adresy, nové heslo, upozornění na přihlášení nebo změnu zabezpečení.',
		Device: ['Co zůstává ve vašem zařízení', 'Oblíbené, nastavení, historie, uložené jízdní řády a přihlášení jsou v úložišti prohlížeče nebo aplikace. Aplikace je potřebuje k fungování, proto se na ně neptáme lištou s cookies. Pro počítání návštěv do zařízení nic neukládáme. Vše smažete v Nastavení → Údaje a soukromí.', 'Poloha se používá jen v zařízení k zobrazení blízkých zastávek a na náš server se neukládá. Kamera slouží jen k naskenování QR kódu.'],
		Else: ['Kdo další údaje zpracovává', 'Stránku, databázi a e-maily provozuje Cloudflare jako náš zpracovatel. Mapy, jízdní řády a soubory ke stažení načítá vaše zařízení přímo od těchto služeb, které přitom vidí vaši IP adresu a u map i zobrazenou oblast: OpenFreeMap, CARTO a VersaTiles (mapy), GitHub (jízdní řády, aktualizace), otevřená data měst a dopravců. Cloudflare a GitHub mohou údaje zpracovávat i v USA na základě rámce ochrany údajů EU–USA a standardních smluvních doložek.', 'Správci stránky vidí jen anonymní součty. Hlavní správce vidí i e-maily účtů, kterým dal přístup do správy. Obsah účtů správa nezobrazuje.'],
		Rights: 'Vaše práva', List: [
			['Přístup a přenos', 'Nastavení → váš účet → Stáhnout moje údaje.'], ['Výmaz', 'na stejném místě Smazat účet. Ze serveru se smaže okamžitě.'],
			['Oprava', 'oblíbené a nastavení změníte přímo v aplikaci. Při změně e-mailu si vytvořte účet s novou adresou a starý smažte, údaje v zařízení zůstanou.'],
			['Námitka', 'počítání návštěv vypnete v Nastavení → Údaje a soukromí. Respektujeme i signály prohlížeče Do Not Track a Global Privacy Control.'], ['Omezení a dotazy', 'napište nám, odpovíme do jednoho měsíce.']],
		Complain: ['Stížnost', 'slovenský úřad na ochranu osobních údajů', 'nebo úřad ve vaší zemi (v Česku ÚOOÚ)'], End: 'O nikom automaticky nerozhodujeme ani ho neprofilujeme. Pokud je vám méně než 16 let, vytvořte si účet se souhlasem rodiče.',
	},
	de: {
		Name: 'Deutsch', Title: 'Datenschutzerklärung', Date: 'Gültig ab 24. Dezember 2026', Lead: 'Sie können Spoje ohne Konto nutzen. Es gibt keine Werbung, wir verkaufen keine Daten und verfolgen nicht, welche Verbindungen Sie suchen.',
		Who: ['Wer verantwortlich ist', 'Der Betreiber von slovaktransit.xyz und der Spoje-Apps', 'der Betreiber des Projekts Spoje', 'Kontakt', 'das Projekt auf GitHub', 'es ist öffentlich, schreiben Sie dort keine personenbezogenen Daten'],
		What: 'Was wir speichern und warum', Head: ['Daten', 'Warum und auf welcher Grundlage', 'Wie lange'],
		Rows: [
			['E-Mail-Konto', 'E-Mail, ein Wert zur Prüfung Ihres Passworts (das Passwort selbst erhalten wir nie), der Zwei-Faktor-Schlüssel (verschlüsselt), die Liste angemeldeter Geräte mit Zeiten, synchronisierte Favoriten, Einstellungen, letzte Suchen und der aktuelle Reiseplan sowie Sprache, Design und Farbe, in denen wir Ihnen E-Mails senden', 'Für die Anmeldung und Synchronisierung, um die Sie gebeten haben (Vertrag, Art. 6 Abs. 1 lit. b DSGVO)', 'Bis Sie das Konto löschen. Nach 2 Jahren ohne Nutzung löschen wir es. Geräte werden nach 180 Tagen ohne Nutzung abgemeldet.'],
			['Anmeldecode', 'der Code, mit dem Sie ein weiteres Gerät anmelden, und die Art dieses Geräts', 'Damit Sie sich ohne Passwort anmelden können (Vertrag)', 'Einige Minuten'],
			['Sync-Code', 'Favoriten, Einstellungen, letzte Suchen und der aktuelle Reiseplan unter dem Code, ohne Namen und E-Mail', 'Für die Synchronisierung (Vertrag)', '2 Jahre nach der letzten Nutzung'],
			['Intelligente Suche', 'der Text, den Sie als Frage eingeben oder zu dem nichts gefunden wird, und die gewählte Stadt. KI bei Cloudflare verarbeitet ihn, ohne Namen, Konto und Standort', 'Damit die Suche Fragen versteht (berechtigtes Interesse). Abschalten unter Einstellungen → Allgemein.', 'Die Antwort auf denselben Text wird höchstens 7 Tage aufbewahrt, ohne wer gefragt hat'],
			['Sprache', 'eine Aufnahme dessen, was Sie nach dem Tippen auf das Mikrofon sagen (höchstens 12 Sekunden), und die gewählte Stadt. KI bei Cloudflare (Workers AI) wandelt sie in Text um, ohne Namen, Konto und Standort. Der Text wird dann wie bei der intelligenten Suche behandelt. Antwortet unser Dienst nicht, sagt es Ihnen die App, und der nächste Versuch kann die Spracherkennung Ihres Browsers oder Telefons nach den Bedingungen des Herstellers nutzen', 'Damit Sie eine Fahrt sagen können, statt sie zu tippen (berechtigtes Interesse). Ohne Tippen auf das Mikrofon wird nichts aufgenommen.', 'Die Aufnahme wird nicht gespeichert und ist nach der Umwandlung in Text weg'],
			['Besuchszählung', 'Tagessummen nach Gerätetyp, Version und Land. Aus IP-Adresse und Browsertyp berechnen wir mit einem zufälligen Schlüssel einen Fingerabdruck, damit Sie an einem Tag nicht doppelt gezählt werden', 'Um zu wissen, wie viele Menschen Spoje nutzen (berechtigtes Interesse, lit. f). Abschalten unter Einstellungen → Daten & Datenschutz.', 'Fingerabdruck und Schlüssel werden beim ersten Besuch des nächsten Tages gelöscht. Es bleiben nur Summen, die nicht zeigen, wer Sie sind.'],
			['Administratoren', 'E-Mail und ein Protokoll ihrer Änderungen in der Verwaltung', 'Sicherheit und Rückgängigmachen von Änderungen (berechtigtes Interesse)', '180 Tage oder bis zur Löschung ihres Kontos'],
			['Schutz vor Missbrauch', 'IP-Adresse bei der Begrenzung von Versuchen', 'Sicherheit (berechtigtes Interesse)', 'Etwa eine Minute'],
		],
		Mail: 'E-Mails senden wir nur zu Ihrem Konto: Bestätigung der Adresse, neues Passwort sowie Hinweise auf Anmeldungen oder Sicherheitsänderungen.',
		Device: ['Was auf Ihrem Gerät bleibt', 'Favoriten, Einstellungen, Verlauf, gespeicherte Fahrpläne und Ihre Anmeldung liegen im Speicher Ihres Browsers oder der App. Die App braucht sie, deshalb gibt es dafür kein Cookie-Banner. Für die Besuchszählung speichern wir nichts auf Ihrem Gerät. Alles löschen Sie unter Einstellungen → Daten & Datenschutz.', 'Ihr Standort wird nur auf dem Gerät verwendet, um nahe Haltestellen zu zeigen, und nicht auf unserem Server gespeichert. Die Kamera dient nur zum Scannen eines QR-Codes.'],
		Else: ['Wer noch Daten verarbeitet', 'Cloudflare betreibt Website, Datenbank und E-Mail als unser Auftragsverarbeiter. Karten, Fahrpläne und Downloads lädt Ihr Gerät direkt von diesen Diensten, die dabei Ihre IP-Adresse und bei Karten den gezeigten Bereich sehen: OpenFreeMap, CARTO und VersaTiles (Karten), GitHub (Fahrpläne, Updates) sowie offene Daten von Städten und Verkehrsunternehmen. Cloudflare und GitHub können Daten auch in den USA verarbeiten, auf Grundlage des EU-US-Datenschutzrahmens und von Standardvertragsklauseln.', 'Administratoren sehen nur anonyme Summen. Der Inhaber sieht auch die E-Mails der Konten mit Verwaltungszugang. Die Verwaltung zeigt keine Inhalte von Konten.'],
		Rights: 'Ihre Rechte', List: [
			['Auskunft und Übertragbarkeit', 'Einstellungen → Ihr Konto → Meine Daten herunterladen.'], ['Löschung', 'an derselben Stelle Konto löschen. Es wird sofort vom Server entfernt.'],
			['Berichtigung', 'Favoriten und Einstellungen ändern Sie in der App. Für eine neue E-Mail erstellen Sie ein Konto mit der neuen Adresse und löschen das alte. Die Daten auf Ihrem Gerät bleiben.'],
			['Widerspruch', 'die Besuchszählung schalten Sie unter Einstellungen → Daten & Datenschutz ab. Wir beachten auch die Browsersignale Do Not Track und Global Privacy Control.'], ['Einschränkung und Fragen', 'schreiben Sie uns. Wir antworten innerhalb eines Monats.']],
		Complain: ['Beschwerde', 'die slowakische Datenschutzbehörde', 'oder die Behörde in Ihrem Land'], End: 'Wir treffen keine automatisierten Entscheidungen über Sie und erstellen keine Profile. Wenn Sie unter 16 sind, erstellen Sie ein Konto mit Zustimmung eines Elternteils.',
	},
	hu: {
		Name: 'Magyar', Title: 'Adatvédelmi tájékoztató', Date: 'Hatályos 2026. december 24-től', Lead: 'A Spoje fiók nélkül is használható. Nincsenek hirdetések, nem adunk el adatokat, és nem követjük, milyen járatokat keres.',
		Who: ['Ki felel az adatokért', 'A slovaktransit.xyz oldal és a Spoje alkalmazások üzemeltetője', 'a Spoje projekt üzemeltetője', 'Kapcsolat', 'a projekt a GitHubon', 'nyilvános, ne írjon oda személyes adatot'],
		What: 'Mit tárolunk és miért', Head: ['Adatok', 'Miért, és milyen jogalapon', 'Meddig'],
		Rows: [
			['E-mail-fiók', 'e-mail-cím, a jelszót ellenőrző érték (magát a jelszót soha nem kapjuk meg), a kétlépcsős kulcs (titkosítva), a bejelentkezett eszközök listája időpontokkal, a szinkronizált kedvencek, beállítások, legutóbbi keresések és az aktuális útiterv, valamint a nyelv, téma és szín, amelyben az e-maileket küldjük', 'Az Ön által kért bejelentkezéshez és szinkronizáláshoz (szerződés, GDPR 6. cikk (1) b))', 'Amíg nem törli a fiókot. 2 év használaton kívül mi töröljük. Az eszközök 180 nap használaton kívül kijelentkeznek.'],
			['Bejelentkezési kód', 'a kód, amellyel egy másik eszközt bejelentkeztet, és annak típusa', 'Hogy jelszó nélkül is bejelentkezhessen (szerződés)', 'Néhány perc'],
			['Szinkronkód', 'kedvencek, beállítások, legutóbbi keresések és az aktuális útiterv a kód alatt, név és e-mail nélkül', 'A szinkronizáláshoz (szerződés)', '2 év az utolsó használattól'],
			['Okos keresés', 'a kérdésként beírt vagy találat nélküli szöveg és a kiválasztott város. A Cloudflare MI-je dolgozza fel, név, fiók és helyzet nélkül', 'Hogy a keresés értse a kérdéseket (jogos érdek). Kikapcsolható: Beállítások → Általános.', 'Az azonos szövegre adott választ legfeljebb 7 napig őrizzük, a kérdező nélkül'],
			['Hang', 'annak felvétele, amit a mikrofonra koppintás után mond (legfeljebb 12 másodperc), és a kiválasztott város. A Cloudflare MI-je (Workers AI) alakítja szöveggé, név, fiók és helyzet nélkül. A szöveget ezután az okos kereséshez hasonlóan kezeljük. Ha a szolgáltatásunk nem válaszol, az alkalmazás szól, és a következő próbálkozás a böngésző vagy a telefon beszédfelismerését használhatja, annak gyártói feltételei szerint', 'Hogy gépelés helyett elmondhassa, hová utazik (jogos érdek). A mikrofonra koppintás nélkül semmi sem rögzül.', 'A felvételt nem tároljuk, a szöveggé alakítás után megszűnik'],
			['Látogatásszámlálás', 'napi összesítések eszköztípus, verzió és ország szerint. Az IP-címből és a böngésző típusából véletlen kulccsal ujjlenyomatot számítunk, hogy egy nap ne számoljuk kétszer', 'Hogy tudjuk, hányan használják a Spojét (jogos érdek, f) pont). Kikapcsolható: Beállítások → Adatok és adatvédelem.', 'Az ujjlenyomat és a kulcs a következő nap első látogatásakor törlődik. Csak összesítések maradnak, amelyekből nem derül ki, ki Ön.'],
			['Az oldal kezelői', 'e-mail-cím és napló arról, mit módosítottak', 'Biztonság és a módosítások visszavonása (jogos érdek)', '180 nap, vagy amíg nem törlik a fiókjukat'],
			['Visszaélés elleni védelem', 'IP-cím a próbálkozások korlátozásakor', 'Biztonság (jogos érdek)', 'Körülbelül egy perc'],
		],
		Mail: 'E-mailt csak a fiókjával kapcsolatban küldünk: a cím megerősítése, új jelszó, valamint értesítés bejelentkezésről vagy biztonsági változásról.',
		Device: ['Mi marad az eszközén', 'A kedvencek, beállítások, előzmények, mentett menetrendek és a bejelentkezés a böngésző vagy az alkalmazás tárhelyén vannak. Ezek kellenek a működéshez, ezért nincs hozzájuk sütisáv. A látogatásszámláláshoz semmit sem tárolunk az eszközén. Mindent törölhet: Beállítások → Adatok és adatvédelem.', 'A helyzetét csak az eszköz használja a közeli megállók megjelenítéséhez, a szerverünkön nem tároljuk. A kamera csak QR-kód beolvasására szolgál.'],
		Else: ['Ki dolgozza még fel az adatokat', 'Az oldalt, az adatbázist és az e-maileket a Cloudflare üzemelteti adatfeldolgozóként. A térképeket, menetrendeket és letöltéseket az eszköze közvetlenül ezektől a szolgáltatásoktól tölti be, amelyek látják az IP-címét, térképnél a megjelenített területet is: OpenFreeMap, CARTO és VersaTiles (térképek), GitHub (menetrendek, frissítések), valamint városok és szolgáltatók nyílt adatai. A Cloudflare és a GitHub az USA-ban is feldolgozhat adatokat az EU–USA adatvédelmi keret és általános szerződési feltételek alapján.', 'Az oldal kezelői csak névtelen összesítéseket látnak. A tulajdonos a kezelői hozzáférést kapott fiókok e-mail-címét is látja. A kezelőfelület nem mutatja a fiókok tartalmát.'],
		Rights: 'Az Ön jogai', List: [
			['Hozzáférés és hordozhatóság', 'Beállítások → a fiókja → Adataim letöltése.'], ['Törlés', 'ugyanott: Fiók törlése. A szerverről azonnal törlődik.'],
			['Helyesbítés', 'a kedvenceket és beállításokat az alkalmazásban módosíthatja. Új e-mailhez hozzon létre fiókot az új címmel, és törölje a régit. Az eszközén lévő adatok megmaradnak.'],
			['Tiltakozás', 'a látogatásszámlálást kikapcsolhatja: Beállítások → Adatok és adatvédelem. Figyelembe vesszük a Do Not Track és a Global Privacy Control jelzést is.'], ['Korlátozás és kérdések', 'írjon nekünk, egy hónapon belül válaszolunk.']],
		Complain: ['Panasz', 'a szlovák adatvédelmi hatóság', 'vagy az Ön országának hatósága (Magyarországon a NAIH)'], End: 'Senkiről nem hozunk automatikus döntést, és nem készítünk profilt. Ha 16 évesnél fiatalabb, szülői hozzájárulással hozzon létre fiókot.',
	},
	pl: {
		Name: 'Polski', Title: 'Polityka prywatności', Date: 'Obowiązuje od 24 grudnia 2026', Lead: 'Ze Spoje można korzystać bez konta. Nie ma reklam, nie sprzedajemy danych i nie śledzimy, jakich połączeń szukasz.',
		Who: ['Kto odpowiada za dane', 'Operator strony slovaktransit.xyz i aplikacji Spoje', 'operator projektu Spoje', 'Kontakt', 'projekt na GitHubie', 'jest publiczny, nie podawaj tam danych osobowych'],
		What: 'Co przechowujemy i dlaczego', Head: ['Dane', 'Dlaczego i na jakiej podstawie', 'Jak długo'],
		Rows: [
			['Konto e-mail', 'e-mail, wartość weryfikująca hasło (samego hasła nigdy nie otrzymujemy), klucz logowania dwuskładnikowego (zaszyfrowany), lista zalogowanych urządzeń z czasem, zsynchronizowane ulubione, ustawienia, ostatnie wyszukiwania i bieżący plan podróży oraz język, motyw i kolor, w których wysyłamy e-maile', 'Aby działało logowanie i synchronizacja, o które prosisz (umowa, art. 6 ust. 1 lit. b RODO)', 'Do usunięcia konta. Po 2 latach bez użycia usuwamy je sami. Urządzenia są wylogowywane po 180 dniach bez użycia.'],
			['Kod logowania', 'kod, którym logujesz kolejne urządzenie, i rodzaj tego urządzenia', 'Aby można było zalogować się bez hasła (umowa)', 'Kilka minut'],
			['Kod synchronizacji', 'ulubione, ustawienia, ostatnie wyszukiwania i bieżący plan podróży pod kodem, bez imienia i e-maila', 'Aby działała synchronizacja (umowa)', '2 lata od ostatniego użycia'],
			['Inteligentne wyszukiwanie', 'tekst wpisany jako pytanie lub bez wyników oraz wybrane miasto. Przetwarza go AI w Cloudflare, bez imienia, konta i lokalizacji', 'Aby wyszukiwanie rozumiało pytania (uzasadniony interes). Wyłączysz w Ustawienia → Ogólne.', 'Odpowiedź na ten sam tekst przechowujemy do 7 dni, bez informacji, kto pytał'],
			['Głos', 'nagranie tego, co powiesz po dotknięciu mikrofonu (najwyżej 12 sekund), oraz wybrane miasto. AI w Cloudflare (Workers AI) zamienia je na tekst, bez imienia, konta i lokalizacji. Z tekstem postępujemy potem jak przy inteligentnym wyszukiwaniu. Jeśli nasza usługa nie odpowiada, aplikacja o tym powie, a kolejna próba może użyć rozpoznawania mowy przeglądarki lub telefonu na warunkach ich producenta', 'Aby można było powiedzieć trasę zamiast ją wpisywać (uzasadniony interes). Bez dotknięcia mikrofonu nic się nie nagrywa.', 'Nagrania nie przechowujemy, znika po zamianie na tekst'],
			['Liczenie wizyt', 'dzienne sumy według rodzaju urządzenia, wersji i kraju. Z adresu IP i rodzaju przeglądarki obliczamy odcisk z losowym kluczem, aby w ciągu dnia nie policzyć cię dwa razy', 'Aby wiedzieć, ile osób korzysta ze Spoje (prawnie uzasadniony interes, lit. f). Wyłączysz to w Ustawienia → Dane i prywatność.', 'Odcisk i klucz są usuwane przy pierwszej wizycie następnego dnia. Zostają tylko sumy, z których nie wynika, kim jesteś.'],
			['Administratorzy strony', 'e-mail i dziennik zmian wprowadzonych w panelu', 'Bezpieczeństwo i możliwość cofnięcia zmian (prawnie uzasadniony interes)', '180 dni lub do usunięcia konta'],
			['Ochrona przed nadużyciami', 'adres IP przy ograniczaniu liczby prób', 'Bezpieczeństwo (prawnie uzasadniony interes)', 'Około minuty'],
		],
		Mail: 'E-maile wysyłamy tylko w sprawie konta: potwierdzenie adresu, nowe hasło oraz powiadomienia o logowaniu lub zmianie zabezpieczeń.',
		Device: ['Co zostaje na twoim urządzeniu', 'Ulubione, ustawienia, historia, zapisane rozkłady i logowanie są w pamięci przeglądarki lub aplikacji. Aplikacja potrzebuje ich do działania, dlatego nie pytamy o nie banerem cookies. Do liczenia wizyt nic nie zapisujemy na urządzeniu. Wszystko usuniesz w Ustawienia → Dane i prywatność.', 'Lokalizacja jest używana tylko na urządzeniu, aby pokazać pobliskie przystanki, i nie trafia na nasz serwer. Aparat służy tylko do skanowania kodu QR.'],
		Else: ['Kto jeszcze przetwarza dane', 'Stronę, bazę danych i e-maile prowadzi Cloudflare jako nasz podmiot przetwarzający. Mapy, rozkłady i pliki do pobrania urządzenie wczytuje bezpośrednio z tych usług, które widzą adres IP, a przy mapach także pokazany obszar: OpenFreeMap, CARTO i VersaTiles (mapy), GitHub (rozkłady, aktualizacje) oraz otwarte dane miast i przewoźników. Cloudflare i GitHub mogą przetwarzać dane także w USA na podstawie Ram ochrony danych UE–USA i standardowych klauzul umownych.', 'Administratorzy widzą tylko anonimowe sumy. Właściciel widzi też e-maile kont z dostępem do panelu. Panel nie pokazuje zawartości kont.'],
		Rights: 'Twoje prawa', List: [
			['Dostęp i przenoszenie', 'Ustawienia → twoje konto → Pobierz moje dane.'], ['Usunięcie', 'w tym samym miejscu Usuń konto. Znika z serwera natychmiast.'],
			['Sprostowanie', 'ulubione i ustawienia zmienisz w aplikacji. Aby zmienić e-mail, utwórz konto z nowym adresem i usuń stare. Dane na urządzeniu zostaną.'],
			['Sprzeciw', 'liczenie wizyt wyłączysz w Ustawienia → Dane i prywatność. Szanujemy też sygnały przeglądarki Do Not Track i Global Privacy Control.'], ['Ograniczenie i pytania', 'napisz do nas, odpowiemy w ciągu miesiąca.']],
		Complain: ['Skarga', 'słowacki urząd ochrony danych', 'lub urząd w twoim kraju (w Polsce UODO)'], End: 'Nie podejmujemy automatycznych decyzji ani nie tworzymy profili. Jeśli masz mniej niż 16 lat, załóż konto za zgodą rodzica.',
	},
	uk: {
		Name: 'Українська', Title: 'Політика приватності', Date: 'Діє з 24 грудня 2026 року', Lead: 'Spoje можна користуватися без облікового запису. Немає реклами, ми не продаємо даних і не відстежуємо, які рейси ви шукаєте.',
		Who: ['Хто відповідає за дані', 'Оператор сайту slovaktransit.xyz і застосунків Spoje', 'оператор проєкту Spoje', 'Контакт', 'проєкт на GitHub', 'він публічний, не пишіть там персональних даних'],
		What: 'Що ми зберігаємо і навіщо', Head: ['Дані', 'Навіщо і на якій підставі', 'Як довго'],
		Rows: [
			['Обліковий запис', 'ел. пошта, значення для перевірки пароля (самого пароля ми ніколи не отримуємо), ключ двофакторного входу (зашифрований), список пристроїв із часом входу, синхронізоване обране, налаштування, останні пошуки й поточний план поїздки, а також мова, тема й колір, якими ми надсилаємо листи', 'Щоб працювали вхід і синхронізація, про які ви просили (договір, ст. 6(1)(b) GDPR)', 'Доки ви не видалите обліковий запис. Після 2 років без використання ми видалимо його самі. Пристрої виходять після 180 днів без використання.'],
			['Код входу', 'код, яким ви входите на іншому пристрої, і тип цього пристрою', 'Щоб можна було увійти без пароля (договір)', 'Кілька хвилин'],
			['Код синхронізації', 'обране, налаштування, останні пошуки й поточний план поїздки під кодом, без імені та пошти', 'Щоб працювала синхронізація (договір)', '2 роки після останнього використання'],
			['Розумний пошук', 'текст, який ви пишете як запитання або за яким нічого не знайдено, і вибране місто. Його обробляє ШІ в Cloudflare, без імені, облікового запису та місцезнаходження', 'Щоб пошук розумів запитання (законний інтерес). Вимкнути можна в Налаштування → Загальні.', 'Відповідь на той самий текст зберігається до 7 днів, без того, хто питав'],
			['Голос', 'запис того, що ви скажете після натискання на мікрофон (щонайбільше 12 секунд), і вибране місто. ШІ в Cloudflare (Workers AI) перетворює його на текст, без імені, облікового запису й місцеположення. Далі з текстом поводимося так само, як у розумному пошуку. Якщо наша служба не відповідає, застосунок повідомить про це, а наступна спроба може використати розпізнавання мовлення вашого браузера чи телефона за умовами його виробника', 'Щоб маршрут можна було сказати, а не писати (законний інтерес). Без натискання на мікрофон нічого не записується.', 'Запис не зберігаємо, після перетворення на текст він зникає'],
			['Підрахунок відвідувань', 'денні суми за типом пристрою, версією та країною. З IP-адреси й типу браузера ми обчислюємо відбиток із випадковим ключем, щоб не порахувати вас двічі за день', 'Щоб знати, скільки людей користується Spoje (законний інтерес, п. f). Вимикається в Налаштування → Дані та приватність.', 'Відбиток і ключ видаляються під час першого відвідування наступного дня. Залишаються лише суми, з яких не видно, хто ви.'],
			['Адміністратори сайту', 'ел. пошта й журнал змін, які вони внесли', 'Безпека та можливість скасувати зміни (законний інтерес)', '180 днів або доки вони не видалять обліковий запис'],
			['Захист від зловживань', 'IP-адреса під час обмеження кількості спроб', 'Безпека (законний інтерес)', 'Приблизно хвилину'],
		],
		Mail: 'Листи надсилаємо лише щодо облікового запису: підтвердження адреси, новий пароль, сповіщення про вхід або зміну захисту.',
		Device: ['Що залишається на вашому пристрої', 'Обране, налаштування, історія, збережені розклади й вхід зберігаються в пам’яті браузера або застосунку. Вони потрібні для роботи, тому ми не показуємо банера про cookie. Для підрахунку відвідувань на пристрої нічого не зберігаємо. Видалити все можна в Налаштування → Дані та приватність.', 'Місцезнаходження використовується лише на пристрої, щоб показати зупинки поруч, і не зберігається на нашому сервері. Камера потрібна лише для сканування QR-коду.'],
		Else: ['Хто ще обробляє дані', 'Сайт, базу даних і пошту обслуговує Cloudflare як наш обробник. Карти, розклади й файли ваш пристрій завантажує напряму від цих служб, які бачать вашу IP-адресу, а для карт і показану область: OpenFreeMap, CARTO та VersaTiles (карти), GitHub (розклади, оновлення), відкриті дані міст і перевізників. Cloudflare і GitHub можуть обробляти дані також у США на основі Рамкової угоди ЄС – США про захист даних і стандартних договірних положень.', 'Адміністратори бачать лише анонімні суми. Власник бачить також пошту облікових записів, яким надав доступ до керування. Панель не показує вмісту облікових записів.'],
		Rights: 'Ваші права', List: [
			['Доступ і перенесення', 'Налаштування → ваш обліковий запис → Завантажити мої дані.'], ['Видалення', 'там само Видалити обліковий запис. Із сервера він зникає одразу.'],
			['Виправлення', 'обране й налаштування змінюються в застосунку. Щоб змінити пошту, створіть обліковий запис із новою адресою та видаліть старий. Дані на пристрої залишаться.'],
			['Заперечення', 'підрахунок відвідувань вимикається в Налаштування → Дані та приватність. Ми також поважаємо сигнали браузера Do Not Track і Global Privacy Control.'], ['Обмеження й запитання', 'напишіть нам, ми відповімо протягом місяця.']],
		Complain: ['Скарга', 'словацький орган із захисту даних', 'або орган у вашій країні'], End: 'Ми не ухвалюємо автоматичних рішень і не створюємо профілів. Якщо вам менше 16 років, створіть обліковий запис за згодою батьків.',
	},
	ru: {
		Name: 'Русский', Title: 'Политика конфиденциальности', Date: 'Действует с 24 декабря 2026 года', Lead: 'Spoje можно пользоваться без учётной записи. Нет рекламы, мы не продаём данные и не отслеживаем, какие рейсы вы ищете.',
		Who: ['Кто отвечает за данные', 'Оператор сайта slovaktransit.xyz и приложений Spoje', 'оператор проекта Spoje', 'Контакт', 'проект на GitHub', 'он публичный, не пишите там личных данных'],
		What: 'Что мы храним и зачем', Head: ['Данные', 'Зачем и на каком основании', 'Как долго'],
		Rows: [
			['Учётная запись', 'эл. почта, значение для проверки пароля (сам пароль мы никогда не получаем), ключ двухфакторного входа (зашифрован), список устройств со временем входа, синхронизированные избранное, настройки, последние поиски и текущий план поездки, а также язык, тема и цвет, в которых мы отправляем письма', 'Чтобы работали вход и синхронизация, о которых вы просили (договор, ст. 6(1)(b) GDPR)', 'Пока вы не удалите учётную запись. После 2 лет без использования мы удалим её сами. Устройства выходят после 180 дней без использования.'],
			['Код входа', 'код, которым вы входите на другом устройстве, и тип этого устройства', 'Чтобы можно было войти без пароля (договор)', 'Несколько минут'],
			['Код синхронизации', 'избранное, настройки, последние поиски и текущий план поездки под кодом, без имени и почты', 'Чтобы работала синхронизация (договор)', '2 года после последнего использования'],
			['Умный поиск', 'текст, который вы пишете как вопрос или по которому ничего не найдено, и выбранный город. Его обрабатывает ИИ в Cloudflare, без имени, учётной записи и местоположения', 'Чтобы поиск понимал вопросы (законный интерес). Отключить можно в Настройки → Общие.', 'Ответ на тот же текст хранится до 7 дней, без того, кто спрашивал'],
			['Голос', 'запись того, что вы скажете после нажатия на микрофон (не более 12 секунд), и выбранный город. ИИ в Cloudflare (Workers AI) превращает её в текст, без имени, учётной записи и местоположения. Дальше с текстом обращаемся так же, как в умном поиске. Если наша служба не отвечает, приложение сообщит об этом, а следующая попытка может использовать распознавание речи вашего браузера или телефона на условиях его производителя', 'Чтобы маршрут можно было сказать, а не писать (законный интерес). Без нажатия на микрофон ничего не записывается.', 'Запись не хранится, после превращения в текст она исчезает'],
			['Подсчёт посещений', 'дневные суммы по типу устройства, версии и стране. Из IP-адреса и типа браузера мы вычисляем отпечаток со случайным ключом, чтобы не посчитать вас дважды за день', 'Чтобы знать, сколько людей пользуется Spoje (законный интерес, п. f). Отключается в Настройки → Данные и конфиденциальность.', 'Отпечаток и ключ удаляются при первом посещении на следующий день. Остаются только суммы, по которым нельзя узнать, кто вы.'],
			['Администраторы сайта', 'эл. почта и журнал внесённых ими изменений', 'Безопасность и возможность отменить изменения (законный интерес)', '180 дней или пока они не удалят учётную запись'],
			['Защита от злоупотреблений', 'IP-адрес при ограничении числа попыток', 'Безопасность (законный интерес)', 'Около минуты'],
		],
		Mail: 'Письма отправляем только по поводу учётной записи: подтверждение адреса, новый пароль, уведомления о входе или изменении защиты.',
		Device: ['Что остаётся на вашем устройстве', 'Избранное, настройки, история, сохранённые расписания и вход хранятся в памяти браузера или приложения. Они нужны для работы, поэтому мы не показываем баннер о cookie. Для подсчёта посещений на устройстве ничего не сохраняем. Удалить всё можно в Настройки → Данные и конфиденциальность.', 'Местоположение используется только на устройстве, чтобы показать остановки рядом, и не хранится на нашем сервере. Камера нужна только для сканирования QR-кода.'],
		Else: ['Кто ещё обрабатывает данные', 'Сайт, базу данных и почту обслуживает Cloudflare как наш обработчик. Карты, расписания и файлы ваше устройство загружает напрямую от этих служб, которые видят ваш IP-адрес, а для карт и показанную область: OpenFreeMap, CARTO и VersaTiles (карты), GitHub (расписания, обновления), открытые данные городов и перевозчиков. Cloudflare и GitHub могут обрабатывать данные и в США на основе Рамочного соглашения ЕС – США о защите данных и стандартных договорных положений.', 'Администраторы видят только анонимные суммы. Владелец видит также почту учётных записей, которым дал доступ к управлению. Панель не показывает содержимое учётных записей.'],
		Rights: 'Ваши права', List: [
			['Доступ и перенос', 'Настройки → ваша учётная запись → Скачать мои данные.'], ['Удаление', 'там же Удалить учётную запись. С сервера она исчезает сразу.'],
			['Исправление', 'избранное и настройки меняются в приложении. Чтобы сменить почту, создайте учётную запись с новым адресом и удалите старую. Данные на устройстве останутся.'],
			['Возражение', 'подсчёт посещений отключается в Настройки → Данные и конфиденциальность. Мы также уважаем сигналы браузера Do Not Track и Global Privacy Control.'], ['Ограничение и вопросы', 'напишите нам, мы ответим в течение месяца.']],
		Complain: ['Жалоба', 'словацкий орган по защите данных', 'или орган в вашей стране'], End: 'Мы не принимаем автоматических решений и не составляем профилей. Если вам меньше 16 лет, создайте учётную запись с согласия родителей.',
	},
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const p = (s) => `<p>${esc(s)}</p>`;
const section = (l, t) => `<section id="${l}" lang="${l}">
<h1>${esc(t.Title)}</h1>
<small>${esc(t.Date)}</small>
${p(t.Lead)}
<h2>${esc(t.Who[0])}</h2>
<p>${esc(t.Who[1])}: <b data-name>${esc(t.Who[2])}</b>. ${esc(t.Who[3])}: <span data-contact><a href="${GIT}">${esc(t.Who[4])}</a> (${esc(t.Who[5])})</span>.</p>
<h2>${esc(t.What)}</h2>
<div class="scroll"><table>
<tr>${t.Head.map((x) => `<th>${esc(x)}</th>`).join('')}</tr>
${t.Rows.map(([a, b, c, d]) => `<tr><td><b>${esc(a)}</b>: ${esc(b)}</td><td>${esc(c)}</td><td>${esc(d)}</td></tr>`).join('\n')}
</table></div>
${p(t.Mail)}
<h2>${esc(t.Device[0])}</h2>
${t.Device.slice(1).map(p).join('\n')}
<h2>${esc(t.Else[0])}</h2>
${t.Else.slice(1).map(p).join('\n')}
<h2>${esc(t.Rights)}</h2>
<ul>
${t.List.map(([a, b]) => `<li><b>${esc(a)}:</b> ${esc(b)}</li>`).join('\n')}
<li><b>${esc(t.Complain[0])}:</b> <a href="${DP}">${esc(t.Complain[1])}</a> ${esc(t.Complain[2])}.</li>
</ul>
${p(t.End)}
</section>`;

for (const [l, t] of Object.entries(T)) if (t.Rows.length !== T.sk.Rows.length || t.Rows.some((r) => r.length !== 4) || t.List.length !== T.sk.List.length) throw new Error(`The ${l} text is incomplete`);

const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Spoje: Privacy policy</title>
<link rel="icon" href="/icons/icon.svg?v=4" type="image/svg+xml">
<link rel="stylesheet" href="/app.css">
<link rel="stylesheet" href="/vendor/geist/geist.css">
<link rel="stylesheet" href="/modern.css">
<style>
html,body{height:auto;overflow:visible}
body{background:var(--bg);color:var(--ink);font:16px/1.6 Geist,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
main{max-width:760px;margin:0 auto;padding:0 20px 64px}
header{position:sticky;top:0;display:flex;align-items:center;gap:10px;padding:14px 0;background:var(--bg);border-bottom:1px solid var(--line)}
header a{display:flex;align-items:center;gap:10px;margin-right:auto;color:var(--ink);font-weight:600;text-decoration:none}
header svg{width:30px;height:19px;fill:var(--acc)}
select{height:36px;padding:0 10px;border:1px solid var(--line2);border-radius:6px;background:var(--bg);color:var(--ink);font:inherit;font-size:14px}
section{display:none}
html:not([data-l]) section{display:block}
${Object.keys(T).map((l) => `html[data-l=${l}] #${l}`).join(',')}{display:block}
h1{font-size:28px;line-height:1.25;margin:28px 0 4px;font-weight:650}h2{font-size:18px;margin:32px 0 6px;font-weight:650}
table{border-collapse:collapse;width:100%;font-size:15px;line-height:1.5}
td,th{text-align:left;vertical-align:top;padding:10px 14px 10px 0;border-bottom:1px solid var(--line)}
th{font-size:13px;color:var(--ink2)}
.scroll{overflow-x:auto}small{color:var(--ink2);font-size:14px}ul{padding-left:20px}li{margin:6px 0}
@media (max-width:640px){tr,td{display:block}th{display:none}td{border:0;padding:4px 0}tr{padding:10px 0;border-bottom:1px solid var(--line)}td+td{color:var(--ink2);font-size:14px}}
</style>
<script>
(() => {
	const all = ${JSON.stringify(Object.fromEntries(Object.entries(T).map(([l, t]) => [l, t.Title])))};
	const q = new URLSearchParams(location.search);
	let s = {};
	try { s = JSON.parse(localStorage.getItem('sp.settings') || '{}'); } catch {}
	const root = document.documentElement;
	const wanted = [q.get('lang'), location.hash.slice(1), s.Lang, ...(navigator.languages || [])].map((x) => String(x || '').slice(0, 2).toLowerCase());
	const show = (l) => { root.dataset.l = l; root.lang = l; document.title = 'Spoje: ' + all[l]; };
	show(wanted.find((x) => all[x]) || 'en');
	const [theme, accent] = (q.get('look') || (s.Theme || 'system') + ' ' + (s.Accent || 'blue')).split(' ');
	if (/^[a-z]+$/.test(theme) && theme !== 'system') root.dataset.theme = theme;
	if (/^[a-z]+$/.test(accent || '') && accent !== 'blue') root.dataset.accent = accent;
	addEventListener('DOMContentLoaded', () => {
		const pick = document.querySelector('select');
		pick.value = root.dataset.l;
		pick.hidden = false;
		pick.onchange = () => { q.set('lang', pick.value); history.replaceState(null, '', '?' + q); show(pick.value); scrollTo(0, 0); };
	});
})();
</script>
</head>
<body>
<main>
<header><a href="/"><svg viewBox="0 0 820 505" aria-hidden="true"><path d="M185 236 300 52Q322 5 375 5H503Q527 5 512 31L390 206Q374 236 335 236Z"/><path d="M8 500 152 286Q164 266 186 266H340Q360 266 348 286L218 474Q200 500 162 500Z"/><path d="M308 500 474 251 474 235 594 46Q618 5 668 5H808Q832 5 816 30L668 226 640 242 652 270 516 474Q498 500 462 500Z"/></svg>Spoje</a><select hidden aria-label="Language">${Object.entries(T).map(([l, t]) => `<option value="${l}">${t.Name}</option>`).join('')}</select></header>
${Object.entries(T).map(([l, t]) => section(l, t)).join('\n')}
</main>
<script type="module">
const { Values = {} } = await fetch('/hub/config').then((r) => r.json()).catch(() => ({}));
if (Values.LegalName) for (const el of document.querySelectorAll('[data-name]')) el.textContent = Values.LegalName;
if (Values.LegalContact) for (const el of document.querySelectorAll('[data-contact]')) el.textContent = Values.LegalContact;
</script>
</body>
</html>
`;
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'privacy', 'index.html'), page);
console.log(`Privacy policy written in ${Object.keys(T).length} languages`);
