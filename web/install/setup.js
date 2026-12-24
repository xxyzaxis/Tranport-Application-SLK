const T = {
	sk: { Sub: 'Verejná doprava na Slovensku', Pick: 'Vyberte si ikonu', Install: 'Inštalovať', Download: 'Stiahnuť pre Android', DownloadPc: 'Stiahnuť pre Windows', Downloading: 'Sťahuje sa', Installing: 'Inštaluje sa…', Done: 'Hotovo', Open: 'Otvoriť Spoje', Saved: 'Otvorte stiahnutý súbor a potvrďte inštaláciu. Ak sa Android opýta, povoľte inštaláciu z tohto zdroja.', Failed: 'Inštalácia zlyhala', Retry: 'Skúsiť znova', Ios: 'Na iPhone sa aplikácia zatiaľ nedá nainštalovať mimo App Store. Otvorte Spoje v Safari a zvoľte Zdieľať → Pridať na plochu.', OpenWeb: 'Otvoriť webovú verziu', NotPublished: 'Inštalačný súbor ešte nie je zverejnený.', Names: { light: 'Svetlá', dark: 'Tmavá', blue: 'Modrá', indigo: 'Fialová' } },
	en: { Sub: 'Public transport in Slovakia', Pick: 'Choose your icon', Install: 'Install', Download: 'Download for Android', DownloadPc: 'Download for Windows', Downloading: 'Downloading', Installing: 'Installing…', Done: 'Done', Open: 'Open Spoje', Saved: 'Open the downloaded file and confirm the installation. If Android asks, allow installs from this source.', Failed: 'Installation failed', Retry: 'Try again', Ios: 'On iPhone the app cannot be installed outside the App Store yet. Open Spoje in Safari and choose Share → Add to Home Screen.', OpenWeb: 'Open the web version', NotPublished: 'The installer has not been published yet.', Names: { light: 'Light', dark: 'Dark', blue: 'Blue', indigo: 'Indigo' } },
	cs: { Sub: 'Veřejná doprava na Slovensku', Pick: 'Vyberte si ikonu', Install: 'Instalovat', Download: 'Stáhnout pro Android', DownloadPc: 'Stáhnout pro Windows', Downloading: 'Stahuje se', Installing: 'Instaluje se…', Done: 'Hotovo', Open: 'Otevřít Spoje', Saved: 'Otevřete stažený soubor a potvrďte instalaci. Pokud se Android zeptá, povolte instalaci z tohoto zdroje.', Failed: 'Instalace selhala', Retry: 'Zkusit znovu', Ios: 'Na iPhonu zatím aplikaci nelze nainstalovat mimo App Store. Otevřete Spoje v Safari a zvolte Sdílet → Přidat na plochu.', OpenWeb: 'Otevřít webovou verzi', NotPublished: 'Instalační soubor zatím není zveřejněn.', Names: { light: 'Světlá', dark: 'Tmavá', blue: 'Modrá', indigo: 'Fialová' } },
	de: { Sub: 'Öffentlicher Verkehr in der Slowakei', Pick: 'Symbol wählen', Install: 'Installieren', Download: 'Für Android laden', DownloadPc: 'Für Windows laden', Downloading: 'Wird geladen', Installing: 'Wird installiert…', Done: 'Fertig', Open: 'Spoje öffnen', Saved: 'Öffnen Sie die geladene Datei und bestätigen Sie die Installation. Erlauben Sie, falls gefragt, Installationen aus dieser Quelle.', Failed: 'Installation fehlgeschlagen', Retry: 'Erneut versuchen', Ios: 'Auf dem iPhone kann die App noch nicht außerhalb des App Store installiert werden. Öffnen Sie Spoje in Safari und wählen Sie Teilen → Zum Home-Bildschirm.', OpenWeb: 'Webversion öffnen', NotPublished: 'Das Installationsprogramm ist noch nicht veröffentlicht.', Names: { light: 'Hell', dark: 'Dunkel', blue: 'Blau', indigo: 'Indigo' } },
	hu: { Sub: 'Tömegközlekedés Szlovákiában', Pick: 'Válasszon ikont', Install: 'Telepítés', Download: 'Letöltés Androidra', DownloadPc: 'Letöltés Windowsra', Downloading: 'Letöltés', Installing: 'Telepítés…', Done: 'Kész', Open: 'Spoje megnyitása', Saved: 'Nyissa meg a letöltött fájlt, és erősítse meg a telepítést. Ha az Android kérdezi, engedélyezze a telepítést ebből a forrásból.', Failed: 'A telepítés sikertelen', Retry: 'Újra', Ios: 'iPhone-ra az alkalmazás egyelőre nem telepíthető az App Store-on kívül. Nyissa meg a Spoje-t Safariban, és válassza a Megosztás → Főképernyőhöz adás lehetőséget.', OpenWeb: 'Webes verzió megnyitása', NotPublished: 'A telepítő még nincs közzétéve.', Names: { light: 'Világos', dark: 'Sötét', blue: 'Kék', indigo: 'Indigó' } },
	pl: { Sub: 'Transport publiczny na Słowacji', Pick: 'Wybierz ikonę', Install: 'Zainstaluj', Download: 'Pobierz na Androida', DownloadPc: 'Pobierz na Windows', Downloading: 'Pobieranie', Installing: 'Instalowanie…', Done: 'Gotowe', Open: 'Otwórz Spoje', Saved: 'Otwórz pobrany plik i potwierdź instalację. Jeśli Android zapyta, zezwól na instalację z tego źródła.', Failed: 'Instalacja nie powiodła się', Retry: 'Spróbuj ponownie', Ios: 'Na iPhonie aplikacji nie można jeszcze zainstalować poza App Store. Otwórz Spoje w Safari i wybierz Udostępnij → Do ekranu początkowego.', OpenWeb: 'Otwórz wersję webową', NotPublished: 'Instalator nie został jeszcze opublikowany.', Names: { light: 'Jasna', dark: 'Ciemna', blue: 'Niebieska', indigo: 'Fioletowa' } },
	uk: { Sub: 'Громадський транспорт у Словаччині', Pick: 'Оберіть іконку', Install: 'Встановити', Download: 'Завантажити для Android', DownloadPc: 'Завантажити для Windows', Downloading: 'Завантаження', Installing: 'Встановлення…', Done: 'Готово', Open: 'Відкрити Spoje', Saved: 'Відкрийте завантажений файл і підтвердьте встановлення. Якщо Android запитає, дозвольте встановлення з цього джерела.', Failed: 'Не вдалося встановити', Retry: 'Спробувати ще', Ios: 'На iPhone застосунок поки не можна встановити поза App Store. Відкрийте Spoje у Safari і виберіть Поділитися → На початковий екран.', OpenWeb: 'Відкрити вебверсію', NotPublished: 'Інсталятор ще не опубліковано.', Names: { light: 'Світла', dark: 'Темна', blue: 'Синя', indigo: 'Фіолетова' } },
	ru: { Sub: 'Общественный транспорт в Словакии', Pick: 'Выберите значок', Install: 'Установить', Download: 'Скачать для Android', DownloadPc: 'Скачать для Windows', Downloading: 'Загрузка', Installing: 'Установка…', Done: 'Готово', Open: 'Открыть Spoje', Saved: 'Откройте скачанный файл и подтвердите установку. Если Android спросит, разрешите установку из этого источника.', Failed: 'Не удалось установить', Retry: 'Попробовать снова', Ios: 'На iPhone приложение пока нельзя установить вне App Store. Откройте Spoje в Safari и выберите Поделиться → На экран «Домой».', OpenWeb: 'Открыть веб-версию', NotPublished: 'Установщик ещё не опубликован.', Names: { light: 'Светлый', dark: 'Тёмный', blue: 'Синий', indigo: 'Фиолетовый' } },
};

const lang = (navigator.languages ?? [navigator.language]).map((l) => String(l).slice(0, 2).toLowerCase()).find((l) => T[l]) ?? 'en';
const L = T[lang];
document.documentElement.lang = lang;

const tauri = window.__TAURI__?.core;
const ua = navigator.userAgent;
const platform = tauri ? 'setup' : /Android/i.test(ua) ? 'android' : /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'ios' : /Windows/i.test(ua) ? 'desktop' : 'other';
const ICONS = ['light', 'dark', 'blue', 'indigo'];
const dark = matchMedia('(prefers-color-scheme: dark)');
let chosen = null;

const $ = (id) => document.getElementById(id);
const card = $('card');
const go = $('go');

function current() {
	return chosen ?? (dark.matches ? 'dark' : 'light');
}

function drawIcon() {
	$('icon').src = `icons/${current()}.svg?v=4`;
	$('icon').alt = `Spoje · ${L.Names[current()]}`;
	for (const b of $('choose').children) b.setAttribute('aria-pressed', b.dataset.icon === current() ? 'true' : 'false');
}

function mb(n) {
	return (n / 1048576).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function progress(done, total) {
	const bar = $('bar');
	if (total) {
		const p = Math.min(100, Math.floor((done / total) * 100));
		bar.classList.remove('indet');
		$('fill').style.width = `${p}%`;
		bar.setAttribute('aria-valuenow', String(p));
		$('pct').textContent = `${p} %`;
		$('status').textContent = `${L.Downloading} · ${mb(done)} / ${mb(total)} MB`;
	} else {
		bar.classList.add('indet');
		$('pct').textContent = '';
		$('status').textContent = `${L.Downloading} · ${mb(done)} MB`;
	}
}

function stage(text) {
	$('bar').classList.add('indet');
	$('pct').textContent = '';
	$('status').textContent = text;
}

function fail(msg) {
	card.classList.remove('busy');
	card.classList.add('failed');
	$('err').textContent = msg ? `${L.Failed}: ${msg}` : L.Failed;
	go.textContent = L.Retry;
}

function finish(label, onClick) {
	card.classList.remove('busy');
	card.classList.add('done');
	$('fill').style.width = '100%';
	go.textContent = label;
	go.onclick = onClick;
}

async function runSetup() {
	const ch = new tauri.Channel();
	ch.onmessage = (m) => {
		if (m.Stage === 'Download') progress(m.Done, m.Total);
		else if (m.Stage === 'Install') stage(L.Installing);
		else if (m.Stage === 'Finished') stage(L.Done);
	};
	try {
		await tauri.invoke('install', { icon: current(), on: ch });
		stage(L.Done);
		setTimeout(() => tauri.invoke('launch'), 600);
	} catch (e) {
		fail(String(e));
	}
}

async function runDownload(file) {
	try {
		const res = await fetch(`/download/${file}`);
		if (res.status === 404) return fail(L.NotPublished);
		if (!res.ok || !res.body) return fail(`HTTP ${res.status}`);
		const total = Number(res.headers.get('content-length')) || 0;
		const reader = res.body.getReader();
		const parts = [];
		let done = 0;
		progress(0, total);
		for (;;) {
			const { value, done: end } = await reader.read();
			if (end) break;
			parts.push(value);
			done += value.length;
			progress(done, total);
		}
		const url = URL.createObjectURL(new Blob(parts, { type: res.headers.get('content-type') ?? 'application/octet-stream' }));
		const a = document.createElement('a');
		a.href = url;
		a.download = file;
		document.body.append(a);
		a.click();
		a.remove();
		stage(L.Done);
		finish(L.Done, () => (location.href = '/'));
		$('hint').textContent = platform === 'android' ? L.Saved : '';
		$('hint').style.display = 'block';
	} catch (e) {
		fail(String(e.message ?? e));
	}
}

function start() {
	card.classList.remove('failed', 'done');
	card.classList.add('busy');
	progress(0, 0);
	if (platform === 'setup') runSetup();
	else if (platform === 'android') runDownload('Spoje-Android.apk');
	else runDownload('Spoje-Windows.exe');
}

$('sub').textContent = L.Sub;
$('hint').textContent = L.Pick;
for (const name of ICONS) {
	const b = document.createElement('button');
	b.type = 'button';
	b.dataset.icon = name;
	b.title = L.Names[name];
	b.setAttribute('role', 'radio');
	b.setAttribute('aria-label', L.Names[name]);
	const img = document.createElement('img');
	img.src = `icons/${name}.svg?v=4`;
	img.alt = '';
	b.append(img);
	b.onclick = () => {
		chosen = name;
		drawIcon();
		$('icon').classList.add('pop');
		setTimeout(() => $('icon').classList.remove('pop'), 180);
	};
	$('choose').append(b);
}
dark.addEventListener('change', drawIcon);
drawIcon();

if (platform === 'ios' || platform === 'other') {
	$('choose').style.display = 'none';
	if (platform === 'ios') $('hint').textContent = L.Ios;
	else $('hint').style.display = 'none';
	go.textContent = L.OpenWeb;
	go.onclick = () => (location.href = '/');
} else {
	$('choose').style.display = 'none';
	$('hint').style.display = 'none';
	go.textContent = platform === 'setup' ? L.Install : platform === 'android' ? L.Download : L.DownloadPc;
	go.onclick = start;
	if (platform === 'setup') start();
}
