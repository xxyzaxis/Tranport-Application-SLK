# Changelog

## v2.2.2

### Improved
- One download per platform: `Spoje-Windows.exe` installs everything without downloading anything else, and `Spoje-Android.apk` is the only Android file.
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
