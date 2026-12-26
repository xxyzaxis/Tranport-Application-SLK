# Changelog

## v4.21.1

- When you turn on your location, the map zooms to where you are.

## v4.21.0

- Voice understands far more: it now listens for the real stops of your town anywhere in the sentence, also when speech recognition splits or misspells them ("z brod no", "Schilina", "Coal Iba"). It works in all eight languages.
- Voice tells the start from the destination in natural sentences ("I work at X, now I'm at Y"), follows corrections, and asks when it is not sure: either-or, or a name that belongs to two villages such as Horný and Dolný Kalník.
- Say only where you are, and the app asks where you want to go.
- Voice knows every stop in Bratislava. Before, more than half of them were missing there.
- More ways to say a time: "sedem štyridsať", "fünf vor halb zehn", "za piętnaście ósma".

## v4.20.2

- Voice follows you when you change your mind while talking: after "I want to go to Vranie, or no, to Brodno" the trip goes to Brodno. Repeated words and "wait" no longer matter. Works in all eight languages, for places and times.

## v4.20.1

- Voice knows the stops of your own town, so a small place like Vranie is not written down as Vranov nad Topľou. When a faraway place sounds like one near you, the app asks which one you mean.

## v4.20.0

- Fixed: Bratislava city transport was missing until January 1. The current timetable now stays until the next one starts, and the app says when a timetable has not started yet.
- Fixed: people who used the planner before 4.19 now get the shorter walks and longer changes too. Whoever chose 1500 m or 1 minute on purpose has to choose it again.
- Many regional buses have no times in the published timetables. The app now says so instead of leaving them out silently.
- Timetables stay on the device, so planning, departures and Android widgets keep working without internet.
- Planner: a time already over means the next day, times are always Slovak time, My location is where you are now, delays are updated during the trip, and a bus that skips your stop is not offered.
- Planner: nobody is sent to spend the night at a station when a better trip leaves later.
- Voice: airports, stations and hospitals of the right town, evenings, weekdays, corrections such as "not at X, I'm at Y", and a question whenever it is not sure.
- Slow internet: a sign that it is loading, no long waits for the street map, and the saved app opens when the connection hangs.
- Accounts: a new recovery code is always shown, and nobody else can lock you out with wrong passwords.
- Fixed: a search in regional buses could restart the app, Stops nearby showed one departure instead of three, and many smaller things.

## v4.19.0

- On a phone, "Where to?" is the first thing on the city screen. After a search the form folds into one line, so the trips are on the screen at once. Trips show where to change, and Later trips adds more.
- Say it: tap the microphone and say where you are and where you want to go, in your own language. The app shows what it understood before it searches. Cloudflare turns the recording into text; it is not stored.
- Planner: several different ways to go, not only the quickest lines, and much less walking. The longest walk is 800 m unless you choose otherwise; a longer one is offered only when nothing else goes soon.
- Planner: at least 2 minutes for every change, your own setting for it now works, and the walk between a bus and a train station is known.
- Search understands words such as train station, hospital, Bahnhof or вокзал, typing mistakes, Cyrillic, and other names of towns. The stations of a town come first.
- Smart search handles hurried, misspelled and mixed-language questions, and simple ones work without internet.
- When nothing goes soon, the planner says when the first trip leaves and what to do until then. In cities whose buses publish no timetable, it says so.
- Stops nearby show where each bus goes.
- Fixed: the planner could wait forever when places were changed while it searched, and a found trip is kept without internet.
- Fixed: some trips showed an earlier arrival than the real one or left out a short walk, and the back button on a phone did not leave the planner.

## v4.18.3

- Fixed: the website stayed blank without internet when it had been opened only once before. Everything it needs to start is now saved on the first visit.

## v4.18.2

- Less memory: the map cuts its tiles with 2 background workers instead of up to 6, each of which is a whole script engine of its own.
- Less work while late buses are on screen: their red ring is animated by the browser itself instead of being moved 12 times a second.

## v4.18.1

- Less work when buses update: they glide to their new place at 15 steps a second for 0.8 s, and only those on screen, instead of all at full rate for 1.2 s.
- Less memory: the street data for walking routes is kept smaller and let go three minutes after the planner closes.

## v4.18.0

- Fixed: a favorite train could not be removed when it was opened on another day. Trains are now recognized by their number, and the trains screen updates at once.
- Possible delays: when a traffic event lies anywhere on a bus's whole way, not only before your stop, its time is red with a warning sign, in departure lists and in the Android widgets.
- On the map, the stretch of a route that passes a traffic event is drawn striped red and white, with the event's sign on it.
- The app no longer tries to vibrate before it has been touched.

## v4.17.0

- Abroad: the planner has a list of countries the Slovak trains and buses go to (Czechia, Austria, Germany, Hungary, Poland, Switzerland, Ukraine) with their stations, Wien Hbf, Praha hl.n. or Budapest-Keleti among them. Search shows the country of a station abroad. Only Slovak timetables are used, nothing more is downloaded.
- A trip to or from a city with its own transport you do not use, like Bratislava, asks whether to turn it on, just for now or for good.
- Smaller: the engine is a fifth smaller (only European time zones), the Windows app 2 MB smaller.
- Windows app: the web view's code cache no longer grows without end (it had reached hundreds of MB), and folders left by older builds and the installer are removed.

## v4.16.0

- New icons. Buses, trains and trams in lists and tabs have new pictures; on the map, vehicles carry a 3D picture in their circle.
- Stops on the map are tiles by kind: gray for city stops, blue for SAD, red for ŽSR, with the direction arrow just outside. Main stations show the city stop, bus station or railway station tile.
- Traffic: queues and lane closures have their own pictures; police reports keep the road signs.
- Admin, Traffic & stops, App icons: replace any picture the app uses, and go back to the original with one click. Every open app switches within seconds.

## v4.15.1

- Planner: trips to other cities, like Žilina to Bratislava, are found again when How to go was set to city transport only. A railway station picked as start or end always uses trains, place search looks through everything that serves your city, and when the chosen transport finds nothing, the planner tries the rest and says what it added.

## v4.15.0

- Admin, Traffic & stops: place your own traffic events on a map, as a sign or as a stretch of road, with a title, text, place, delay and the time they apply. Every open app shows them within seconds.
- Upload your own icons (PNG, JPG, SVG), scale them, and give any event a warning pulse, a glow or a blink in any color. Police events can get another sign, an icon or an effect too, or be hidden.
- Stops can be moved to where they really are, renamed or hidden. The change is used everywhere: the map, stop screens, search and walking in the planner.

## v4.14.0

- Traffic events show real road signs: roadworks, accident, queue, ice, flood, danger, no entry, no entry in one direction and a barrier for closed areas. The sign follows what the report says, also in the card and on planned trips.

## v4.13.1

- Fixed: right after the site was updated, an open app could get the same traffic events two or three times.

## v4.13.0

- Blocked roads are drawn on the map. Where the police give only a point, the road it is on is taken from the map itself and the affected stretch is drawn, as long as the kilometers in the report say. The card says when a stretch is drawn approximately.
- Traffic events now come only when they change: the site checks every 5 minutes and sends nothing if nothing is new. Before, every open app asked every 5 minutes.

## v4.12.0

- Traffic events from the Slovak police on the map: road closures, accidents, slow traffic and floods, with the details, how long they last and who reported them. Tap a sign or a red line.
- Planner: when a trip passes a closure or another traffic event, it is marked red, the trip says what and where, and the event gets a red ring on the map.
- The site reads the police data once every 5 minutes for everyone, so it costs almost no traffic. It can be switched off in Settings, Map.

## v4.11.0

- Live buses are pushed to the app the moment new positions are known, and the screen redraws right then. They still come every 8 seconds.
- Much less traffic: the site reads the live data once and shares it with everyone over one connection, instead of every device asking for each bus line. An open map went from about 150 requests a minute to almost none.
- If that connection is blocked or breaks, the app asks the normal way by itself, with one request for all buses.
- A bus no longer disappears for a moment when MyBus fails to answer for its line once.
- Sync checks for missed changes less often while its live connection works. Changes still arrive at once.

## v4.10.0

- Your trip plan syncs. Plan on one device and every other one with your account or sync code gets that exact plan: places, time, how to go and the trip you opened, also if it was asleep or offline. With mirroring on it opens by itself, otherwise a small bar offers it.
- When two devices made two different plans apart from each other, both ask which one is right. The one you choose opens everywhere, the other is dropped.
- The plan stays after a restart, is on the city screen as Your plan, and can be cleared for all devices at once. It goes away by itself half an hour after the trip.
- Now in the planner also sets the day and time menus back to now.

## v4.9.0

- Žilina city transport has the right timetable for school holidays and Christmas, from the operator's published plan: weekend service on December 28 to 31, the last departures on December 24 with the extra line 50, and the first departures on January 1. Before, these days showed buses that do not run.
- Planner: every trip is checked before it is shown. The bus runs that day, there is time for each change on foot, and every walk has a real way. What fails is left out and another trip is looked for.
- Planner: walking never crosses a river, a railway or a motorway where there is no bridge or path, keeps off yards with gates, and goes to where the stop really is.
- Planner: canceled buses and changes missed because of a delay are not offered. Plans for now refresh by themselves.
- Planner: when walking the whole way is quicker than the next bus, it says so. When no stop is near, a timetable is missing or the streets did not load, it says that too.
- Fixed: in rare cases a trip could lose its first bus, or a closer connection was not found.
- Stops whose place an operator did not publish are marked as approximate, and nobody is sent to them on foot.

## v4.8.0

- Planner: you get on, change and get off where it makes sense. Before, it could send you to a faraway stop although the same bus passes one next to you.
- Planner: walking follows real streets and paths, and its length and time are the real ones. They decide when to leave, when you arrive and whether you can still catch the bus. It is worked out on your device, your place is not sent anywhere.
- Planner: the real ways on foot decide which stops are offered at all, so a stop across a river or a motorway without a bridge nearby is never called close. Changes with under 2 minutes to spare are marked.
- Planner: the best trip is on top and marked as recommended: early there, little walking, few changes.

## v4.7.0

- Planner: the trip is drawn on the map. Every ride is in the color of its line along the road it really takes, with the stops on the way, and walking is dotted. Trains have no published track shapes, so only their stops are marked.
- Planner: each trip is a bar that shows at a glance which lines you take, how long each part lasts and where you walk or wait.
- On a phone, the name of a tapped stop no longer sits on top of the From and To box, and the box is never hidden behind the list or the map buttons.
- Planner: the steps say plainly where to get on, where to get off and how long you wait between.

## v4.6.0

- Plan a trip: a button under the search on the city screen opens the planner with the city's buses, trains and regional buses all selected.
- Planner: choose how to go. Tick any mix of the city operator, ZSSK and each regional operator.
- Planner: Direct only shows just the lines that go all the way to your destination.
- Make the app yours: in Settings, Layout (or Edit this screen under the city screen) drag the parts of the home screen and the menu into your order and switch off what you do not use.
- Favorites can be dragged into your own order, or sorted by next departure or name.
- The planner leaves out rides that need more walking than going on foot the whole way.
- The planner map shows stops and main stations at every zoom. Traffic is hidden, only the buses and trains of the trips found are on it.

## v4.5.1

- A stop always shows all of its sides. Before, only those with a bus in the next 3 hours existed, so in the evening a side vanished from the map and the star favorited the whole station.
- A side without a bus soon shows its next departures from the timetable instead of nothing.
- A station is the same whichever of its signs you tap. Some, like Železničná stanica or Závodská, opened only a part of themselves.
- Stops served only on some days show when the next bus goes.
- Tapping the chosen side again keeps it chosen.

## v4.5.0

- Syncing: a favorite you remove stays removed on every device, also when one of them was asleep or offline. Changes made on two devices at once are combined instead of one replacing the other.
- Mirroring: closing a stop closes it everywhere, and choosing or clearing a direction shows on every device.
- New sync options: choose what each device syncs and what it mirrors, see when it last synced and how many devices are open, sync now, keep or replace your favorites when joining, and delete a code for all devices.
- Smart search: type a question such as "how do I get to the hospital tomorrow at 8" and the app offers the trip, stop, line or setting. If AI is not available, the normal search works as before. It can be turned off in Settings.
- Every setting has a short description.
- Zoomed in, stops are simple grey squares with an arrow for the direction, and easier to tap. Main stations keep their red sign.
- Pointing at a bus shows only what matters: the delay if there is one, and Estimated if the position is not live.
- Uses much less power: about a third of the graphics and processor work with a stop open, and almost nothing when left alone. Battery saver also draws the map with fewer pixels.
- Admin panel: 53 new settings for screens, lists, search, syncing, accounts and what new people start with, a search across all settings, and saving them to a file.

## v4.4.1

- A favorite for one direction now shows only that direction everywhere: in the list, when opened from the list or the map, and in widgets. Before, it loaded the whole station.
- "All directions" and single directions are separate favorites. Removing one no longer removes the other, and choosing a direction replaces "All directions".
- Widgets keep the chosen direction when their settings are opened again, and a refresh in the background no longer brings old settings back. Widgets made from a favorite direction get it back by themselves.
- Widgets that show only favorites no longer highlight them.

## v4.4.0

- Announcements can be written in every language of the app, and in any other language added with the + menu. People see the one for their language.
- Automatic translation: write one language and the rest is filled in. Every text can be corrected, and changed stop names or numbers are pointed out.
- Several announcements can be live at once, each with its own start and end. The admin panel lists the live, planned and ended ones, to edit, copy, end or delete.
- On a computer, announcements appear over the map and no longer cover the panel.

## v4.3.0

- Favorites: a stop with several directions asks which one you want. Only that direction becomes a favorite, and only its sign is yellow on the map.
- Android widgets keep going without the app: the next 10 days are stored on the phone and the widget takes its next hours from them every hour.
- Android widgets have a new setting, Only favorites. Adding or removing a favorite changes the widgets right away.
- Menus no longer close by themselves while the direction bar moves, and closing a menu no longer opens what is under it.
- The filter and sorting are slimmer, and the live dot is no longer cut off.

## v4.2.1

- Main stations use the red bus stop sign at every zoom. The round badge is gone, and a station is never drawn twice.
- The privacy policy is available in all eight languages and opens in yours, in your theme, from the app and from emails.
- Admin panel in the Windows and Android apps: the live data sources are no longer reported as down when they work.
- Emails can show the Spoje logo next to the sender.

## v4.2.0

- On a computer you can drag the edge of the panel to make it as wide as you like. The size is remembered, and wide panels split departures, stops, lines and settings into columns. Double-click the edge to go back.
- Nine more themes: White, Mint, Rose, Ice, Midnight, Forest, Plum, Coffee and High contrast.
- Signing in another device is simpler: the device where you are signed in shows a QR code and one 6-character code, and the new device scans or types it.
- Emails arrive in your language, theme and app color.
- Main stations are round red badges, ordinary stops are signs on a pole, favorites are the yellow star again.
- Windows: the new icon now also shows in the taskbar, the Start menu and on the desktop.
- Track locks the map on the bus. Drag the map to let go, or press the arrow button to lock it again. You can turn this off in the map settings.
- Windows: the app has its own title bar with search (Ctrl K), back and forward, connection and time, disruptions and a light/dark switch.
- Android widgets follow the app's theme and color, with the new logo and square line badges.
- Sharper icons on the map, and a small compass on each stop sign shows which way its buses go.
- The direction bar turns around without stopping, and the header has more room.

## v4.1.1

- Main stations and ordinary stops now look different: main stations are large red pins, ordinary stops are small bus stop signs on a pole. Zoomed in, the signs of a main station are red.

## v4.1.0

- Much smoother. Buses glide instead of jumping, the map no longer redraws when nothing changed, and it uses less than half the processing power with buses on screen.
- Lists no longer flash when they update. Screens change with a clean fade, and nothing shows through behind the title.
- Stops and stations are now map pins. Favorites are gold.
- Opening a stop keeps it in the middle of the map. Going back returns the map to where it was, and City takes you to the whole city.
- Following a bus: earlier stops are folded away, your favorite stops come first, and tapping any stop, in the list or on the map, shows only that line there.
- Favorites show the next departures with their destinations. Buying a ticket has its own button with the price.
- Sign in with a QR code: scan it with a device where you are signed in, or type the code.
- Dark is now true black. Six more app colors, and the app icon follows the color you pick in the browser tab and on Windows.
- Directions slide slowly when they do not fit. Tap the logo to go to your start screen.
- New app icon in every app. Emails have a new look in all eight languages.

## v4.0.0

- New design. On a computer the navigation is on the far left, the content next to it, and the map fills the rest of the window. On a phone the map and the sliding panel stay, with a lighter tab bar.
- Departures: the destination, delay and times line up in one compact list, and sorting moved next to the filter.
- Planner: clear start and destination, shortcuts before you search, and easier to read journeys.
- Settings and the admin panel follow the same design.
- Live, estimated and timetable data each have their own mark.
- New logo, icons and typeface.
- Prefer the old look? Settings → Appearance → Design → Legacy. It applies to that device only.

## v3.4.1

- Admin panel: the motion preview follows one real bus instead of a made-up one, draws it once, and shows how far off it was at each real report. A button shows the positions the bus reports.

## v3.4.0

- Settings: redesigned. Your account is at the top with Sign in and Create account, sections are easier to scan and show a warning when something needs attention, and related options are grouped. Every option is at most two taps away.
- Settings: options that do not work on a device say so, and deleting things asks first.
- Admin panel: redesigned with its own sidebar: Overview, Analytics, Map configuration, Behavior & animations, Experiments, Application, Announcements, Privacy, Version history and Administrators.
- Admin panel: live previews with real buses, stops and route lines, and a motion preview that compares the drawn bus with the real one. Warnings when a data source stops working. Restore any earlier version.
- Experiments can be switched off for everyone without losing people's own choice.
- Smoother: sections unfold, dialogs, menus and messages fade in and out, and size changes glide. Reduced motion is respected.

## v3.3.0

- Sync: choose between an email account and a sync code. Codes work as before. Signing in joins the favorites of both devices.
- Accounts: your own password, optional two-factor sign-in, a recovery code for a forgotten password or lost phone, a list of signed-in devices, email alerts where email is available.
- Privacy: new privacy policy, download of all your data, and account deletion that takes effect at once. Accounts and sync codes unused for 2 years are deleted.
- Visits are counted without storing anything on the device, with a switch to opt out in Settings. Do Not Track and Global Privacy Control are respected.
- Settings: new Experiments section with smooth vehicle motion and estimated positions.
- Admins get an Admin button in the navigation, also in the apps. The owner can give admin rights to any account by email.

## v3.2.0

- Map: buses are a bit bigger again and stops grew with them, so a bus is always slightly smaller than a stop at every zoom.
- Admin panel for the site owner at /admin: change sizes, animations, vehicle motion, tabs and an announcement with a live preview. Saved changes reach every open site and app within a second, without a reload or an update.
- The site counts visits, devices, platforms, versions, countries and downloads as anonymous daily totals. No IP addresses, device identifiers, locations or searches are stored.

## v3.1.4

- Map: vehicle icons are about half their old size when zoomed out and grow as you zoom in. The delay ring, arrow, line number and selected vehicle scale with them.
- Map: a stop moves aside while a bus passes or stands at it, then slides back.
- Smooth vehicle motion: buses now pause at every stop, brake into it and accelerate out. Before, they could drive straight through on streets with learned speeds. On recordings the model was not tuned on, predictions that ran past a stop where the bus was really standing dropped from 10 % to 2 %.
- The next stop of a Žilina vehicle is now the stop ahead, not the one it just left.
- Switching tabs no longer draws the page in front of the navigation panel.

## v3.1.3

- Žilina live positions are fetched every 8 seconds (was 10), matching how often MyBus itself updates (measured: about every 8 s). The shared website cache for MyBus vehicles now keeps answers for 8 s (was 5), so MyBus never gets more than one request per line every 8 s, however many people use the app.

## v3.1.2

- Map (smooth vehicle motion): Žilina vehicles now report when they are standing at a stop (read from MyBus), so the motion model knows a bus is dwelling instead of guessing it from two positions. Parameters were re-tuned on 45 minutes of recorded data and checked on a separate 25-minute recording (median distance to the real position 17.0 m after 12 s, was 18.1 m; 27.4 m after 24 s, was 29.4 m).
- Map: when a vehicle turns out to be behind its predicted position, it now eases back slowly instead of visibly sliding backwards.
- API: live vehicles from MyBus carry `AtStop`, `Moving` and `Progress` (metres since the previous stop and segment length) when known.

## v3.1.1

- Map: smooth vehicle motion is now a setting (Settings → Map → Smooth vehicle motion) and is off by default.
- Map: the motion model was reworked so vehicles are less often too fast or too slow. Cruising speed is measured only while a vehicle moves, standing vehicles wait out a typical stop or traffic-light pause before moving on, and progress slows slightly the further ahead it predicts. All parameters were tuned on recorded Žilina data and checked on a separate 20-minute recording: median distance to the real position 13.7 m after 12 s (was 19.5 m) and 21.5 m after 24 s (was 25.8 m), with too-fast and too-slow cases now balanced.

## v3.1.0

- Map: live vehicles now move continuously between GPS updates. Each one follows its own route shape at a speed blended from its recent movement, the speed it needs to reach the next stop at its current delay, and a speed map learned from real buses on each street. It pauses at stops, holds when it is standing, and never runs more than 45 seconds past its last real position. Every new GPS fix pulls it to the real position with a short glide.
- Measured on 20 minutes of real Žilina data: the drawn position is about twice as close to the real one as the last known position (median 23 m vs 47 m after 12 s, 34 m vs 99 m after 24 s).
- API: `/api/trips/<provider>/<trip>?static=1` returns the trip shape and timetable without touching realtime sources.

## v3.0.5

- Map: vehicle direction arrows are 1.5 times bigger again.
- Map: the delay ring reaches half as far before it fades.

## v3.0.4

- Map: the delay ring no longer shrinks back when the cycle restarts; the outer ring leaves and fades, and the inner one simply takes its place.

## v3.0.3

- Stops: sort departures right on the stop screen by time, favorites first, or line. The choice is remembered and synced (also in Settings).
- Stops: the separate "Favorites coming" box is gone; favorites stay highlighted in the list.
- Stops: a long "via" text no longer overlaps the platform number; it is shortened instead.
- Map: the delay ring hands over seamlessly: the current ring moves outward and fades while a new one grows from the inside, every 2 seconds.

## v3.0.2

- Map: route lines at a stop are redrawn. Both directions and every variant of a line now merge into one line instead of splitting into parallel copies.
- Map: lines that share a street are snapped onto one common path and drawn side by side in a fixed order, whichever way they run, so the bundle no longer jumps or leaves gaps.
- Map: lines that cross at an intersection no longer push each other aside, and lines join and leave a bundle with a short smooth transition.

## v3.0.1

- Map: buses, trolleybuses and trains fade in when they appear and fade out when they leave instead of popping in and out.
- Map: the direction arrow next to vehicles is 1.5 times bigger.
- Map: delayed vehicles pulse continuously: every 2 seconds the red ring moves outward and fades while a new ring grows in its place.

## v3.0.0

Spoje 3.0 brings together everything since 2.9: exact arrival times, checked timetables, new widgets and a lighter app.

### New in 3.0
- Uses much less battery while open: countdowns update only when a shown time actually changes instead of every second, the live indicator pulses without redrawing the page, and the clock check runs every 5 seconds instead of every second. On a busy departure screen the app does about half the work it did before (style recalculations −91 %).
- Widgets: live times refresh at the pace you choose in Settings → Widgets → Widget updates (every 90, 45 or 30 seconds, only while the screen is on), and the app rebuilds widget data less often, because widgets count down and fetch Žilina live times on their own.
- Sync between devices checks for changes only while the app is open.

### Since 2.9 (summary)
- Žilina buses count down to the arrival time DPMŽ predicts for your stop, with the City of Žilina's open data as backup. Countdowns never show 0 or negative times, and a wrong device clock is corrected.
- Every timetable was checked against the operators' own data: all departures match to the second. Stops published without a position are placed on their route, at their exact OpenStreetMap position or in their village, never off the map.
- Widgets: departure board and timetable widgets, styles, favorites highlighted, a day of departures without opening the app.
- Redesigned settings with search, quick settings and presets; smooth screen transitions; the colorful map by default; tap one platform of a split stop to see only its direction.
- Security: sync links need a tap to join, longer sync codes, rate limits, a safer Windows updater.

## v2.9.9

### Improved
- Žilina live times keep working when MyBus is down: the app then uses the City of Žilina's official open data (opendata.zilina.sk), which carries the same DPMŽ dispatch times. Only buses that are actually running the trip are used.

## v2.9.8

### Improved
- Timetables are checked for updates every 6 hours instead of once a night, and Prešov (DPMP) is read first from the city's own open data, so a new timetable appears in the app the same day it is published.

## v2.9.7

### Fixed
- Bratislava (DPB): departures for 14–16 December are back. DPB published its next timetable (from 17 December) early and removed the current one; the app now keeps the current timetable until the new one starts, for every operator.

### Security and privacy
- Opening a sync link no longer joins it on its own. The code and password are filled in and you confirm with a tap, so nobody can send you a link that quietly shares your favorites and history with them.
- New sync codes are longer (five words), so they cannot be guessed.
- The sync and mirroring service limits how often one connection can use it, and mirroring rooms only exist for real sync codes.
- The live data relay only passes the exact requests the app makes.
- The Windows app only installs updates with a valid, newer version number from this app's own releases.
- Servers you run yourself: push notifications only go to the browsers' push services, the number of subscriptions is capped, and the debug view no longer shows web addresses with their parameters.
- The website cannot be embedded in other pages.

## v2.9.6

### Improved
- When an operator's timetable has ended, or the new one has not started yet, the stop screen says so (with the date) instead of only showing no departures. This affects Prešov (DPMP), whose published timetable ended on 12 December, and Bratislava (DPB), whose new timetable is published from 17 December.

## v2.9.5

### New
- Two new widgets: **Departure board** (one line per departure, amber on black like the boards at stations) and **Timetable** (today's departures by hour, like the timetable at the stop, for all lines or the ones you choose).
- Widget styles: Standard, Departure board, Large countdown and Compact (more departures in the same space). Choose one per widget, or a default in Settings → Widgets.

### Improved
- About 900 regional bus stops that operators publish without a position are now at their exact place, taken from the bus stops in OpenStreetMap. The rest stay where the timetable puts them, between the stops before and after them or in their village.
- On computers the app window always fits the usable part of the screen, above the taskbar, at any resolution and scaling. On small screens it opens maximized, and it can be made smaller than before.
- The settings sidebar scrolls when the window is short.

## v2.9.4

### Improved
- Widgets keep showing departures for about a day without opening the app (before, a busy stop ran out after a few hours). Live times keep updating every 30 seconds while the screen is on, and pause while it is off.
- Widgets follow the same settings as the stop screen in the app: favorite lines and trips are highlighted with a star, and if none of the departures shown is a favorite, the next favorite one takes the last row, like "Favorites coming" in the app. Cancelled trips are hidden when you turned them off.

## v2.9.3

### Improved
- The colorful map is now the default, in its dark version when the app is dark. If you chose another map style, it stays.

### Fixed
- Stops are no longer shown off the coast of Africa. About 3,100 regional bus stops are published by their operators without a position. The app now places each one between the stops before and after it on its routes, or else in its town or village.
- Stops that an operator placed at a same-named village in another part of Slovakia (for example Abrahámovce near Kežmarok instead of near Bardejov) are moved back next to their route.
- A stop, vehicle, route or pin without a real position is never drawn on the map.

## v2.9.2

### Improved
- When you zoom in far enough for a stop to split into its separate platforms, each platform shows an arrow for the direction its buses leave in.

### Fixed
- Tapping one platform of a split stop on the map opens only the departures in that platform's direction. Tapping the whole stop, when zoomed out, still shows all directions. You can switch with the direction buttons at the top.

## v2.9.1

### Improved
- Moving between screens is smoother: opened screens slide in from the right, going back slides them away, and switching tabs fades the new tab in. The map and tab bar stay live while this happens.
- Switches, option buttons and colors in Settings now animate when you change them instead of jumping to the new state.
- Animations are a little slower and softer throughout the app. "Reduce animations" in Settings, or the system setting, still turns them off.

## v2.9.0

### New
- Žilina buses count down to the arrival time DPMŽ itself predicts for your stop, not the timetable time plus a delay. Stop departures, favorites, the planner, trip details, widgets and notifications all use the same prediction.
- Settings are organized into categories (General, Appearance, Map, Transport & departures, Journey planner, Notifications, Widgets, Favorites & history, Data & privacy, Advanced), with a search, quick settings you can choose, and presets: Default, Minimal, Detailed and Battery saver. On computers the categories stay in a sidebar.
- New settings: start where you left off, compact density, reduced animations, map rotation, where the map starts, stop marker size, favorite stars, platform arrows and route lines on the map, sorting departures by line, hiding platforms, "via" stops, delays or cancelled trips, and turning off favorite highlighting.
- Journey planner settings: maximum walking distance, maximum transfers, walking speed, minimum transfer time, transport types, operators, a default start and destination, and how results are ordered.
- Notification settings: reminder time, sound, quiet hours and priority. History settings: keep recent searches or not, and for how long. Data settings: turn off location, clear saved answers, and a network check.
- Widgets: the nearest stops widget lists up to three stops with walking distance, the trip widget shows transfers, walking and connections at risk, the disruptions widget puts your favorite lines first and shows the operator, and large widgets show disruptions on their lines. Tap a line badge to open the line; the refresh button updates live times without opening the app.

### Fixed
- Countdowns never go negative and never show "0 min". After the phone sleeps or the app is in the background, every countdown is recalculated from the real departure time the moment you return, departed buses disappear, and old live data is no longer shown as live.
- The app corrects for a wrong clock on the device, also when the time is changed while the app is open.
- Android widgets count "5 min, 1 min, <1 min" from the departure time, update at the moment the minute changes, and react to time and time zone changes.
- Mirroring the map between a computer and a phone shows the same area on both, instead of zooming to the other screen's size.

## v2.8.4

### Fixed
- Joining a protected sync code with its password works in the Windows and Android apps, not only on the website.

## v2.8.3

### Improved
- Protected sync codes have a password made of words. Settings → Sync on a device that uses the code shows it; on another device type the code and the password.
- The sync screen keeps what you typed after an error.
- Mirroring connects right away on a newly linked device.

## v2.8.2

### Fixed
- Mirroring now follows every tap: a stop or bus picked from search, a departure list or the map, going back, and switching tabs. Before, other devices sometimes only moved the map.

## v2.8.1

### Improved
- Settings, favorites and recent searches now sync instantly between devices with the same code (under a second), instead of about once a minute.
- Mirror on my devices mirrors everything: screens, stops, the bus you tap with its route, lines, timetables, the map view (moving and zooming) and planner trips. Turning it on on one device turns it on everywhere.

## v2.8.0

### Improved
- Windows: one file. Spoje-Windows.exe installs itself on first start (with the icon matching your light or dark theme, shortcuts and an uninstall entry) and opens. No separate installer download.
- Android: a smaller app. The app downloads its screens on first start instead of carrying a second copy inside the APK.
- Widgets check live buses the moment they are added, resized or updated, and then every 30 seconds while the screen is on.
- If some of the app's files are missing after an update, the app downloads them instead of starting empty.

## v2.7.3

### New
- Sync codes are easy words now, for example modry-vlak-tichy-kos-27. Existing codes keep working.
- Protected codes: a code can carry a hidden key, so the name alone is not enough to join. Other devices are added with the link or QR code.
- When nothing departs in the next hours, a stop shows the next departures from the timetable instead of an empty list.

## v2.7.2

### New
- Mirror on my devices (Settings → Sync): open a stop, trip or line on one device and it opens on your other devices with the same sync code, if Spoje is open there. Off by default.

### Fixed
- The app no longer gets stuck with no data after installing or updating. If the timetable engine fails to start, it starts again by itself.

## v2.7.1

### Improved
- Widgets check live buses the moment they are added, resized or updated, and then every 30 seconds while the screen is on.

## v2.7.0

### Improved
- Widgets show real times. For Žilina buses the widget itself checks the live position about once a minute while the screen is on, even when the app is closed: countdowns run to the actual departure and the delay is shown (for example +3 min). Without live data the widget shows the timetable time and says so.
- In the app, every countdown already uses the live time when a vehicle reports it, with the timetable time struck through and the delay next to it.

## v2.6.1

### Improved
- Widget editor: the stop picker matches the rest of the app, and major stations are shown on the map and can be tapped.
- Tapping one platform on the map picks only that direction. Choosing a line then lists that line's destinations from there, for example 22 → Brodno.

## v2.6.0

### New
- Smarter Android widgets. Every widget has a type you can change at any time: Next bus (a stop and one line, with a big countdown and the next few times), Stop departures, Trip A → B (the next connections between two stops, optionally switching to the return trip after an hour you choose), Nearest stop, Favorite stops and Disruptions.
- Pick the widget's stop by tapping it on the map, by searching or from your favorites.
- Your favorite lines and trips are highlighted with a star in every widget.
- New widget types can now arrive as normal small updates, without installing the app again.

## v2.5.1

### New
- Android home screen widgets: Stop departures (a list that shows more rows as you make it bigger), Next departure (a big countdown) and Favorite stops. Each widget is fully editable in the app: stop, lines, direction, clock or countdown, theme, background opacity and name. Widgets keep a day of timetable, so times stay right when the app is closed; live delays show while they are fresh.

## v2.5.0

### New
- Android home screen widgets: Stop departures (a list that shows more rows as you make it bigger), Next departure (a big countdown) and Favorite stops. Each widget is fully editable in the app: stop, lines, direction, clock or countdown, theme, background opacity and name. Widgets keep a day of timetable, so times stay right when the app is closed; live delays show while they are fresh.
- The app updates itself without reinstalling: it asks when a new version is available, downloads only the files that changed and reloads. This is the last app you need to install; new versions arrive as small updates.
- The website shows when a new version is available, with a Refresh button.
- The Windows installer installs right away with the icon that matches your system theme and opens the app. The app follows your system theme, so onboarding only asks for your city and transport.

### Fixed
- The Android app has its icon on the home screen again.
- Estimated vehicles no longer slide in straight lines across buildings; without route data they move from stop to stop.

## v2.4.3

### New
- 12-hour or 24-hour clock: choose it in Settings → Display.
- Search finds lines, SAD connections and trains from every tab: type a line number, a train number such as "Os 7550" or a train name such as "Tatran".
- Favorite lines and trips stand out at a stop: their departures are highlighted with a star, pinned at the top, and one tap on the star removes the favorite.

### Fixed
- No more duplicate stops: a station is no longer drawn on top of its own platforms, and tapping a stop opens exactly that stop.
- The map keeps your zoom when you close a stop or vehicle or go back.
- SAD stops whose operator published no position are no longer placed in Africa. They show "Location unknown" and stay off the map; stops with the same name elsewhere in the data share its position.

## v2.4.2

### Improved
- Tapping a small stop next to a big station opens that stop, not the whole station.
- The big station marker fades out as you zoom in, so the stops and platforms underneath are easy to see and tap. Stops keep their size.

## v2.4.1

### New
- Automatic updates in the apps. The app checks for a new version on its own, compares every file with what it already has and downloads only what changed, usually a few kilobytes. Then it offers "Apply now" with "See what's new…". No installer is needed.
- When a version also changes the app's engine, Windows downloads just the new app file in the background and swaps it in on restart; Android downloads the new APK, which installs over the current app.

### Improved
- Stops sit exactly where the map shows them: each stop and platform snaps to the matching bus stop drawn on the map.
- Stops are squares again, so they are easy to tell apart from vehicles.
- Every bus and train on the map can be tapped, including small dots when zoomed out and vehicles not running a trip we can match.

### Fixed
- Night buses that started before midnight (for example line 50 after 23:45) are matched to their trip again and show their line instead of the vehicle number.
- After an update the app no longer keeps showing the previous version's screens until the next start.

## v2.4.0

### New design
- One consistent design system across every screen: shared colors for light, sepia, dim and dark, an 8-pixel spacing grid, and fixed corner sizes (8, 12, 16 px). Hairline borders instead of heavy shadows, and short, consistent animations that respect "reduce motion".
- New icon set based on Lucide, in one style everywhere, with separate icons for city buses, regional buses, trolleybuses, trams, trains and metro.
- Navigation: a compact side rail on computers and an equal-width bottom bar on phones, with Settings as its own section.
- Dashboard: search first, recent searches under it, disruptions as their own card, favorite stops as compact cards with their next departures.
- Departure rows: fixed-width line badge, destination, minutes and time on the right, and the delay as a word with an icon right under the time. Cancellations are labeled, not only colored.
- Search: clear button, matching text highlighted, stops and railway stations listed separately, and a proper empty state.
- Journey planner: cards with departure and arrival, duration, transfers, walking time and the transport sequence; opened journeys show a vertical timeline with stop markers, line badges and transfer notes.
- Map: grouped controls (zoom, my location, 3D, map style), round stop markers that group into clusters when zoomed out, larger vehicle markers (32 px on computers, 36 px on phones) and a 42 px selected vehicle.

### Fixed
- If a timetable has nothing on the chosen day (for example a regional operator whose new timetable starts tomorrow), the full timetable jumps to the first day with service and says why.
- The planner no longer draws a straight guessed line between stops.

## v2.3.0

### New
- Clear directions at every stop: each platform has its own chip with an arrow showing where its buses go, plus "do centra" / "z centra" and the next big stop they pass (for example "smer Hálkova"), instead of the end of the line nobody knows.
- Zoomed in on a stop, its platforms show on the map with direction arrows; tap one to see only its departures.
- Every departure shows which big stop it goes through next ("cez Hálkova").
- Disruptions on the map: affected stops get warning markers, and only delayed or affected vehicles are shown.
- Six more map styles: Carto Voyager, Carto light, Carto dark, VersaTiles colorful, VersaTiles dark and VersaTiles gray.
- New looks: Sepia and Dim themes, and seven app colors.

## v2.2.2

### Improved
- Simpler downloads: `Spoje-Windows.exe` is the Windows installer (it fetches the app from GitHub) and `Spoje-Android.apk` is the only Android file.
- The website moved to [slovaktransit.xyz](https://slovaktransit.xyz). Sync uses the new address.
- Live positions on the website match MyBus almost exactly.

## v2.2.1

### Fixed
- Direction arrows on Žilina buses pointed backwards. They now point where the bus is going.

### Improved
- Android: every version from now on installs over the previous one, and "Update" downloads the right APK for your icon. If you installed 2.2.0 or older on Android, uninstall it once before installing 2.2.1.
- Major stops are small when zoomed out and grow as you zoom in, so they no longer cover the city view.

## v2.2.0

### New
- Website at [slovaktransit.xyz](https://slovaktransit.xyz): the whole app runs in your browser, no installation needed.
- Sync across devices: create a private code in Settings, then type it or scan its QR code on another phone or computer to keep your favorites and settings in sync.
- Major stops and stations are always visible on the map as blue squares with their names, and your favorite stops as yellow stars.
- Major stops are larger and easier to tap.
- Every bus, trolleybus and train shows a small arrow with its direction of travel.
- Details mode: speed, heading, distance traveled, GPS interval, delay changes and distance to the next stop on the vehicle card.
- Vibration on phones when your location is found, when a tracked vehicle updates and when something important happens, such as arriving at your stop or a growing delay.
- Debug mode in Settings shows every request the app makes and the state of live data.
- Russian language.
- Delays are written out, for example "Meškanie 5 min" instead of "+5 min", in every language.

### Improved
- Only real GPS positions are shown by default. Timetable estimates are off and can be turned on in Settings.
- Live positions are fresher: the app waits for the newest data instead of showing the previous update.
- Buses and trams show at every zoom level, not only up close.
- Route lines at a stop share the road evenly and rejoin the middle of the street when they separate.
- A selected vehicle is no longer drawn twice.

## v2.1.0

### New
- Custom installers: a Windows installer that follows your light or dark theme, lets you pick the app icon and shows download progress, plus an install page for Android phones.
- Žilina (DPMŽ): full timetables, live bus and trolleybus positions every 10 seconds, real route shapes and dispatcher notices.
- Every line has its own color; buses, trolleybuses, trams, trains and metro have new icons.
- Vehicle details: low floor, air conditioning, ticket machine, vehicle number and the line it continues as.
- Late vehicles get a red ring, even when not selected.
- Trains across Slovakia are shown on the map.
- Full timetables for every stop, with filters by day, line and direction.
- Favorite buses and trains, not just stops and lines.
- SMS tickets for DPMŽ with the price and conditions shown before sending.
- Map styles, 3D buildings, and more settings.
- The app asks before updating and shows what's new.

### Improved
- A larger window on computers.
- Clear messages when the server cannot be reached, with automatic retries.
- Offline mode shows the saved timetable.
- Settings explain what is stored and can delete all your data.
