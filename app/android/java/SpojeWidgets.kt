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
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

object SpojeWidgets {
	const val ACTION_TICK = "sk.spoje.transit.WIDGET_TICK"
	const val ACTION_LIVE = "sk.spoje.transit.WIDGET_LIVE"
	private const val SITE = "https://slovaktransit.xyz"
	private var liveNow: Map<String, Long> = emptyMap()

	private val kinds: List<Pair<Class<*>, String>> = listOf(
		DeparturesWidget::class.java to "departures",
		NextWidget::class.java to "next",
		FavoritesWidget::class.java to "favorites",
	)

	private class Palette(val bg: Int, val ink: Int, val ink2: Int, val line: Int)

	private class Item(val line: String, val color: Int, val text: Int, val head: String, val info: String, val time: Long, val delay: Long, val live: Boolean, val route: String, val fav: Boolean)

	fun dir(c: Context): File = File(c.dataDir, "widgets").apply { mkdirs() }

	@JvmStatic
	fun refreshAll(c: Context) {
		val ctx = c.applicationContext
		val m = AppWidgetManager.getInstance(ctx)
		liveNow = readLive(ctx)
		var next = Long.MAX_VALUE
		for ((cls, kind) in kinds) {
			for (id in m.getAppWidgetIds(ComponentName(ctx, cls))) {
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
		scheduleLive(ctx, wanted(ctx).isNotEmpty())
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

	private fun readLive(c: Context): Map<String, Long> = try {
		val o = JSONObject(File(dir(c), "live.json").readText())
		if (System.currentTimeMillis() - o.optLong("At") > 180_000) emptyMap()
		else {
			val rows = o.optJSONObject("Rows") ?: JSONObject()
			rows.keys().asSequence().associateWith { rows.optLong(it) }
		}
	} catch (e: Exception) {
		emptyMap()
	}

	private fun collect(d: JSONObject?, out: MutableList<JSONObject>) {
		if (d == null) return
		d.optJSONArray("Items")?.let { a -> for (i in 0 until a.length()) a.optJSONObject(i)?.let { out.add(it) } }
		d.optJSONArray("Stops")?.let { a -> for (i in 0 until a.length()) collect(a.optJSONObject(i), out) }
		d.optJSONArray("Blocks")?.let { a -> for (i in 0 until a.length()) collect(a.optJSONObject(i), out) }
	}

	private fun wanted(c: Context): Set<String> {
		val m = AppWidgetManager.getInstance(c)
		val now = System.currentTimeMillis() / 1000
		val lines = HashSet<String>()
		for ((cls, _) in kinds) {
			for (id in m.getAppWidgetIds(ComponentName(c, cls))) {
				val list = ArrayList<JSONObject>()
				collect(read(c, id)?.optJSONObject("Data"), list)
				for (o in list) {
					val key = liveKey(o.optString("M")) ?: continue
					val s = o.optLong("S")
					if (s in (now - 900)..(now + 5400)) lines.add(key.substringBefore("|"))
				}
			}
		}
		return lines
	}

	private fun scheduleLive(c: Context, on: Boolean) {
		val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
		val pi = PendingIntent.getBroadcast(c, 7002, Intent(c, DeparturesWidget::class.java).setAction(ACTION_LIVE), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
		am.cancel(pi)
		if (on) am.set(AlarmManager.RTC, System.currentTimeMillis() + 30_000, pi)
	}

	private fun unescape(s: String): String = s.replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")

	private fun fetch(url: String): String? = try {
		val conn = java.net.URL(url).openConnection() as java.net.HttpURLConnection
		conn.connectTimeout = 8000
		conn.readTimeout = 8000
		conn.setRequestProperty("Accept", "*/*")
		val body = if (conn.responseCode == 200) conn.inputStream.bufferedReader().use { it.readText() } else null
		conn.disconnect()
		body
	} catch (e: Exception) {
		null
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
		val lines = wanted(c)
		if (lines.isEmpty()) return
		val rows = JSONObject()
		for (line in lines.take(8)) {
			val body = fetch("$SITE/up/mybus/Home/CNR_GetVehicles?r=${java.net.URLEncoder.encode(line, "UTF-8")}&d=&nb=&krs=") ?: continue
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
		val o = JSONObject().put("At", System.currentTimeMillis()).put("Rows", rows)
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

	private fun schedule(c: Context, at: Long) {
		val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
		val pi = PendingIntent.getBroadcast(c, 7001, Intent(c, DeparturesWidget::class.java).setAction(ACTION_TICK), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
		am.cancel(pi)
		if (at == Long.MAX_VALUE) return
		val now = System.currentTimeMillis()
		am.set(AlarmManager.RTC, maxOf(at * 1000 + 20_000, now + 60_000), pi)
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

	private fun palette(c: Context, config: JSONObject?): Palette {
		val mode = config?.optString("Theme", "auto") ?: "auto"
		val night = when (mode) {
			"dark" -> true
			"light" -> false
			else -> (c.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
		}
		val opacity = (config?.optInt("Opacity", 100) ?: 100).coerceIn(0, 100)
		val alpha = (opacity * 255) / 100
		return if (night) Palette(Color.argb(alpha, 28, 29, 34), Color.rgb(242, 242, 245), Color.rgb(160, 163, 173), Color.rgb(74, 155, 255))
		else Palette(Color.argb(alpha, 255, 255, 255), Color.rgb(20, 22, 27), Color.rgb(91, 96, 107), Color.rgb(10, 99, 209))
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

	private fun items(arr: JSONArray?, fresh: Boolean, now: Long, accent: Int): List<Item> {
		if (arr == null) return emptyList()
		val out = ArrayList<Item>()
		for (i in 0 until arr.length()) {
			val o = arr.optJSONObject(i) ?: continue
			val s = o.optLong("S")
			val own = liveKey(o.optString("M"))?.let { liveNow[it] }
			val e = if (own != null) s + own else o.optLong("E")
			val live = own != null || (fresh && o.optInt("Live") == 1 && e > 0)
			val t = if (live) e else s
			if (t < now - 30) continue
			out.add(Item(o.optString("L"), color(o.optString("C"), accent), color(o.optString("T"), Color.WHITE), o.optString("H"), o.optString("P"), t, if (live) (e - s) / 60 else 0, live, o.optString("R"), o.optInt("F") == 1))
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

	private fun row(c: Context, it: Item, p: Palette, fmt: SimpleDateFormat, mode: String, now: Long, compact: Boolean): RemoteViews {
		val r = RemoteViews(c.packageName, R.layout.widget_row)
		r.setTextViewText(R.id.badge, it.line)
		r.setTextColor(R.id.badge, it.text)
		r.setInt(R.id.badge_bg, "setColorFilter", it.color)
		r.setTextViewText(R.id.head, if (it.fav) "★ ${it.head}" else it.head)
		r.setTextColor(R.id.head, p.ink)
		if (it.fav) r.setInt(R.id.row, "setBackgroundResource", R.drawable.widget_fav_bg)
		val info = ArrayList<String>()
		if (it.live) info.add(if (it.delay > 0) "+${it.delay} min" else c.getString(R.string.w_on_time))
		if (it.info.isNotEmpty() && !compact) info.add(it.info)
		r.setTextViewText(R.id.info, info.joinToString(" · "))
		r.setTextColor(R.id.info, if (it.live && it.delay >= 3) Color.rgb(200, 36, 58) else if (it.live) Color.rgb(22, 163, 74) else p.ink2)
		r.setViewVisibility(R.id.info, if (info.isEmpty()) View.GONE else View.VISIBLE)
		r.setViewVisibility(R.id.dot, if (it.live) View.VISIBLE else View.GONE)
		r.setTextViewText(R.id.clock, fmt.format(Date(it.time * 1000)))
		r.setTextColor(R.id.clock, p.ink)
		r.setChronometer(R.id.cd, SystemClock.elapsedRealtime() + (it.time - now) * 1000, null, true)
		r.setChronometerCountDown(R.id.cd, true)
		r.setTextColor(R.id.cd, p.ink2)
		r.setViewVisibility(R.id.clock, if (mode == "countdown") View.GONE else View.VISIBLE)
		r.setViewVisibility(R.id.cd, if (mode == "clock") View.GONE else View.VISIBLE)
		return r
	}

	private fun render(c: Context, m: AppWidgetManager, id: Int, kind: String): Long {
		val file = read(c, id)
		val config = file?.optJSONObject("Config")
		val data = pick(file?.optJSONObject("Data"))
		val layout = data?.optString("Layout")?.ifEmpty { null } ?: when (kind) {
			"next" -> "big"
			"favorites" -> "groups"
			else -> "list"
		}
		val p = palette(c, config)
		val now = System.currentTimeMillis() / 1000
		val saved = file?.optLong("SavedAt") ?: 0L
		val age = System.currentTimeMillis() - saved
		val fresh = age < 10 * 60_000
		val fmt = clock(config)
		val mode = config?.optString("Time", "both") ?: "both"
		val opts: Bundle = m.getAppWidgetOptions(id)
		val height = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 180)
		val width = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250)
		val compact = width < 200
		var next = Long.MAX_VALUE

		if (layout == "big") {
			val v = RemoteViews(c.packageName, R.layout.widget_next)
			v.setInt(R.id.bg, "setColorFilter", p.bg or -0x1000000)
			v.setInt(R.id.bg, "setImageAlpha", Color.alpha(p.bg))
			v.setInt(R.id.edit, "setColorFilter", p.ink2)
			v.setOnClickPendingIntent(R.id.edit, edit(c, id))
			val list = items(data?.optJSONArray("Items"), fresh, now, p.line)
			v.setTextViewText(R.id.title, data?.optString("Title")?.ifEmpty { null } ?: c.getString(R.string.w_setup))
			v.setTextColor(R.id.title, p.ink2)
			if (list.isEmpty()) {
				v.setViewVisibility(R.id.main, View.GONE)
				v.setViewVisibility(R.id.empty, View.VISIBLE)
				v.setTextViewText(R.id.empty, if (data == null) c.getString(R.string.w_setup) else data.optString("Empty").ifEmpty { c.getString(R.string.w_none) })
				v.setTextColor(R.id.empty, p.ink2)
				v.setOnClickPendingIntent(R.id.root, if (data == null) edit(c, id) else refresh(c, id))
			} else {
				val it = list[0]
				next = it.time
				v.setViewVisibility(R.id.main, View.VISIBLE)
				v.setViewVisibility(R.id.empty, View.GONE)
				v.setTextViewText(R.id.badge, it.line)
				v.setTextColor(R.id.badge, it.text)
				v.setInt(R.id.badge_bg, "setColorFilter", it.color)
				v.setTextViewText(R.id.head, if (it.fav) "★ ${it.head}" else it.head)
				v.setTextColor(R.id.head, p.ink)
				v.setChronometer(R.id.cd, SystemClock.elapsedRealtime() + (it.time - now) * 1000, null, true)
				v.setChronometerCountDown(R.id.cd, true)
				v.setTextColor(R.id.cd, if (it.live && it.delay >= 3) Color.rgb(200, 36, 58) else p.ink)
				v.setViewVisibility(R.id.dot, if (it.live) View.VISIBLE else View.GONE)
				val then = list.getOrNull(1)
				val sub = ArrayList<String>()
				sub.add(fmt.format(Date(it.time * 1000)))
				if (it.live && it.delay > 0) sub.add("+${it.delay} min")
				if (then != null) sub.add(c.getString(R.string.w_then, list.drop(1).take(3).joinToString(", ") { x -> fmt.format(Date(x.time * 1000)) }))
				v.setTextViewText(R.id.sub, sub.joinToString(" · "))
				v.setTextColor(R.id.sub, p.ink2)
				v.setOnClickPendingIntent(R.id.root, open(c, id * 1000, it.route.ifEmpty { data?.optString("Route") ?: "" }))
			}
			m.updateAppWidget(id, v)
			return next
		}

		val v = RemoteViews(c.packageName, R.layout.widget_list)
		v.setInt(R.id.bg, "setColorFilter", p.bg or -0x1000000)
		v.setInt(R.id.bg, "setImageAlpha", Color.alpha(p.bg))
		v.setInt(R.id.edit, "setColorFilter", p.ink2)
		v.setInt(R.id.refresh, "setColorFilter", p.ink2)
		v.setOnClickPendingIntent(R.id.edit, edit(c, id))
		v.setOnClickPendingIntent(R.id.refresh, refresh(c, id))
		v.removeAllViews(R.id.rows)
		val rows = ((height - 52) / 42).coerceIn(1, 14)
		val title = data?.optString("Title")?.ifEmpty { null } ?: c.getString(if (layout == "groups") R.string.w_favorites else R.string.w_departures)
		v.setTextViewText(R.id.title, title)
		v.setTextColor(R.id.title, p.ink)
		val updated = if (saved > 0) c.getString(if (fresh) R.string.w_live_at else R.string.w_timetable_at, fmt.format(Date(saved))) else ""
		val subText = listOf(data?.optString("Sub") ?: "", updated).filter { it.isNotEmpty() }.joinToString(" · ")
		v.setTextViewText(R.id.sub, subText)
		v.setTextColor(R.id.sub, p.ink2)
		v.setViewVisibility(R.id.sub, if (subText.isEmpty()) View.GONE else View.VISIBLE)
		v.setOnClickPendingIntent(R.id.head, open(c, id * 1000 + 997, data?.optString("Route") ?: ""))
		var used = 0
		var code = id * 1000
		if (layout == "text") {
			val texts = data?.optJSONArray("Texts")
			val max = ((height - 52) / 48).coerceIn(1, 10)
			if (texts != null) {
				for (i in 0 until texts.length()) {
					if (used >= max) break
					val o = texts.optJSONObject(i) ?: continue
					val t = RemoteViews(c.packageName, R.layout.widget_text_row)
					t.setTextViewText(R.id.text_title, o.optString("T"))
					t.setTextColor(R.id.text_title, p.ink)
					t.setTextViewText(R.id.text_body, o.optString("B"))
					t.setTextColor(R.id.text_body, p.ink2)
					t.setViewVisibility(R.id.text_body, if (o.optString("B").isEmpty()) View.GONE else View.VISIBLE)
					t.setOnClickPendingIntent(R.id.text_row, open(c, ++code, o.optString("R")))
					v.addView(R.id.rows, t)
					used++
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
					for (it in items(st.optJSONArray("Items"), fresh, now, p.line).take(per)) {
						if (used >= rows) break
						if (it.time < next) next = it.time
						val r = row(c, it, p, fmt, mode, now, compact)
						r.setOnClickPendingIntent(R.id.row, open(c, ++code, it.route))
						v.addView(R.id.rows, r)
						used++
					}
				}
			}
		} else {
			for (it in items(data?.optJSONArray("Items"), fresh, now, p.line).take(rows)) {
				if (it.time < next) next = it.time
				val r = row(c, it, p, fmt, mode, now, compact)
				r.setOnClickPendingIntent(R.id.row, open(c, ++code, it.route))
				v.addView(R.id.rows, r)
				used++
			}
		}
		val emptyText = if (data == null) c.getString(R.string.w_setup) else if (used == 0) data.optString("Empty").ifEmpty { c.getString(R.string.w_none) } else ""
		v.setTextViewText(R.id.empty, emptyText)
		v.setTextColor(R.id.empty, p.ink2)
		v.setViewVisibility(R.id.empty, if (emptyText.isEmpty()) View.GONE else View.VISIBLE)
		v.setOnClickPendingIntent(R.id.empty, if (data == null) edit(c, id) else refresh(c, id))
		m.updateAppWidget(id, v)
		return next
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
		for (id in appWidgetIds) File(SpojeWidgets.dir(context), "$id.json").delete()
		SpojeWidgets.writeRegistry(context, appWidgetIds)
	}

	override fun onReceive(context: Context, intent: Intent) {
		super.onReceive(context, intent)
		if (intent.action == SpojeWidgets.ACTION_TICK) SpojeWidgets.refreshAll(context)
		if (intent.action == SpojeWidgets.ACTION_LIVE) {
			SpojeWidgets.kick(context, goAsync())
		}
	}
}

class DeparturesWidget : SpojeWidgetProvider()

class NextWidget : SpojeWidgetProvider()

class FavoritesWidget : SpojeWidgetProvider()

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
