package sk.spoje.transit

import android.app.Activity
import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs
import kotlin.math.roundToLong

object SpojeWidgets {
	const val ACTION_TICK = "sk.spoje.transit.WIDGET_TICK"
	const val ACTION_LIVE = "sk.spoje.transit.WIDGET_LIVE"
	private const val SITE = "https://slovaktransit.xyz"
	private const val LIVE_MAX_AGE = 150L
	private var liveLines: Map<String, Long> = emptyMap()
	private var liveStops: Map<String, Long> = emptyMap()
	private var liveAtMs: Long = 0L

	private val kinds: List<Pair<Class<*>, String>> = listOf(
		DeparturesWidget::class.java to "departures",
		NextWidget::class.java to "next",
		FavoritesWidget::class.java to "favorites",
		BoardWidget::class.java to "board",
		TimetableWidget::class.java to "timetable",
	)

	// Widget styles: row layout and row height (dp) for each.
	private fun rowLayout(style: String): Int = when (style) {
		"board" -> R.layout.widget_row_board
		"bold" -> R.layout.widget_row_bold
		"compact" -> R.layout.widget_row_compact
		else -> R.layout.widget_row
	}

	private fun rowHeight(style: String): Int = when (style) {
		"board" -> 34
		"bold" -> 58
		"compact" -> 30
		else -> 42
	}

	private fun styleOf(config: JSONObject?, kind: String): String = config?.optString("Style")?.ifEmpty { null } ?: if (kind == "board") "board" else "standard"

	private class Palette(val bg: Int, val ink: Int, val ink2: Int, val line: Int, val sep: Int, val ok: Int, val bad: Int)

	private class Item(
		val line: String,
		val color: Int,
		val text: Int,
		val head: String,
		val info: String,
		val time: Long,
		val delay: Long,
		val live: Boolean,
		val cancelled: Boolean,
		val warn: Boolean,
		val route: String,
		val lineRoute: String,
		val fav: Boolean,
		val gone: Long,
		val liveUntil: Long,
	)

	fun dir(c: Context): File = File(c.dataDir, "widgets").apply { mkdirs() }

	@JvmStatic
	fun refreshAll(c: Context) {
		val ctx = c.applicationContext
		val m = AppWidgetManager.getInstance(ctx)
		readLive(ctx)
		var next = Long.MAX_VALUE
		for ((cls, kind) in kinds) {
			for (id in m.getAppWidgetIds(ComponentName(ctx, cls))) {
				try {
					roll(ctx, id)
				} catch (e: Exception) {
				}
				val t = try {
					render(ctx, m, id, kind)
				} catch (e: Exception) {
					Long.MAX_VALUE
				}
				if (t < next) next = t
			}
		}
		writeRegistry(ctx, IntArray(0))
		schedule(ctx, next)
		val (lines, stops) = wanted(ctx)
		scheduleLive(ctx, lines.isNotEmpty() || stops.isNotEmpty())
	}

	private fun minutes(hhmm: String): Int {
		val p = hhmm.trim().split(":")
		if (p.size < 2) return -1
		val h = p[0].trim().toIntOrNull() ?: return -1
		val m = p[1].trim().toIntOrNull() ?: return -1
		return (h * 60 + m) % 1440
	}

	private fun liveKey(m: String): String? {
		if (!m.startsWith("dpmz|")) return null
		val parts = m.split("|")
		if (parts.size < 3) return null
		val start = minutes(parts[2])
		return if (start < 0) null else "${parts[1].trim()}|$start"
	}

	private fun stopKey(m: String): String? {
		if (!m.startsWith("dpmz|")) return null
		val parts = m.split("|")
		if (parts.size < 5 || parts[3].isBlank() || parts[4].isBlank()) return null
		return "${parts[3].trim()}|${parts[4].trim()}"
	}

	private fun readLive(c: Context) {
		liveLines = emptyMap()
		liveStops = emptyMap()
		liveAtMs = 0L
		try {
			val o = JSONObject(File(dir(c), "live.json").readText())
			val at = o.optLong("At")
			if (System.currentTimeMillis() - at > LIVE_MAX_AGE * 1000 || at > System.currentTimeMillis() + 60_000) return
			liveAtMs = at
			val rows = o.optJSONObject("Rows") ?: JSONObject()
			liveLines = rows.keys().asSequence().associateWith { rows.optLong(it) }
			val stops = o.optJSONObject("Stops") ?: JSONObject()
			liveStops = stops.keys().asSequence().associateWith { stops.optLong(it) }
		} catch (e: Exception) {
		}
	}

	private fun collect(d: JSONObject?, out: MutableList<JSONObject>) {
		if (d == null) return
		d.optJSONArray("Items")?.let { a -> for (i in 0 until a.length()) a.optJSONObject(i)?.let { out.add(it) } }
		d.optJSONArray("Stops")?.let { a -> for (i in 0 until a.length()) collect(a.optJSONObject(i), out) }
		d.optJSONArray("Blocks")?.let { a -> for (i in 0 until a.length()) collect(a.optJSONObject(i), out) }
	}

	private fun wanted(c: Context): Pair<Set<String>, Set<String>> {
		val m = AppWidgetManager.getInstance(c)
		val now = System.currentTimeMillis() / 1000
		val lines = LinkedHashSet<String>()
		val stops = LinkedHashSet<String>()
		for ((cls, _) in kinds) {
			for (id in m.getAppWidgetIds(ComponentName(c, cls))) {
				val list = ArrayList<JSONObject>()
				collect(read(c, id)?.optJSONObject("Data"), list)
				for (o in list) {
					val s = o.optLong("S")
					if (s !in (now - 900)..(now + 5400)) continue
					val mk = o.optString("M")
					liveKey(mk)?.let { lines.add(it.substringBefore("|")) }
					stopKey(mk)?.let { stops.add(it.substringBefore("|")) }
				}
			}
		}
		return lines to stops
	}

	private fun scheduleLive(c: Context, on: Boolean) {
		val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
		val pi = PendingIntent.getBroadcast(c, 7002, Intent(c, DeparturesWidget::class.java).setAction(ACTION_LIVE), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
		am.cancel(pi)
		// RTC (not RTC_WAKEUP): live times refresh while the screen is on (every 30–90 s, from the
		// "Widget updates" setting) and pause while it is off; the first alarm after the screen turns
		// on fires at once.
		if (on) {
			val every = liveEvery(c) * 1000L
			am.setWindow(AlarmManager.RTC, System.currentTimeMillis() + every, every / 3, pi)
		}
	}

	private fun liveEvery(c: Context): Long {
		val m = AppWidgetManager.getInstance(c)
		var every = Long.MAX_VALUE
		for ((cls, _) in kinds) for (id in m.getAppWidgetIds(ComponentName(c, cls))) {
			val v = read(c, id)?.optJSONObject("Data")?.optLong("LiveEvery", 45L) ?: 45L
			every = minOf(every, v)
		}
		return if (every == Long.MAX_VALUE) 45L else every.coerceIn(20L, 180L)
	}

	private fun unescape(s: String): String = s.replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")

	private fun fetch(url: String): Pair<String, Long>? = try {
		val conn = java.net.URL(url).openConnection() as java.net.HttpURLConnection
		conn.connectTimeout = 8000
		conn.readTimeout = 8000
		conn.setRequestProperty("Accept", "*/*")
		val body = if (conn.responseCode == 200) conn.inputStream.bufferedReader().use { it.readText() } else null
		val age = conn.getHeaderField("age")?.trim()?.toLongOrNull()?.coerceIn(0L, 60L) ?: 0L
		conn.disconnect()
		body?.let { it to age }
	} catch (e: Exception) {
		null
	}

	private fun attr(tag: String, name: String): String? {
		val key = " $name=\""
		val a = tag.indexOf(key)
		if (a < 0) return null
		val start = a + key.length
		val b = tag.indexOf('"', start)
		if (b < 0) return null
		return tag.substring(start, b).trim()
	}

	fun kick(c: Context, pending: android.content.BroadcastReceiver.PendingResult) {
		val app = c.applicationContext
		Thread {
			try {
				fetchLive(app)
				refreshAll(app)
			} catch (e: Exception) {
			} finally {
				pending.finish()
			}
		}.start()
	}

	fun fetchLive(c: Context) {
		val (lines, stops) = wanted(c)
		if (lines.isEmpty() && stops.isEmpty()) return
		val rows = JSONObject()
		val preds = JSONObject()
		for (stop in stops.take(6)) {
			val (body, age) = fetch("$SITE/up/mybus/Home/GetNextDepartues?busStopId=${java.net.URLEncoder.encode(stop, "UTF-8")}") ?: continue
			if (!body.contains("<Departures")) continue
			val at = System.currentTimeMillis() / 1000 - age
			for (part in body.split("<D ").drop(1)) {
				val tag = " " + part.substringBefore("/>")
				val vehicle = attr(tag, "n") ?: continue
				if (vehicle.isEmpty() || vehicle == "0") continue
				val trip = attr(tag, "iks") ?: continue
				val secs = attr(tag, "vr")?.toLongOrNull() ?: continue
				preds.put("$stop|$trip", at + secs)
			}
		}
		for (line in lines.take(8)) {
			val body = fetch("$SITE/up/mybus/Home/CNR_GetVehicles?r=${java.net.URLEncoder.encode(line, "UTF-8")}&d=&nb=&krs=")?.first ?: continue
			var rest = body
			while (true) {
				val a = rest.indexOf("<p>")
				if (a < 0) break
				val b = rest.indexOf("</p>", a)
				if (b < 0) break
				val raw = unescape(rest.substring(a + 3, b))
				rest = rest.substring(b + 4)
				val d = try {
					JSONArray(raw)
				} catch (e: Exception) {
					continue
				}
				if (d.length() < 27) continue
				val state = d.optInt(15)
				val running = (state == 1 || state == 2) && d.optString(2).isNotBlank() && d.optString(16).isNotBlank()
				val layover = state in listOf(3, 6, 7, 10) && d.optString(19).isNotBlank() && d.optString(18).isNotBlank()
				val ln: String
				val start: String
				val delay: Long
				if (running) {
					ln = d.optString(2).trim()
					start = d.optString(16)
					delay = -d.optLong(13)
				} else if (layover) {
					ln = d.optString(19).trim()
					start = d.optString(18)
					delay = maxOf(0L, -d.optLong(22))
				} else {
					continue
				}
				val mins = minutes(start)
				if (mins >= 0) rows.put("$ln|$mins", delay)
			}
		}
		if (rows.length() == 0 && preds.length() == 0) return
		val o = JSONObject().put("At", System.currentTimeMillis()).put("Rows", rows).put("Stops", preds)
		val tmp = File(dir(c), "live.tmp")
		tmp.writeText(o.toString())
		tmp.renameTo(File(dir(c), "live.json"))
	}

	fun writeRegistry(c: Context, removed: IntArray) {
		val m = AppWidgetManager.getInstance(c)
		val arr = JSONArray()
		for ((cls, kind) in kinds) {
			for (id in m.getAppWidgetIds(ComponentName(c, cls))) {
				if (removed.contains(id)) continue
				arr.put(JSONObject().put("Id", id).put("Kind", kind))
			}
		}
		val f = File(dir(c), "registry.json")
		val tmp = File(dir(c), "registry.tmp")
		tmp.writeText(arr.toString())
		tmp.renameTo(f)
	}

	private fun schedule(c: Context, atMs: Long) {
		val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
		val pi = PendingIntent.getBroadcast(c, 7001, Intent(c, DeparturesWidget::class.java).setAction(ACTION_TICK), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
		am.cancel(pi)
		if (atMs == Long.MAX_VALUE) return
		val at = maxOf(atMs, System.currentTimeMillis() + 5_000)
		try {
			if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) am.setExact(AlarmManager.RTC, at, pi)
			else am.setWindow(AlarmManager.RTC, at, 60_000, pi)
		} catch (e: SecurityException) {
			am.set(AlarmManager.RTC, at, pi)
		}
	}

	private fun pick(d: JSONObject?): JSONObject? {
		val blocks = d?.optJSONArray("Blocks") ?: return d
		val hour = java.util.Calendar.getInstance(TimeZone.getTimeZone("Europe/Bratislava")).get(java.util.Calendar.HOUR_OF_DAY)
		for (i in 0 until blocks.length()) {
			val b = blocks.optJSONObject(i) ?: continue
			val from = b.optInt("From", 0)
			val to = b.optInt("To", 24)
			val inside = if (from <= to) hour in from until to else (hour >= from || hour < to)
			if (inside) return b
		}
		return blocks.optJSONObject(0)
	}

	private fun read(c: Context, id: Int): JSONObject? = try {
		JSONObject(File(dir(c), "$id.json").readText())
	} catch (e: Exception) {
		null
	}

	private fun dayName(at: Long): String = SimpleDateFormat("yyyyMMdd", Locale.US).apply { timeZone = TimeZone.getTimeZone("Europe/Bratislava") }.format(Date(at * 1000))

	private fun day(c: Context, id: Int, at: Long): JSONObject? = try {
		JSONObject(File(dir(c), "$id.day-${dayName(at)}.json").readText())
	} catch (e: Exception) {
		null
	}

	// Departures from now on, at least six hours and forty rows of them, with the live times the app
	// already knows kept.
	private fun window(old: JSONArray?, parts: List<JSONArray?>, now: Long): JSONArray {
		val known = HashMap<String, JSONObject>()
		if (old != null) for (i in 0 until old.length()) old.optJSONObject(i)?.let { known["${it.optLong("S")}|${it.optString("L")}|${it.optString("R")}"] = it }
		val out = JSONArray()
		for (p in parts) {
			if (p == null) continue
			for (i in 0 until p.length()) {
				val o = p.optJSONObject(i) ?: continue
				val s = o.optLong("S")
				if (s < now - 1800) continue
				if (s > now + 6 * 3600 && out.length() >= 40) return out
				out.put(known["$s|${o.optString("L")}|${o.optString("R")}"] ?: o)
			}
		}
		return out
	}

	// Once an hour a widget takes its next hours from the days the app has stored, so it never runs out
	// while the app stays closed.
	private fun roll(c: Context, id: Int) {
		val now = System.currentTimeMillis() / 1000
		val file = read(c, id) ?: return
		val data = file.optJSONObject("Data") ?: return
		val hour = now / 3600
		val saved = file.optLong("SavedAt") / 1000
		if (file.optLong("Rolled") == hour || now - saved < 1800) return
		val today = day(c, id, now) ?: return
		val next = day(c, id, now + 86400)
		// Night trips belong to the day before.
		val early = java.util.Calendar.getInstance(TimeZone.getTimeZone("Europe/Bratislava")).get(java.util.Calendar.HOUR_OF_DAY) < 4
		val before = if (early) day(c, id, now - 86400) else null
		fun merge(target: JSONObject, pick: (JSONObject) -> JSONObject?) {
			val parts = listOf(before, today, next).map { it?.let(pick)?.optJSONArray("Items") }
			if (parts.any { it != null }) target.put("Items", window(target.optJSONArray("Items"), parts, now))
		}
		val stops = data.optJSONArray("Stops")
		if (today.has("Hours")) {
			val hours = JSONArray()
			today.optJSONArray("Hours")?.let { a -> for (i in 0 until a.length()) hours.put(a.optJSONObject(i)) }
			next?.optJSONArray("Hours")?.let { a -> for (i in 0 until a.length()) a.optJSONObject(i)?.let { hours.put(JSONObject(it.toString()).put("D", 1)) } }
			data.put("Hours", hours)
		} else if (stops != null) {
			for (i in 0 until stops.length()) stops.optJSONObject(i)?.let { s -> merge(s) { it.optJSONArray("Stops")?.optJSONObject(i) } }
		} else {
			merge(data) { it }
		}
		file.put("Rolled", hour).put("RolledAt", now * 1000)
		val tmp = File(dir(c), "$id.roll")
		tmp.writeText(file.toString())
		tmp.renameTo(File(dir(c), "$id.json"))
	}

	private fun palette(c: Context, config: JSONObject?, style: String = "standard"): Palette {
		val opacity = (config?.optInt("Opacity", 100) ?: 100).coerceIn(0, 100)
		val alpha = (opacity * 255) / 100
		// The departure board is always dark with amber text, like the boards at stations.
		if (style == "board") {
			val amber = Color.rgb(255, 176, 0)
			return Palette(Color.argb(alpha, 12, 12, 12), amber, Color.rgb(196, 132, 0), amber, Color.rgb(58, 46, 16), Color.rgb(60, 207, 122), Color.rgb(255, 90, 60))
		}
		val system = (c.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
		val night = when (config?.optString("Theme", "auto")) {
			"dark" -> true
			"light" -> false
			else -> system
		}
		// The app sends the colors of its theme; without them the widget uses the app's own light or dark colors.
		val look = config?.optJSONObject("Look")?.optJSONObject(if (night) "Dark" else "Light")
		fun of(key: String, dark: String, light: String) = color(look?.optString(key), Color.parseColor(if (night) dark else light))
		val bg = of("Bg", "#000000", "#FFFFFF")
		return Palette(
			Color.argb(alpha, Color.red(bg), Color.green(bg), Color.blue(bg)),
			of("Ink", "#F5F5F5", "#171B24"),
			of("Ink2", "#A8A8A8", "#687080"),
			of("Acc", "#4A9BFF", "#1769E8"),
			of("Line", "#262626", "#E5E7EB"),
			of("Ok", "#3CCF7A", "#127040"),
			of("Bad", "#FF6B7C", "#C83245"),
		)
	}

	private fun color(s: String?, fallback: Int): Int = try {
		if (s.isNullOrEmpty()) fallback else Color.parseColor(s)
	} catch (e: Exception) {
		fallback
	}

	private fun clock(config: JSONObject?): SimpleDateFormat {
		val f = if (config?.optString("Clock") == "12") SimpleDateFormat("h:mm a", Locale.US) else SimpleDateFormat("H:mm", Locale.getDefault())
		f.timeZone = TimeZone.getTimeZone("Europe/Bratislava")
		return f
	}

	private fun countdown(c: Context, at: Long, now: Long): String {
		val r = maxOf(0L, at - now)
		return when {
			r >= 3600 -> c.getString(R.string.w_hm, (r / 3600).toInt(), ((r % 3600) / 60).toInt())
			r >= 60 -> c.getString(R.string.w_min, (r / 60).toInt())
			else -> c.getString(R.string.w_lt_min)
		}
	}

	private fun nextChange(it: Item, now: Long): Long {
		val r = it.time - now
		var n = if (r >= 60) it.time - 60 * (r / 60) + 1 else it.gone + 1
		if (it.live && it.liveUntil > now) n = minOf(n, it.liveUntil + 1)
		return n
	}

	private fun items(arr: JSONArray?, fresh: Boolean, now: Long, skew: Long, accent: Int): List<Item> {
		if (arr == null) return emptyList()
		val out = ArrayList<Item>()
		val ownAt = liveAtMs / 1000 + skew
		for (i in 0 until arr.length()) {
			val o = arr.optJSONObject(i) ?: continue
			val s = o.optLong("S")
			val mk = o.optString("M")
			val stopPred = stopKey(mk)?.let { liveStops[it] }?.let { it + skew }?.takeIf { abs(it - s) < 3600 }
			val own = liveKey(mk)?.let { liveLines[it] }
			val e = o.optLong("E")
			val a = o.optLong("A")
			val appLive = o.optInt("Live") == 1 && e > 0 && (if (a > 0) now - a <= LIVE_MAX_AGE else fresh)
			var t = s
			var live = false
			var validUntil = 0L
			when {
				stopPred != null -> {
					t = stopPred
					live = true
					validUntil = ownAt + LIVE_MAX_AGE
				}
				own != null -> {
					t = s + own
					live = true
					validUntil = ownAt + LIVE_MAX_AGE
				}
				appLive -> {
					t = e
					live = true
					validUntil = if (a > 0) a + LIVE_MAX_AGE else now + 60
				}
			}
			val cancelled = o.optInt("X") == 1
			val gone = if (live) maxOf(t + 60, s + 30) else t + 30
			if (now > gone) continue
			val delay = if (live) ((t - s) / 60.0).roundToLong() else 0L
			out.add(Item(o.optString("L"), color(o.optString("C"), accent), color(o.optString("T"), Color.WHITE), o.optString("H"), o.optString("P"), t, delay, live, cancelled, o.optInt("W") == 1, o.optString("R"), o.optString("B"), o.optInt("F") == 1, gone, validUntil))
		}
		out.sortBy { it.time }
		return out
	}

	private fun action(c: Context, code: Int, extras: Intent.() -> Unit): PendingIntent {
		val i = Intent(c, WidgetAction::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
		i.extras()
		return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
	}

	private fun open(c: Context, code: Int, route: String) = action(c, code) { putExtra("open", route) }

	private fun edit(c: Context, id: Int) = action(c, id * 1000 + 999) { putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id) }

	private fun refresh(c: Context, id: Int) = action(c, id * 1000 + 998) { putExtra("refresh", true) }

	private fun liveRefresh(c: Context, id: Int): PendingIntent = PendingIntent.getBroadcast(c, id * 1000 + 996, Intent(c, DeparturesWidget::class.java).setAction(ACTION_LIVE), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

	private fun statusText(c: Context, it: Item, showDelay: Boolean): String = when {
		it.cancelled -> c.getString(R.string.w_cancelled)
		it.live && showDelay -> if (it.delay > 0) "+${it.delay} min" else if (it.delay < 0) "${it.delay} min" else c.getString(R.string.w_on_time)
		it.live -> ""
		else -> c.getString(R.string.w_scheduled)
	}

	private fun statusColor(it: Item, p: Palette): Int = when {
		it.cancelled || it.warn -> p.bad
		it.live && it.delay >= 3 -> p.bad
		it.live -> p.ok
		else -> p.ink2
	}

	private fun row(c: Context, it: Item, p: Palette, fmt: SimpleDateFormat, mode: String, now: Long, compact: Boolean, showInfo: Boolean, showDelay: Boolean, style: String = "standard", first: Boolean = false): RemoteViews {
		val board = style == "board"
		val r = RemoteViews(c.packageName, rowLayout(style))
		r.setTextViewText(R.id.badge, it.line)
		r.setTextColor(R.id.badge, if (board) p.ink else it.text)
		r.setInt(R.id.badge_bg, "setColorFilter", if (board) Color.rgb(40, 32, 12) else it.color)
		r.setTextViewText(R.id.head, if (it.fav) "★ ${it.head}" else it.head)
		r.setTextColor(R.id.head, p.ink)
		if (it.fav) r.setInt(R.id.row, "setBackgroundResource", R.drawable.widget_fav_bg)
		val info = ArrayList<String>()
		statusText(c, it, showDelay).takeIf { s -> s.isNotEmpty() }?.let { s -> info.add(s) }
		if (it.info.isNotEmpty() && !compact && showInfo && style != "compact" && !board) info.add(it.info)
		r.setTextViewText(R.id.info, info.joinToString(" · "))
		r.setTextColor(R.id.info, statusColor(it, p))
		r.setViewVisibility(R.id.info, if (info.isEmpty()) View.GONE else View.VISIBLE)
		r.setViewVisibility(R.id.dot, if (it.live && !it.cancelled) View.VISIBLE else View.GONE)
		r.setInt(R.id.dot, "setColorFilter", p.ok)
		r.setInt(R.id.sep, "setColorFilter", p.sep)
		r.setViewVisibility(R.id.sep, if (first) View.INVISIBLE else View.VISIBLE)
		// A trip with a traffic event somewhere on its whole way: a warning sign by the time, and the time in red.
		val risk = it.warn && !it.cancelled
		val sign = if (risk) "\u26A0\uFE0E " else ""
		r.setTextViewText(R.id.clock, (if (mode != "countdown") sign else "") + fmt.format(Date(it.time * 1000)))
		r.setTextColor(R.id.clock, if (it.cancelled) p.ink2 else if (risk) p.bad else p.ink)
		r.setTextViewText(R.id.cd, if (it.cancelled) "—" else (if (mode == "countdown") sign else "") + countdown(c, it.time, now))
		r.setTextColor(R.id.cd, when {
			it.cancelled -> p.ink2
			risk -> p.bad
			board -> if (it.live && it.delay >= 3) p.bad else p.ink
			style == "bold" -> if (it.live && it.delay >= 3) p.bad else if (it.live) p.ok else p.ink
			it.live -> p.ok
			else -> p.ink2
		})
		r.setViewVisibility(R.id.clock, if (mode == "countdown") View.GONE else View.VISIBLE)
		r.setViewVisibility(R.id.cd, if (mode == "clock") View.GONE else View.VISIBLE)
		return r
	}

	private fun firstItems(data: JSONObject?): Pair<JSONArray?, String> {
		if (data == null) return null to ""
		data.optJSONArray("Items")?.let { return it to "" }
		val first = data.optJSONArray("Stops")?.optJSONObject(0) ?: return null to ""
		return first.optJSONArray("Items") to first.optString("Title")
	}

	private fun render(c: Context, m: AppWidgetManager, id: Int, kind: String): Long {
		val file = read(c, id)
		val config = file?.optJSONObject("Config")
		val root = file?.optJSONObject("Data")
		val data = pick(root)
		val skew = root?.optLong("Skew", 0L) ?: 0L
		var layout = data?.optString("Layout")?.ifEmpty { null } ?: when (kind) {
			"next" -> "big"
			"favorites" -> "groups"
			"timetable" -> "grid"
			else -> "list"
		}
		val style = styleOf(config, kind)
		val p = palette(c, config, style)
		val now = System.currentTimeMillis() / 1000 + skew
		val saved = file?.optLong("SavedAt") ?: 0L
		val fresh = System.currentTimeMillis() - saved < 10 * 60_000
		val fmt = clock(config)
		val mode = config?.optString("Time", "both") ?: "both"
		val showInfo = config?.optBoolean("ShowInfo", true) ?: true
		val showDelay = config?.optBoolean("ShowDelay", true) ?: true
		val maxRows = config?.optInt("MaxRows", 0) ?: 0
		val opts: Bundle = m.getAppWidgetOptions(id)
		val height = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 180)
		val width = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250)
		val compact = width < 200
		if ((layout == "list" || layout == "groups") && height in 1..109 && style != "compact" && style != "board") layout = "big"
		else if (layout == "big" && height >= 170 && data?.optJSONArray("Items") != null) layout = "list"
		var next = Long.MAX_VALUE

		if (layout == "big") {
			val v = RemoteViews(c.packageName, R.layout.widget_next)
			v.setInt(R.id.bg, "setColorFilter", p.bg or -0x1000000)
			v.setInt(R.id.bg, "setImageAlpha", Color.alpha(p.bg))
			v.setInt(R.id.edit, "setColorFilter", p.ink2)
			v.setInt(R.id.logo, "setColorFilter", p.line)
			v.setOnClickPendingIntent(R.id.edit, edit(c, id))
			val (arr, groupTitle) = firstItems(data)
			val list = items(arr, fresh, now, skew, p.line)
			val title = data?.optString("Title")?.ifEmpty { null } ?: groupTitle.ifEmpty { null } ?: c.getString(R.string.w_setup)
			v.setTextViewText(R.id.title, title)
			v.setTextColor(R.id.title, p.ink2)
			if (list.isEmpty()) {
				v.setViewVisibility(R.id.main, View.GONE)
				v.setViewVisibility(R.id.empty, View.VISIBLE)
				v.setTextViewText(R.id.empty, if (data == null) c.getString(R.string.w_setup) else data.optString("Empty").ifEmpty { c.getString(R.string.w_none) })
				v.setTextColor(R.id.empty, p.ink2)
				v.setOnClickPendingIntent(R.id.root, if (data == null) edit(c, id) else refresh(c, id))
			} else {
				val it = list[0]
				next = nextChange(it, now)
				list.getOrNull(1)?.let { n -> next = minOf(next, n.gone + 1) }
				v.setViewVisibility(R.id.main, View.VISIBLE)
				v.setViewVisibility(R.id.empty, View.GONE)
				v.setTextViewText(R.id.badge, it.line)
				v.setTextColor(R.id.badge, it.text)
				v.setInt(R.id.badge_bg, "setColorFilter", it.color)
				v.setTextViewText(R.id.head, if (it.fav) "★ ${it.head}" else it.head)
				v.setTextColor(R.id.head, p.ink)
				val risk = it.warn && !it.cancelled
				v.setTextViewText(R.id.cd, if (it.cancelled) "—" else (if (risk) "\u26A0\uFE0E " else "") + countdown(c, it.time, now))
				v.setTextColor(R.id.cd, if (it.cancelled || risk || (it.live && it.delay >= 3)) p.bad else if (it.live) p.ok else p.ink)
				v.setViewVisibility(R.id.dot, if (it.live && !it.cancelled) View.VISIBLE else View.GONE)
				v.setInt(R.id.dot, "setColorFilter", p.ok)
				val sub = ArrayList<String>()
				sub.add(fmt.format(Date(it.time * 1000)))
				statusText(c, it, showDelay).takeIf { s -> s.isNotEmpty() }?.let { s -> sub.add(s) }
				val later = list.drop(1).take(3)
				if (later.isNotEmpty() && width >= 150) sub.add(c.getString(R.string.w_then, later.joinToString(", ") { x -> fmt.format(Date(x.time * 1000)) }))
				v.setTextViewText(R.id.sub, sub.joinToString(" · "))
				v.setTextColor(R.id.sub, if (it.warn || it.cancelled) p.bad else p.ink2)
				v.setOnClickPendingIntent(R.id.root, open(c, id * 1000, it.route.ifEmpty { data?.optString("Route") ?: "" }))
				if (it.lineRoute.isNotEmpty()) v.setOnClickPendingIntent(R.id.badge_box, open(c, id * 1000 + 990, it.lineRoute))
			}
			m.updateAppWidget(id, v)
			return if (next == Long.MAX_VALUE) next else (next - skew) * 1000
		}

		val v = RemoteViews(c.packageName, R.layout.widget_list)
		v.setInt(R.id.bg, "setColorFilter", p.bg or -0x1000000)
		v.setInt(R.id.bg, "setImageAlpha", Color.alpha(p.bg))
		v.setInt(R.id.edit, "setColorFilter", p.ink2)
		v.setInt(R.id.refresh, "setColorFilter", p.ink2)
		v.setInt(R.id.logo, "setColorFilter", p.line)
		v.setOnClickPendingIntent(R.id.edit, edit(c, id))
		v.setOnClickPendingIntent(R.id.refresh, liveRefresh(c, id))
		v.removeAllViews(R.id.rows)
		var rows = ((height - 52) / rowHeight(style)).coerceIn(1, 18)
		if (maxRows > 0) rows = minOf(rows, maxRows)
		val title = data?.optString("Title")?.ifEmpty { null } ?: c.getString(if (layout == "groups") R.string.w_favorites else R.string.w_departures)
		v.setTextViewText(R.id.title, title)
		v.setTextColor(R.id.title, p.ink)
		val liveShown = liveAtMs > 0 && liveAtMs > saved
		val updatedAt = maxOf(saved, file?.optLong("RolledAt") ?: 0L, if (liveShown) liveAtMs else 0L)
		val updated = if (updatedAt > 0) c.getString(if ((fresh || liveShown) && layout != "grid") R.string.w_live_at else R.string.w_timetable_at, fmt.format(Date(updatedAt + skew * 1000))) else ""
		val subText = listOf(data?.optString("Sub") ?: "", updated).filter { it.isNotEmpty() }.joinToString(" · ")
		v.setTextViewText(R.id.sub, subText)
		v.setTextColor(R.id.sub, p.ink2)
		v.setViewVisibility(R.id.sub, if (subText.isEmpty()) View.GONE else View.VISIBLE)
		v.setOnClickPendingIntent(R.id.head, open(c, id * 1000 + 997, data?.optString("Route") ?: ""))
		var used = 0
		var code = id * 1000
		fun addRow(it: Item) {
			next = minOf(next, nextChange(it, now))
			val r = row(c, it, p, fmt, mode, now, compact, showInfo, showDelay, style, used == 0)
			r.setOnClickPendingIntent(R.id.row, open(c, ++code, it.route))
			if (it.lineRoute.isNotEmpty()) r.setOnClickPendingIntent(R.id.badge_box, open(c, code + 400, it.lineRoute))
			v.addView(R.id.rows, r)
			used++
		}
		fun addText(o: JSONObject, highlight: Boolean) {
			val t = RemoteViews(c.packageName, R.layout.widget_text_row)
			t.setTextViewText(R.id.text_title, o.optString("T"))
			t.setTextColor(R.id.text_title, if (highlight) p.line else p.ink)
			t.setTextViewText(R.id.text_body, o.optString("B"))
			t.setTextColor(R.id.text_body, p.ink2)
			t.setViewVisibility(R.id.text_body, if (o.optString("B").isEmpty()) View.GONE else View.VISIBLE)
			t.setOnClickPendingIntent(R.id.text_row, open(c, ++code, o.optString("R")))
			v.addView(R.id.rows, t)
			used++
		}
		if (layout == "grid") {
			// Timetable: one row per hour, the minutes of each departure in it.
			val hours = data?.optJSONArray("Hours")
			val max = ((height - 52) / 40).coerceIn(1, 12)
			val nowHour = SimpleDateFormat("HH", Locale.US).apply { timeZone = TimeZone.getTimeZone("Europe/Bratislava") }.format(Date(now * 1000))
			var started = false
			if (hours != null) {
				for (i in 0 until hours.length()) {
					if (used >= max) break
					val o = hours.optJSONObject(i) ?: continue
					val h = o.optString("H")
					if (!started && o.optInt("D") == 0 && h < nowHour) continue
					started = true
					val t = RemoteViews(c.packageName, R.layout.widget_tt_row)
					t.setTextViewText(R.id.tt_hour, h)
					t.setTextColor(R.id.tt_hour, if (o.optInt("D") == 0 && h == nowHour) p.line else p.ink)
					t.setInt(R.id.sep, "setColorFilter", p.sep)
					t.setViewVisibility(R.id.sep, if (used == 0) View.INVISIBLE else View.VISIBLE)
					t.setTextViewText(R.id.tt_mins, o.optString("M"))
					t.setTextColor(R.id.tt_mins, if (o.optInt("D") == 1) p.ink2 else p.ink)
					t.setOnClickPendingIntent(R.id.tt_row, open(c, ++code, data?.optString("Route") ?: ""))
					v.addView(R.id.rows, t)
					used++
				}
			}
			// Redraw when the hour changes.
			val hourEnd = (now / 3600 + 1) * 3600
			next = minOf(next, hourEnd + 1)
		} else if (layout == "text") {
			val texts = data?.optJSONArray("Texts")
			val max = ((height - 52) / 48).coerceIn(1, 10)
			if (texts != null) {
				for (i in 0 until texts.length()) {
					if (used >= max) break
					val o = texts.optJSONObject(i) ?: continue
					addText(o, o.optInt("F") == 1)
				}
			}
		} else if (layout == "groups") {
			val stops = data?.optJSONArray("Stops")
			if (stops != null) {
				for (s in 0 until stops.length()) {
					if (used >= rows) break
					val st = stops.optJSONObject(s) ?: continue
					val t = RemoteViews(c.packageName, R.layout.widget_stop_title)
					t.setTextViewText(R.id.stop_title, st.optString("Title"))
					t.setTextColor(R.id.stop_title, p.line)
					t.setOnClickPendingIntent(R.id.stop_title, open(c, ++code, st.optString("Route")))
					v.addView(R.id.rows, t)
					used++
					val per = if (stops.length() == 1) rows else maxOf(1, minOf(3, (rows - stops.length()) / stops.length()))
					for (it in items(st.optJSONArray("Items"), fresh, now, skew, p.line).take(per)) {
						if (used >= rows) break
						addRow(it)
					}
				}
			}
		} else {
			// Like "Favorites coming" in the app: when none of the shown departures is a favorite,
			// the next favorite one takes the last row.
			val all = items(data?.optJSONArray("Items"), fresh, now, skew, p.line)
			var shown = all.take(rows)
			if (shown.isNotEmpty() && shown.none { it.fav }) all.drop(rows).firstOrNull { it.fav }?.let { f -> shown = shown.dropLast(1) + f }
			for (it in shown) addRow(it)
			val notes = data?.optJSONArray("Notes")
			if (notes != null && height >= 300) {
				for (i in 0 until notes.length()) {
					if (used >= rows) break
					notes.optJSONObject(i)?.let { addText(it, true) }
				}
			}
		}
		val emptyText = if (data == null) c.getString(R.string.w_setup) else if (used == 0) data.optString("Empty").ifEmpty { c.getString(R.string.w_none) } else ""
		v.setTextViewText(R.id.empty, emptyText)
		v.setTextColor(R.id.empty, p.ink2)
		v.setViewVisibility(R.id.empty, if (emptyText.isEmpty()) View.GONE else View.VISIBLE)
		v.setOnClickPendingIntent(R.id.empty, if (data == null) edit(c, id) else refresh(c, id))
		m.updateAppWidget(id, v)
		return if (next == Long.MAX_VALUE) next else (next - skew) * 1000
	}
}

open class SpojeWidgetProvider : AppWidgetProvider() {
	override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
		SpojeWidgets.refreshAll(context)
		SpojeWidgets.kick(context, goAsync())
	}

	override fun onAppWidgetOptionsChanged(context: Context, appWidgetManager: AppWidgetManager, appWidgetId: Int, newOptions: Bundle) {
		SpojeWidgets.refreshAll(context)
		SpojeWidgets.kick(context, goAsync())
	}

	override fun onDeleted(context: Context, appWidgetIds: IntArray) {
		for (id in appWidgetIds) SpojeWidgets.dir(context).listFiles { f -> f.name.startsWith("$id.") }?.forEach { it.delete() }
		SpojeWidgets.writeRegistry(context, appWidgetIds)
	}

	override fun onReceive(context: Context, intent: Intent) {
		super.onReceive(context, intent)
		when (intent.action) {
			SpojeWidgets.ACTION_TICK -> SpojeWidgets.refreshAll(context)
			SpojeWidgets.ACTION_LIVE -> SpojeWidgets.kick(context, goAsync())
			Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED -> {
				SpojeWidgets.refreshAll(context)
				SpojeWidgets.kick(context, goAsync())
			}
		}
	}
}

class DeparturesWidget : SpojeWidgetProvider()

class NextWidget : SpojeWidgetProvider()

class FavoritesWidget : SpojeWidgetProvider()

class BoardWidget : SpojeWidgetProvider()

class TimetableWidget : SpojeWidgetProvider()

class WidgetAction : Activity() {
	override fun onCreate(savedInstanceState: Bundle?) {
		super.onCreate(savedInstanceState)
		val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
		val pending = JSONObject()
		val route = intent.getStringExtra("open")
		when {
			route != null -> pending.put("Open", route)
			intent.getBooleanExtra("refresh", false) -> pending.put("Refresh", true)
			id != AppWidgetManager.INVALID_APPWIDGET_ID -> pending.put("Edit", id)
		}
		if (intent.action == AppWidgetManager.ACTION_APPWIDGET_CONFIGURE && id != AppWidgetManager.INVALID_APPWIDGET_ID) {
			setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id))
			SpojeWidgets.writeRegistry(this, IntArray(0))
		}
		if (pending.length() > 0) {
			val dir = SpojeWidgets.dir(this)
			val tmp = File(dir, "pending.tmp")
			tmp.writeText(pending.toString())
			tmp.renameTo(File(dir, "pending.json"))
		}
		startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
		finish()
	}
}
