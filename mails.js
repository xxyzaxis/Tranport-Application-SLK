const SITE = 'https://slovaktransit.xyz';

const FROM = {
	account: { email: 'account@slovaktransit.xyz', name: 'Spoje' },
	security: { email: 'security@slovaktransit.xyz', name: 'Spoje Security' },
	leadership: { email: 'leadership@slovaktransit.xyz', name: 'Spoje Leadership' },
};
const SENDER = { verify: 'account', invite: 'account', reset: 'security', login: 'security', changed: 'security', admin: 'leadership' };

const TEXT = {
	en: {
		verify: ['Confirm your email', 'Welcome to Spoje. Confirm this address and your favorites and settings will follow you to every device.', 'Confirm email', 'The link works for 7 days. If you did not create an account, ignore this message.'],
		invite: ['Your account is ready', 'Choose a password to start using your Spoje account.', 'Choose password', 'The link works once, for 7 days.'],
		reset: ['Set a new password', 'You asked for a new password for your Spoje account.', 'Set new password', 'The link works once, for 30 minutes. If you did not ask for this, nothing changes.'],
		login: ['New sign-in to your account', 'Someone just signed in to your Spoje account.', 'Check your account', 'If this was you, there is nothing to do. If not, change your password now.'],
		changed: ['Your account security changed', 'The password or two-factor sign-in of your Spoje account was changed.', 'Check your account', 'If this was not you, reset your password with your recovery code.'],
		admin: ['You are now an administrator', 'Your Spoje account can open the admin panel, where you can change the app for everyone.', 'Open the admin panel', 'You need two-factor sign-in turned on.'],
		Device: 'Device', Link: 'Button not working? Open this link:', Why: 'You receive this message because this address belongs to a Spoje account.', Privacy: 'Privacy', Tag: 'Public transport in Slovakia',
	},
	sk: {
		verify: ['Potvrďte svoj e-mail', 'Vitajte v Spojoch. Potvrďte túto adresu a obľúbené aj nastavenia budete mať v každom zariadení.', 'Potvrdiť e-mail', 'Odkaz platí 7 dní. Ak ste si účet nevytvorili, správu ignorujte.'],
		invite: ['Váš účet je pripravený', 'Zvoľte si heslo a začnite používať svoj účet Spoje.', 'Zvoliť heslo', 'Odkaz sa dá použiť raz a platí 7 dní.'],
		reset: ['Nastavte si nové heslo', 'Požiadali ste o nové heslo do účtu Spoje.', 'Nastaviť nové heslo', 'Odkaz sa dá použiť raz a platí 30 minút. Ak ste o to nežiadali, nič sa nezmení.'],
		login: ['Nové prihlásenie do účtu', 'Do vášho účtu Spoje sa práve niekto prihlásil.', 'Skontrolovať účet', 'Ak ste to boli vy, nemusíte nič robiť. Ak nie, hneď si zmeňte heslo.'],
		changed: ['Zabezpečenie účtu sa zmenilo', 'Na vašom účte Spoje sa zmenilo heslo alebo dvojfaktorové overenie.', 'Skontrolovať účet', 'Ak ste to neboli vy, obnovte si heslo pomocou obnovovacieho kódu.'],
		admin: ['Ste správca', 'Váš účet Spoje môže otvoriť správu, kde sa dá aplikácia meniť pre všetkých.', 'Otvoriť správu', 'Potrebujete zapnuté dvojfaktorové overenie.'],
		Device: 'Zariadenie', Link: 'Tlačidlo nefunguje? Otvorte tento odkaz:', Why: 'Správu ste dostali, pretože táto adresa patrí k účtu Spoje.', Privacy: 'Súkromie', Tag: 'Verejná doprava na Slovensku',
	},
	cs: {
		verify: ['Potvrďte svůj e-mail', 'Vítejte ve Spojích. Potvrďte tuto adresu a oblíbené i nastavení budete mít v každém zařízení.', 'Potvrdit e-mail', 'Odkaz platí 7 dní. Pokud jste si účet nevytvořili, zprávu ignorujte.'],
		invite: ['Váš účet je připraven', 'Zvolte si heslo a začněte používat svůj účet Spoje.', 'Zvolit heslo', 'Odkaz lze použít jednou a platí 7 dní.'],
		reset: ['Nastavte si nové heslo', 'Požádali jste o nové heslo k účtu Spoje.', 'Nastavit nové heslo', 'Odkaz lze použít jednou a platí 30 minut. Pokud jste o to nežádali, nic se nezmění.'],
		login: ['Nové přihlášení k účtu', 'K vašemu účtu Spoje se právě někdo přihlásil.', 'Zkontrolovat účet', 'Pokud jste to byli vy, nemusíte nic dělat. Pokud ne, hned si změňte heslo.'],
		changed: ['Zabezpečení účtu se změnilo', 'Na vašem účtu Spoje se změnilo heslo nebo dvoufázové ověření.', 'Zkontrolovat účet', 'Pokud jste to nebyli vy, obnovte si heslo pomocí obnovovacího kódu.'],
		admin: ['Jste správce', 'Váš účet Spoje může otevřít správu, kde lze aplikaci měnit pro všechny.', 'Otevřít správu', 'Potřebujete zapnuté dvoufázové ověření.'],
		Device: 'Zařízení', Link: 'Tlačítko nefunguje? Otevřete tento odkaz:', Why: 'Zprávu jste dostali, protože tato adresa patří k účtu Spoje.', Privacy: 'Soukromí', Tag: 'Veřejná doprava na Slovensku',
	},
	de: {
		verify: ['Bestätigen Sie Ihre E-Mail', 'Willkommen bei Spoje. Bestätigen Sie diese Adresse, damit Favoriten und Einstellungen auf jedem Gerät verfügbar sind.', 'E-Mail bestätigen', 'Der Link gilt 7 Tage. Wenn Sie kein Konto erstellt haben, ignorieren Sie diese Nachricht.'],
		invite: ['Ihr Konto ist bereit', 'Wählen Sie ein Passwort, um Ihr Spoje-Konto zu nutzen.', 'Passwort wählen', 'Der Link funktioniert einmal und gilt 7 Tage.'],
		reset: ['Neues Passwort festlegen', 'Sie haben ein neues Passwort für Ihr Spoje-Konto angefordert.', 'Neues Passwort festlegen', 'Der Link funktioniert einmal und gilt 30 Minuten. Falls Sie das nicht waren, ändert sich nichts.'],
		login: ['Neue Anmeldung bei Ihrem Konto', 'Jemand hat sich gerade bei Ihrem Spoje-Konto angemeldet.', 'Konto prüfen', 'Wenn Sie das waren, müssen Sie nichts tun. Falls nicht, ändern Sie sofort Ihr Passwort.'],
		changed: ['Kontosicherheit geändert', 'Das Passwort oder die Zwei-Faktor-Anmeldung Ihres Spoje-Kontos wurde geändert.', 'Konto prüfen', 'Falls Sie das nicht waren, setzen Sie Ihr Passwort mit dem Wiederherstellungscode zurück.'],
		admin: ['Sie sind jetzt Administrator', 'Ihr Spoje-Konto kann die Verwaltung öffnen und die App für alle ändern.', 'Verwaltung öffnen', 'Die Zwei-Faktor-Anmeldung muss eingeschaltet sein.'],
		Device: 'Gerät', Link: 'Schaltfläche funktioniert nicht? Öffnen Sie diesen Link:', Why: 'Sie erhalten diese Nachricht, weil diese Adresse zu einem Spoje-Konto gehört.', Privacy: 'Datenschutz', Tag: 'Öffentlicher Verkehr in der Slowakei',
	},
	hu: {
		verify: ['Erősítse meg e-mail-címét', 'Üdvözli a Spoje. Erősítse meg ezt a címet, és kedvencei meg beállításai minden eszközén elérhetők lesznek.', 'E-mail megerősítése', 'A hivatkozás 7 napig érvényes. Ha nem hozott létre fiókot, hagyja figyelmen kívül az üzenetet.'],
		invite: ['Fiókja készen áll', 'Válasszon jelszót, és kezdje el használni Spoje-fiókját.', 'Jelszó választása', 'A hivatkozás egyszer használható, 7 napig érvényes.'],
		reset: ['Állítson be új jelszót', 'Új jelszót kért Spoje-fiókjához.', 'Új jelszó beállítása', 'A hivatkozás egyszer használható, 30 percig érvényes. Ha nem Ön kérte, semmi sem változik.'],
		login: ['Új bejelentkezés', 'Valaki most jelentkezett be Spoje-fiókjába.', 'Fiók ellenőrzése', 'Ha Ön volt, nincs teendője. Ha nem, azonnal változtassa meg jelszavát.'],
		changed: ['Megváltozott a fiók biztonsága', 'Spoje-fiókja jelszava vagy kétlépcsős bejelentkezése megváltozott.', 'Fiók ellenőrzése', 'Ha nem Ön volt, állítsa vissza jelszavát a helyreállító kóddal.'],
		admin: ['Ön mostantól rendszergazda', 'Spoje-fiókja megnyithatja a kezelőfelületet, ahol mindenki számára módosítható az alkalmazás.', 'Kezelőfelület megnyitása', 'Bekapcsolt kétlépcsős bejelentkezés szükséges.'],
		Device: 'Eszköz', Link: 'Nem működik a gomb? Nyissa meg ezt a hivatkozást:', Why: 'Azért kapta ezt az üzenetet, mert ez a cím egy Spoje-fiókhoz tartozik.', Privacy: 'Adatvédelem', Tag: 'Tömegközlekedés Szlovákiában',
	},
	pl: {
		verify: ['Potwierdź swój e-mail', 'Witamy w Spoje. Potwierdź ten adres, a ulubione i ustawienia będą dostępne na każdym urządzeniu.', 'Potwierdź e-mail', 'Link działa 7 dni. Jeśli to nie Ty zakładasz konto, zignoruj tę wiadomość.'],
		invite: ['Twoje konto jest gotowe', 'Wybierz hasło, aby zacząć korzystać z konta Spoje.', 'Wybierz hasło', 'Link działa raz, przez 7 dni.'],
		reset: ['Ustaw nowe hasło', 'Otrzymaliśmy prośbę o nowe hasło do Twojego konta Spoje.', 'Ustaw nowe hasło', 'Link działa raz, przez 30 minut. Jeśli to nie Ty, nic się nie zmieni.'],
		login: ['Nowe logowanie na konto', 'Ktoś właśnie zalogował się na Twoje konto Spoje.', 'Sprawdź konto', 'Jeśli to Ty, nie musisz nic robić. Jeśli nie, od razu zmień hasło.'],
		changed: ['Zmieniono zabezpieczenia konta', 'Zmieniono hasło lub logowanie dwuskładnikowe Twojego konta Spoje.', 'Sprawdź konto', 'Jeśli to nie Ty, ustaw nowe hasło za pomocą kodu odzyskiwania.'],
		admin: ['Masz uprawnienia administratora', 'Twoje konto Spoje może otworzyć panel, w którym można zmieniać aplikację dla wszystkich.', 'Otwórz panel', 'Wymagane jest włączone logowanie dwuskładnikowe.'],
		Device: 'Urządzenie', Link: 'Przycisk nie działa? Otwórz ten link:', Why: 'Otrzymujesz tę wiadomość, ponieważ ten adres należy do konta Spoje.', Privacy: 'Prywatność', Tag: 'Transport publiczny na Słowacji',
	},
	uk: {
		verify: ['Підтвердьте свою пошту', 'Вітаємо у Spoje. Підтвердьте цю адресу, і обране та налаштування будуть на кожному вашому пристрої.', 'Підтвердити пошту', 'Посилання діє 7 днів. Якщо ви не створювали обліковий запис, проігноруйте лист.'],
		invite: ['Ваш обліковий запис готовий', 'Виберіть пароль, щоб почати користуватися обліковим записом Spoje.', 'Вибрати пароль', 'Посилання працює один раз протягом 7 днів.'],
		reset: ['Встановіть новий пароль', 'Ви просили новий пароль для облікового запису Spoje.', 'Встановити новий пароль', 'Посилання працює один раз протягом 30 хвилин. Якщо це були не ви, нічого не зміниться.'],
		login: ['Новий вхід до облікового запису', 'Хтось щойно увійшов до вашого облікового запису Spoje.', 'Перевірити обліковий запис', 'Якщо це були ви, нічого робити не потрібно. Якщо ні, негайно змініть пароль.'],
		changed: ['Змінено захист облікового запису', 'Змінено пароль або двофакторний вхід вашого облікового запису Spoje.', 'Перевірити обліковий запис', 'Якщо це були не ви, відновіть пароль за допомогою коду відновлення.'],
		admin: ['Ви тепер адміністратор', 'Ваш обліковий запис Spoje може відкривати панель керування, де можна змінювати застосунок для всіх.', 'Відкрити панель', 'Потрібен увімкнений двофакторний вхід.'],
		Device: 'Пристрій', Link: 'Кнопка не працює? Відкрийте це посилання:', Why: 'Ви отримали цей лист, бо ця адреса належить обліковому запису Spoje.', Privacy: 'Приватність', Tag: 'Громадський транспорт Словаччини',
	},
	ru: {
		verify: ['Подтвердите почту', 'Добро пожаловать в Spoje. Подтвердите этот адрес, и избранное с настройками будут на каждом вашем устройстве.', 'Подтвердить почту', 'Ссылка действует 7 дней. Если вы не создавали учётную запись, проигнорируйте письмо.'],
		invite: ['Ваша учётная запись готова', 'Выберите пароль, чтобы начать пользоваться учётной записью Spoje.', 'Выбрать пароль', 'Ссылка работает один раз в течение 7 дней.'],
		reset: ['Задайте новый пароль', 'Вы запросили новый пароль для учётной записи Spoje.', 'Задать новый пароль', 'Ссылка работает один раз в течение 30 минут. Если это были не вы, ничего не изменится.'],
		login: ['Новый вход в учётную запись', 'Кто-то только что вошёл в вашу учётную запись Spoje.', 'Проверить учётную запись', 'Если это были вы, ничего делать не нужно. Если нет, сразу смените пароль.'],
		changed: ['Защита учётной записи изменена', 'Изменён пароль или двухфакторный вход вашей учётной записи Spoje.', 'Проверить учётную запись', 'Если это были не вы, восстановите пароль с помощью кода восстановления.'],
		admin: ['Теперь вы администратор', 'Ваша учётная запись Spoje может открывать панель управления, где приложение меняется для всех.', 'Открыть панель', 'Нужен включённый двухфакторный вход.'],
		Device: 'Устройство', Link: 'Кнопка не работает? Откройте эту ссылку:', Why: 'Вы получили это письмо, потому что адрес принадлежит учётной записи Spoje.', Privacy: 'Конфиденциальность', Tag: 'Общественный транспорт Словакии',
	},
};

// [dark, page, card, text, secondary text, lines, box, the theme's own accent]
const THEMES = {
	"white": [0, "#ffffff", "#ffffff", "#000000", "#4d4d4d", "#d5d5d5", "#f3f3f3", ""],
	"mint": [0, "#e5f3eb", "#fbfefc", "#13261c", "#486353", "#d0e4d8", "#e5f3eb", "#0f7a53"],
	"rose": [0, "#fce8eb", "#fffcfc", "#2e161b", "#77515a", "#f1d5da", "#fce8eb", "#c2334d"],
	"ice": [0, "#e3eef8", "#fbfdff", "#0f2231", "#46637a", "#cfe0ee", "#e3eef8", "#0b62a8"],
	"midnight": [1, "#0a1024", "#0a1024", "#eaf0ff", "#a6b3d6", "#222c50", "#141c38", "#7aa2ff"],
	"forest": [1, "#0c1510", "#0c1510", "#e9f4ec", "#a5bcac", "#213328", "#16231b", "#5fd08a"],
	"plum": [1, "#150e1c", "#150e1c", "#f3ecf9", "#bcabcb", "#30233c", "#22182d", "#c79bff"],
	"coffee": [1, "#17110d", "#17110d", "#f7eee6", "#c5b2a1", "#33281f", "#241b15", "#e8a868"],
	"contrast": [1, "#000000", "#000000", "#ffffff", "#ffffff", "#8c8c8c", "#000000", "#ffd60a"],
	"light": [0, "#f5f6f8", "#ffffff", "#171b24", "#687080", "#e5e7eb", "#f5f6f8", ""],
	"sepia": [0, "#f2eadb", "#fffaf1", "#33281c", "#665643", "#e3d8c4", "#f2eadb", "#9c4b23"],
	"dim": [1, "#1a1a1a", "#242424", "#f2f2f2", "#b3b3b3", "#3a3a3a", "#2f2f2f", "#5aa5ff"],
	"dark": [1, "#000000", "#000000", "#f5f5f5", "#a8a8a8", "#2b2b2b", "#161616", "#4a9bff"]
};
const LIGHT = {"blue":"#1769e8","green":"#167a45","orange":"#c45e00","red":"#c8243a","pink":"#c92b66","purple":"#7140d9","teal":"#0b7f84","indigo":"#4f46e5","sky":"#0277b8","lime":"#4d7c0f","amber":"#a16207","brown":"#7c4a2d","graphite":"#3f3f46"};
const DARK = {"blue":"#4a9bff","green":"#3ccf7a","orange":"#ff9f0a","red":"#ff5b6e","pink":"#ff6fa3","purple":"#b28bff","teal":"#40c8e0","indigo":"#9593ff","sky":"#38bdf8","lime":"#a3e635","amber":"#facc15","brown":"#cf9b78","graphite":"#d4d4d8"};

const safe = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function compose(kind, to, lang, link, device = '', look = '') {
	const t = TEXT[lang] ?? TEXT.en;
	const [title, body, button, foot] = t[kind];
	const [theme, color] = look.split(' ');
	const system = !THEMES[theme];
	const accent = LIGHT[color] ? color : 'blue';
	const [dark, page, card, ink, dim, line, box, own] = THEMES[theme] ?? THEMES.light;
	const acc = accent === 'blue' && own ? own : (dark ? DARK : LIGHT)[accent];
	const on = dark ? '#0a0a0a' : '#ffffff';
	const font = "font-family:Geist,-apple-system,'Segoe UI',Roboto,Arial,sans-serif";
	const small = `${font};font-size:12px;line-height:18px;color:${dim}`;
	const scheme = system ? 'light dark' : dark ? 'dark' : 'light';
	const night = system ? `@media (prefers-color-scheme:dark){.page,.card{background:#000!important}.ink{color:#f5f5f5!important}.dim{color:#a8a8a8!important}.line{border-color:#2b2b2b!important}.box{background:#161616!important}.acc{color:${DARK[accent]}!important}.btn{background:${DARK[accent]}!important;color:#0a0a0a!important}}` : '';
	const html = `<!DOCTYPE html>
<html lang="${TEXT[lang] ? lang : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="${scheme}"><meta name="supported-color-schemes" content="${scheme}"><title>${safe(title)}</title>
<style>:root{color-scheme:${scheme}}${night}@media (max-width:560px){.pad{padding-left:22px!important;padding-right:22px!important}}</style></head>
<body class="page" style="margin:0;padding:0;background:${page}">
<div style="display:none;max-height:0;overflow:hidden">${safe(body)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="page" bgcolor="${page}" style="background:${page}"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="card line" bgcolor="${card}" style="max-width:520px;background:${card};border:1px solid ${line};border-radius:8px">
<tr><td class="pad line" style="padding:22px 36px;border-bottom:1px solid ${line}"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td><a href="${SITE}"><img src="${SITE}/icons/mail/${accent}.png" width="40" height="40" alt="Spoje" style="display:block;border:0"></a></td><td style="padding-left:12px;${font}"><span class="ink" style="display:block;font-size:18px;line-height:22px;font-weight:700;color:${ink}">Spoje</span><span class="dim" style="display:block;font-size:12px;line-height:16px;color:${dim}">${safe(t.Tag)}</span></td></tr></table></td></tr>
<tr><td class="pad" style="padding:32px 36px 28px;${font}">
<h1 class="ink" style="margin:0 0 12px;font-size:24px;line-height:30px;font-weight:700;color:${ink}">${safe(title)}</h1>
<p class="ink" style="margin:0 0 24px;font-size:16px;line-height:24px;color:${ink}">${safe(body)}</p>
${device ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="box" style="margin:0 0 24px;background:${box};border-radius:6px"><tr><td style="padding:12px 16px;${font}"><span class="dim" style="display:block;font-size:12px;line-height:16px;color:${dim}">${safe(t.Device)}</span><span class="ink" style="display:block;font-size:15px;line-height:21px;font-weight:600;color:${ink}">${safe(device)}</span></td></tr></table>` : ''}
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td class="btn" bgcolor="${acc}" style="border-radius:6px;background:${acc}"><a class="btn" href="${safe(link)}" style="display:inline-block;padding:13px 24px;${font};font-size:16px;line-height:20px;font-weight:600;color:${on};text-decoration:none;border-radius:6px">${safe(button)}</a></td></tr></table>
<p class="dim" style="margin:24px 0 0;font-size:14px;line-height:21px;color:${dim}">${safe(foot)}</p>
</td></tr>
<tr><td class="pad line" style="padding:18px 36px 22px;border-top:1px solid ${line}"><p class="dim" style="margin:0 0 10px;${small}">${safe(t.Link)}<br><a class="acc" href="${safe(link)}" style="color:${acc};word-break:break-all">${safe(link)}</a></p><p class="dim" style="margin:0;${small}">${safe(t.Why)} <a class="acc" href="${SITE}/privacy/?lang=${TEXT[lang] ? lang : 'en'}${system ? '' : `&amp;look=${theme}+${accent}`}" style="color:${acc}">${safe(t.Privacy)}</a></p></td></tr>
</table></td></tr></table></body></html>`;
	const text = ['Spoje', '', title, '', body, device ? `${t.Device}: ${device}` : null, '', `${button}: ${link}`, '', foot, '', '--', t.Why].filter((x) => x !== null).join('\n');
	return { to, from: FROM[SENDER[kind]], subject: title, text, html };
}
