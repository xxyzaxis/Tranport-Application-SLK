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

## Apps (Windows, Android, iOS)

`app/src-tauri` wraps the same web app and the Rust server into one native app with Tauri 2. The server runs inside the app and answers the web view through a private `spoje://` scheme, so no network port is opened. Web files are compiled into the binary. Timetables are cached in the app's data folder.

- Releases: push a `v*` tag. `.github/workflows/apps.yml` builds and attaches `Spoje-Windows.exe` (the installer people download), `Spoje-App-x64.exe` (the app, which the installer downloads from the latest release) and `Spoje-Android.apk`. iOS is compiled on every build; an installable iOS build needs an Apple Developer account and the `APPLE_DEVELOPMENT_TEAM` secret.
- Updates: every website build publishes `/app/manifest.json` (version, engine fingerprint, a checksum per interface file and the release notes). The apps compare it with their own files and download only changed files into an update folder, applied on request without a restart. When the engine fingerprint differs, Windows downloads `Spoje-App-x64.exe` for that version and swaps it in on restart; Android downloads the APK. `SPOJE_UPDATE_SITE` points a development build at another update server.
- Windows installer (`installer/`): a small Tauri program with its own screen. It follows the system light/dark theme, lets you choose the app icon and shows download progress. It downloads `Spoje-App-x64.exe` from the latest GitHub release into `%LOCALAPPDATA%\Programs\Spoje`, creates Start menu and desktop shortcuts and registers an uninstaller in Windows settings. No administrator rights needed. `SPOJE_SETUP_SOURCE` can point it at a local file or another URL for testing.
- Phone install page: `/install/` on the server has the same design. On Android it downloads the APK (with progress), on Windows the installer. The server fetches release files from GitHub once (`/download/<file>`, cached 6 h, only known file names). iPhone cannot install apps outside the App Store, so the page explains Add to Home Screen instead.
- Icons: `app/icons-src/*.svg`. Regenerate the installer icons with `npx tauri icon app/icons-src/<name>.svg -o <dir>` and copy `icon.ico` and `128x128@2x.png` to `installer/icons/<name>.ico` / `.png`.
- Local builds: `cargo build --release --manifest-path app/src-tauri/Cargo.toml` (app) and `--manifest-path installer/Cargo.toml` (installer). Both need the Microsoft C++ Build Tools; WebView2 ships with Windows 11.
- Android signing: the APK is signed with one permanent key stored in the repository secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_ALIAS`, so every new version installs over the previous one. Keep a backup of the keystore: if it is lost, users must uninstall before the next version.
- iOS: the workflow always compiles the app for iOS; an installable build needs an Apple Developer account and the `APPLE_DEVELOPMENT_TEAM` secret plus signing setup.
- Web Push notifications are not available inside the native apps (only in the browser/PWA).

## Website

The same server is the website: it serves the web app (`web/`) and its API on one port.

- Docker: `docker build -t spoje .` then `docker run -p 8080:8080 -v spoje-data:/data spoje`. Pushing a `v*` tag also publishes `ghcr.io/<owner>/<repo>` through `.github/workflows/web.yml`.
- Any host that runs a container or a Linux binary works (VPS, Render, Fly.io, Railway). Keep `/data` on a volume so timetables survive restarts. Put HTTPS in front (most hosts do this automatically); location and notifications need HTTPS.
- Without a server (Netlify): `npm run site -- <dir> --data` builds a static site in which the engine runs in the visitor's browser as WebAssembly (`engine/`, `site/worker.js`). Deploy `<dir>` (it contains `netlify.toml` and the edge function).
  - Timetables: the daily `data.yml` workflow publishes every feed to the `data` branch; the browser reads them from there, then from the operator's own open-data link, then from the few files bundled in `/data/` (DPMŽ is generated from MyBus and has no public file).
  - Live data: `site/netlify/edge-functions/up.ts` forwards only an allowlist of live endpoints and keeps each answer in Netlify's shared cache for 10 to 15 s, so upstream load does not grow with visitors.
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
| DPMŽ Žilina | Built from the public MyBus website (mybus.dpmz.sk): stop timetables, trip stop lists and shapes are turned into GTFS. Each timetable version is cached on disk and re-read at most every 3 days | Live GPS positions, delays and dispatcher notices from the same website, polled per line every 15 s and only while someone is viewing Žilina. Matched by line + planned start time | Unofficial. Not an open API, may stop working. `DPMZ_GTFS_URL` / `DPMZ_RT_*` override it if DPMŽ publishes a feed |
| DPMK Košice | none public | none public | **Blocked**: same via `DPMK_*` |

No endpoint that was not verified is used. The app never presents scheduled or estimated data as live.

Load on outside services: every feed is fetched by the server once and shared by all users. Static timetables are cached on disk, live feeds are polled only while someone is looking at that provider, and a provider nobody uses is never contacted. One server instance can serve any number of users without adding load upstream.

SMS tickets: providers can define an SMS ticket (`ticket` in `server/src/providers.rs`). The app shows the price and conditions and opens the phone's SMS app with the number and text filled in. The user sends it; the app never sends anything itself. DPMŽ: SMS to 1155, 1,10 €, 60 minutes (DPMŽ tariff from 1 October 2025).
