# [slovaktransit.xyz](https://slovaktransit.xyz)

## Open the app in your browser: **[slovaktransit.xyz](https://slovaktransit.xyz)**

Apps for Android and Windows: **[latest release](https://github.com/xxyzaxis/Tranport-Application-SLK/releases/latest)**

---

# Spoje (Slovak Transit)

Universal public transport app for Slovakia: city transport, regional buses (SAD/ARRIVA) and trains (ZSSK), with a multimodal planner, live data where it really exists, favorites, sync across devices with a private code, and offline support. Available in Slovak, English, Czech, German, Hungarian, Polish, Ukrainian and Russian.

## Run

```
npm start
```

Needs Rust (stable, via rustup) for the server. Node is only needed for `npm run vendor`, which copies MapLibre into `web/vendor` (already committed). Open `http://localhost:8080`. Tests: `npm test`.

Without npm: `cargo run --release --manifest-path server/Cargo.toml`. For deployment, build once with `cargo build --release --manifest-path server/Cargo.toml` and run `server/target/release/slovak-transit` next to the `web` folder (or set `WEB_DIR`).

## Apps (Windows, Android)

`app/src-tauri` is a small, stable Tauri 2 shell. It contains no app logic: it shows the same files as the website (interface and the WebAssembly engine) through a private `spoje://` scheme and forwards live data, timetables and sync requests to slovaktransit.xyz. On Windows a copy of the website is built in, so the first start works offline; the Android app downloads it on first start to keep the APK small.

- Updates: every website build publishes `/app/files.json` (version, a checksum for every file, release notes and the shell version it needs). The app compares it with its own files, asks the user, then downloads only the changed files, checks their checksums and reloads. Nothing is reinstalled. A new shell is needed only when `app/src-tauri` itself changes; then the app offers the new `Spoje-App-x64.exe` (Windows) or APK (Android). `SPOJE_UPDATE_SITE` points a development build at another update server.
- Releases: only for a new shell or installer. Raise the version in both `app/src-tauri/tauri.conf.json` and `app/src-tauri/Cargo.toml` (the workflow stops when they differ) and push a `v*` tag; `.github/workflows/apps.yml` builds `Spoje-Windows.exe` (installer), `Spoje-App-x64.exe` and `Spoje-Android.apk`. Normal updates need no release: a push to `main` updates the website and every installed app.
- Design: `web/app.css` is the base and, on its own, the legacy look. `web/modern.css` is the current design on top of it; `web/design.js` turns it off before the first paint when Settings → Appearance → Design is set to Legacy. The admin panel does the same with `web/admin/admin-modern.css`. The Geist font is in `web/vendor/geist` (SIL OFL 1.1).
- Windows: `Spoje-Windows.exe` is the app itself. Started from anywhere else, it installs itself into `%LOCALAPPDATA%\Programs\Spoje` (icon matching the system light or dark theme, Start menu and desktop shortcuts, an uninstall entry in Windows settings, no administrator rights) and opens the installed copy. `SPOJE_NO_INSTALL` skips this. The old `installer/` program is no longer built.
- Phone install page: `/install/` downloads the APK on Android and the installer on Windows. iPhone cannot install apps outside the App Store, so the page explains Add to Home Screen instead.
- Icons: `app/icons-src/*.svg`. Android launcher icons are in `app/src-tauri/icons/android` and are copied into the generated Android project by the workflow.
- Local builds: `node scripts/site.js site/out --app` (builds the engine and fills `app/src-tauri/bundle`), then `cargo build --release --manifest-path app/src-tauri/Cargo.toml` and `--manifest-path installer/Cargo.toml`. Without the bundle the app downloads its files on first start.
- Android signing: the APK is signed with one permanent key stored in the repository secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_ALIAS`, so every new version installs over the previous one. Keep a backup of the keystore: if it is lost, users must uninstall before the next version.
- Web Push notifications are not available inside the native apps (only in the browser/PWA).

## Website

The same server is the website: it serves the web app (`web/`) and its API on one port.

- Docker: `docker build -t spoje .` then `docker run -p 8080:8080 -v spoje-data:/data spoje`. Pushing a `v*` tag also publishes `ghcr.io/<owner>/<repo>` through `.github/workflows/web.yml`.
- Any host that runs a container or a Linux binary works (VPS, Render, Fly.io, Railway). Keep `/data` on a volume so timetables survive restarts. Put HTTPS in front (most hosts do this automatically); location and notifications need HTTPS.
- Without a server (Cloudflare Workers): `npm run site -- <dir> --data` builds a static site in which the engine runs in the visitor's browser as WebAssembly (`engine/`, `site/worker.js`). `<dir>` contains `wrangler.jsonc` and `worker.js`; `npx wrangler deploy` inside it serves `public/` as Workers static assets. The `site` workflow does this on every push to `main` once the repository secret `CLOUDFLARE_API_TOKEN` is set (a Cloudflare API token made from the "Edit Cloudflare Workers" template). The Worker handles `/up/*` (cached upstream proxy; every answer carries an `age` header so the engine can correct cached predictions), `/up/time` (the reference clock the app uses to correct a wrong device clock), `/download/*`, `/sync/*` (stored in the `SYNC` KV namespace) `/live/*` (device mirroring through a Durable Object) and `/hub/*` (live configuration and statistics through the `Hub` Durable Object).
  - Sync codes: `/sync/*` and `/live/*` (`site/cloudflare/rooms.js`, one `Room` Durable Object per code). A device sends the copy it merged with, and the server refuses it if a newer one exists; the device then merges (`web/js/core/merge.js`) and tries again. Codes from before 4.5 move over from the `SYNC` key-value store on first use.
  - Smart search: "from A to B" and "I'm at A, I need to get to B" are understood on the device in all 8 languages (`web/js/core/say.js`), also offline. For the rest, `/ask` (`site/cloudflare/ask.js`, Workers AI) turns a question into a place, trip, line or setting. Names are matched to real stops in spite of typos, missing diacritics and Slovak word endings (`web/js/core/names.js`). The app shows only names that exist in the timetable and falls back to the normal search.
  - Voice: a tap on the microphone (`web/js/ui/voice.js`) records up to 12 seconds, and `/hear` (`site/cloudflare/hear.js`, Whisper on Workers AI) turns it into text. The recording is not stored. If that fails, people can use the speech recognition of their own browser or type.
  - Accounts: `/account/*` (`site/cloudflare/accounts.js`, one `Account` Durable Object per email) is the second way to sync besides codes. The browser stretches the password (PBKDF2, 600,000 rounds) and sends only the result; the server stores a keyed hash. Optional two-factor sign-in (TOTP), a one-time recovery code, device list, data export and deletion. Needs the Worker secret `AUTH_SECRET` (`npx wrangler secret put AUTH_SECRET`); changing it invalidates every account.
  - Email uses Cloudflare Email Sending (`EMAIL` binding, `npx wrangler email sending enable <domain>`). On the Workers Free plan it only reaches addresses verified in the Cloudflare account. Accounts work without email.
  - Admin panel: `/admin/` and the Admin button in the app, for accounts with admin rights and two-factor sign-in. It shows statistics and changes every value in `web/js/core/remote.js` (`SCHEMA`, where `page` picks the admin page) for all open sites and apps at once. `web/admin/preview.html` is the live preview: `?preview=map` with real buses, `?preview=motion` following one real bus (a simulated one only when none are running). The owner gives rights by email. The Worker secret `ADMIN_KEY` is the fallback key.
  - Žilina day types: `server/src/dpmz-days.json` holds the school breaks and the Christmas service of DPMŽ, which its website does not tell in advance. Add the next plan there when DPMŽ publishes it (usually mid-December); `server/src/mybus.rs` has tests for the rules.
  - Planner: the engine (`server/src/planner`) picks trips, the client checks them. `web/js/core/streets.js` builds a walking net from the map's vector tiles on the device and gives the engine the real distances from the start, to the destination and between stops (`fromWalk`, `toWalk`, `changeWalk`).
  - Announcements: stored in the `Hub` Durable Object (`site/cloudflare/worker.js`, `notices.js`), sent to open pages over the same WebSocket, started and ended by an alarm. The panel (`web/admin/notices.js`) can translate them with Workers AI (binding `AI`, admins only, 10 requests a minute). Workers AI has a free daily allowance; when it runs out on the free plan, texts have to be written by hand.
  - Statistics are anonymous daily totals (visits, devices, platform, app version, country, downloads started on the site). Devices are told apart with a keyed hash of the IP address and browser whose key is replaced every day; nothing is stored on the device, and people can opt out in Settings.
  - Privacy policy: `web/privacy/index.html`. Update it when stored data changes. The operator's name and contact come from the admin panel.
  - Timetables: the daily `data.yml` workflow publishes every feed to the `data` branch; the browser reads them from there, then from the operator's own open-data link, then from the few files bundled in `/data/` (DPMŽ is generated from MyBus and has no public file).
  - Stop positions: several regional operators publish stops without coordinates (0,0 or -1,-1) or at a same-named village elsewhere. When a feed loads, `server/src/gtfs/feed.rs` drops positions no bus could reach from the neighbouring stops in time, then places each unplaced stop between the located stops before and after it on its trips, else at the middle of its town's stops, else at its municipality from `server/src/gtfs/places_sk.tsv` (Slovak municipalities from Wikidata, CC0).
  - Live data: `/up/*` in `site/cloudflare/worker.js` forwards only an allowlist of live endpoints and keeps each answer in Cloudflare's shared cache for 10 to 15 s, so upstream load does not grow with visitors.
  - Shared live connection: `/up/ws` leads to the `Live` Durable Object (`site/cloudflare/live.js`, `feeds.js`). While someone watches Žilina, an alarm reads every MyBus line once per 8 s (30 s when nothing runs), packs all vehicles into one gzip frame and pushes it to every open app. Other allowlisted questions (stop predictions, trains) use the same socket and share their answers. The sockets hibernate, so with nobody watching nothing is read. In the browser `web/js/core/feed.js` (used by `site/worker.js`) answers the engine's requests from it and falls back to plain `/up/*` requests, where `/up/mybus/AllVehicles` is the combined answer, whenever the socket is blocked, silent or late.
  - DPMŽ live times come from MyBus; when MyBus does not answer, from the City of Žilina's open data API (opendata.zilina.sk, ODbL), matched to the timetable by line, stop and scheduled time.
  - Push notifications need a server and are off on the static site.

## Architecture

The server is Rust (tokio + axum). The client is a plain ES-module PWA with no build step; it runs on phones, tablets and desktops, and can be installed to the home screen.

```
server/src
  core/        Provider (GTFS-backed), registry, cities, modes, response types
  providers.rs Provider definitions (city, rail, regional) + env overrides
  gtfs/        Static feed download/cache + flat-array GTFS index
  realtime/    GTFS-RT protobuf decoder, on-demand realtime sources
  planner/     Multimodal RAPTOR over all selected providers
  push.rs      Web Push (VAPID, aes128gcm) watches: departures, stops, disruptions
  http/        API routes + static/PWA server (gzip, ETag)
server/tests   Integration tests (feed parsing, realtime merge, planner, HTTP API)
web/
  js/core      dom, i18n, store, api, live polling, location, format
  js/ui        map (MapLibre), bottom sheet, shared components
  js/views     city/SAD, trains, planner, stop, trip, line(s), disruptions, settings, onboarding
  sw.js        offline shell + API cache with staleness header
```

Data flow: the browser only talks to this server. Static GTFS is loaded per provider on first use and released when idle. GTFS-RT feeds are fetched only while clients ask for them and dropped after `REALTIME_IDLE_SEC`. Client polling pauses when the tab is hidden and adapts to the server's `Refresh` hint.

Data status shown in the UI:
- **live**: a GTFS-RT prediction or a GPS vehicle position.
- **estimated**: a position interpolated from the schedule, plus the realtime delay when known. Drawn with a dashed outline.
- **scheduled**: timetable only.

Motion between live updates (`web/js/core/predict.js`, Settings → Map → Smooth vehicle motion, off by default): a live vehicle is snapped to its trip shape (fetched once with `/api/trips/<provider>/<trip>?static=1`, which never touches realtime sources). Between GPS fixes it advances along the shape at a cruising speed blended from its own fixes while moving (time standing is excluded), the speed needed to reach the next stop at its current delay, and a learned per-street speed map (60 m cells per direction, built from observed fixes and kept in local storage). Speeds are measured only between stops. It brakes into every stop, dwells there and accelerates out; a vehicle reported at a stop waits there until new data shows it leaving (20 s at most), a vehicle standing elsewhere waits a traffic-light pause, and nothing runs more than 45 s past its last fix. The parameters in `CFG` were tuned on recorded Žilina fixes and checked on a separate recording. Each new fix pulls the drawn position to the real one with a short glide. Vehicles off their shape (detours) are drawn at their raw position.

## Adding a provider

Add a `ProviderDef` in `server/src/providers.rs`:

```rust
ProviderDef {
	id: s("dpb"), name: s("…"), short: s("DPB"), category: "city", // or "regional" / "rail"
	cities: list(&["bratislava"]), regions: list(&["BA"]), color: s("#e2001a"),
	static_urls: static_from_env("DPB", &["https://…/gtfs.zip"]),
	rt: realtime_from_env("DPB", Some("…/TripUpdates"), Some("…/VehiclePositions"), None),
	..Default::default()
}
```

Capabilities are derived from the configured sources. A non-GTFS API needs its own adapter that fills the same response types (`DepartureDto`, `TripDto`, `VehicleDto`, …).

## Environment

| Variable | Purpose |
|---|---|
| `PORT`, `HOST`, `DATA_DIR` | Server settings and the cache folder (GTFS zips, VAPID keys, push subscriptions) |
| `<ID>_GTFS_URL` | Static GTFS URL(s) or local paths, comma-separated. `<ID>` is the provider id uppercased with `_` for other characters (e.g. `DPMZ`, `SAD_ZILINA_AS`) |
| `<ID>_RT_TRIP_UPDATES`, `<ID>_RT_VEHICLE_POSITIONS`, `<ID>_RT_ALERTS` | GTFS-RT URLs. `0` disables |
| `<ID>_RT_HEADERS` | JSON of request headers (e.g. API keys) for that provider's realtime feeds. Server-side only, never sent to the browser |
| `MAP_STYLE_LIGHT`, `MAP_STYLE_DARK` | MapLibre style URLs |
| `PRELOAD` | Provider ids to load at startup |
| `VAPID_SUBJECT` | Contact for Web Push |
| `WEB_DIR` | Folder with the web app (default: the `web` folder found next to the binary or working directory) |
| `STATIC_REFRESH_SEC`, `PROVIDER_IDLE_SEC`, `REALTIME_IDLE_SEC` | Timetable re-check interval (6 h), memory release after idle (30 min), realtime release after idle (90 s) |

## Performance

Measured on Windows with the real feeds (ZSSK, SAD Žilina, DPB), same machine, Node 24 vs the Rust release build:

| | Node | Rust |
|---|---|---|
| Memory at start | 56 MB | 8 MB |
| Memory with 3 feeds loaded | 261 MB | 55 MB |
| First load: trains / SAD Žilina / Bratislava | 97 / 306 / 956 ms | 31 / 157 / 281 ms |
| First plan Bratislava → Žilina | 389 ms | 283 ms |
| Departures / nearby with departures / search | 0.9 / 3.1 / 1.6 ms | 0.6 / 0.9 / 0.6 ms |
| Estimated vehicles (Bratislava center) | 9.9 ms | 3.2 ms |

## Data sources

| Provider | Static | Realtime | Status |
|---|---|---|---|
| ZSSK (rail) | Official ŽSR GTFS from data.slovensko.sk (download link resolved through the catalog's search API, as Transitous does), with the transiq mirror as a second candidate; the one that covers today is used | Community GTFS-RT (jbb.ghsq.de, used by Transitous), derived from ŽSR train-position pages. Matched by train number + date, because trip ids differ between timetable exports | Official static, unofficial live |
| DPB Bratislava | Official GTFS, CC BY 4.0 (ArcGIS open data) | none public | Schedule only |
| DPMP Prešov | GTFS (transiq mirror) | none | Schedule only |
| SAD / ARRIVA operators | GTFS converted from cp.sk by transiq (transiq.xhyrom.dev) | none | Unofficial schedule |
| DPMŽ Žilina | Built from the public MyBus website (mybus.dpmz.sk): stop timetables, trip stop lists and shapes are turned into GTFS. Each timetable version is cached on disk and re-read at most every 3 days | Live GPS positions, delays and dispatcher notices from the same website, polled per line every 8 s, once for all users of the site, and only while someone is viewing Žilina. Matched by line + planned start time. Per-stop predicted departures (`GetNextDepartues`, `CNR_GetVehicleTimeTable`) are fetched for the stops and trips being viewed, at most every 10 s, matched to trips by MyBus trip id, and used by `predict()` everywhere; they expire after 90 s | Unofficial. Not an open API, may stop working. `DPMZ_GTFS_URL` / `DPMZ_RT_*` override it if DPMŽ publishes a feed |
| Traffic events (Slovak police) | n/a | Closures, accidents, slow traffic and floods from the police's public traffic map (portal.minv.sk, "Dopravné a krízové situácie"). The `Live` Durable Object reads them every 5 minutes while an app wants them and pushes them only when they changed (`{"Roads":true}` on `/up/ws`); `/up/traffic` is the cached fallback. Administrators add their own events, restyle or hide police ones, upload icons and move, rename or hide stops in Admin → Traffic & stops (`web/admin/places.js`); they are stored in the `Hub` (`marks`, `icons` tables, checked by `site/cloudflare/marks.js`) and merged into the same push. Stop fixes reach the engine through `Engine.set_stop_fixes` and are applied when a timetable is read. Events with only a point get their road stretch from the map tiles already on screen (road class from the D/R/I/II/III number in the text, length from its km range). Shown on the map and as a warning on planned trips that pass within 60 m | Unofficial, read from a public website; the documented police API needs a key from api-key@minv.sk |
| Trips abroad | n/a | The ŽSR GTFS and the Slovak bus timetables already contain the international trains and buses with their stops abroad. `/api/stops/abroad` lists the stations outside Slovakia (border test in `server/src/util/border.rs`); the planner groups them by country (`web/js/core/abroad.js`, `borders.js`). Borders: Slovakia © OpenStreetMap contributors (ODbL) and Czechia © ČÚZK (CC BY 4.0), both via geoBoundaries; the others Natural Earth (public domain) | Only Slovak timetables are loaded |
| DPMK Košice | none public | none public | **Blocked**: same via `DPMK_*` |

No endpoint that was not verified is used. The app never presents scheduled or estimated data as live.

Load on outside services: every feed is fetched by the server once and shared by all users. Static timetables are cached on disk, live feeds are polled only while someone is looking at that provider, and a provider nobody uses is never contacted. One server instance can serve any number of users without adding load upstream.

SMS tickets: providers can define an SMS ticket (`ticket` in `server/src/providers.rs`). The app shows the price and conditions and opens the phone's SMS app with the number and text filled in. The user sends it; the app never sends anything itself. DPMŽ: SMS to 1155, 1,10 €, 60 minutes (DPMŽ tariff from 1 October 2025).
