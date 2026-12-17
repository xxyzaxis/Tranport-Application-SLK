#![cfg_attr(target_arch = "wasm32", allow(dead_code, unused_imports))]
use crate::config::config;
use crate::gtfs::source::http_client;
use crate::realtime::gtfsrt::{FeedMessage, StopEvent, StopTimeUpdate, TripDesc, TripUpdate, VehicleDesc, VehiclePosition};
use crate::util::time::{add_days, date_key, now, now_ms, weekday, DEFAULT_TZ};
use futures::stream::{self, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Write;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

pub const PREFIX: &str = "mybus:";
const PARALLEL: usize = 6;
const VERSION_MAX_AGE_MS: u64 = 3 * 24 * 3600 * 1000;

#[derive(Serialize, Deserialize, Clone, Default)]
struct StopRec {
	name: String,
	code: String,
	lat: f64,
	lon: f64,
}

#[derive(Serialize, Deserialize, Clone)]
struct RouteRec {
	id: i64,
	short: String,
	kind: i64,
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct VariantRec {
	route: String,
	headsign: String,
	stops: Vec<i64>,
	shape: Vec<[f64; 2]>,
}

#[derive(Serialize, Deserialize, Clone)]
struct TripRec {
	id: i64,
	variant: i64,
	day: String,
	times: Vec<Option<i32>>,
}

#[derive(Serialize, Deserialize, Default)]
struct Version {
	id: i64,
	from: u32,
	crawled_at: u64,
	stops: BTreeMap<i64, StopRec>,
	routes: Vec<RouteRec>,
	variants: BTreeMap<i64, VariantRec>,
	trips: Vec<TripRec>,
	days: BTreeMap<String, String>,
}

async fn get(base: &str, path: &str) -> Result<String, String> {
	let url = crate::gtfs::source::upstream(&format!("{}/Home/{}", base.trim_end_matches('/'), path));
	let mut last = String::new();
	for attempt in 0..3u64 {
		if attempt > 0 {
			crate::rt::sleep(Duration::from_millis(500 * attempt)).await;
		}
		let started = now_ms();
		match http_client().get(&url).header("x-requested-with", "XMLHttpRequest").timeout(Duration::from_secs(20)).send().await {
			Ok(r) if r.status().is_success() => {
				crate::rt::note(&url, r.status().as_u16(), started, None);
				return r.text().await.map_err(|e| e.to_string());
			}
			Ok(r) => {
				crate::rt::note(&url, r.status().as_u16(), started, None);
				last = format!("{path}: HTTP {}", r.status().as_u16())
			}
			Err(e) => {
				crate::rt::note(&url, 0, started, Some(e.to_string()));
				last = format!("{path}: {e}")
			}
		}
	}
	Err(last)
}

async fn get_json(base: &str, path: &str) -> Result<Value, String> {
	let t = get(base, path).await?;
	serde_json::from_str(&t).map_err(|e| format!("{path}: {e}"))
}

fn i(v: &Value) -> i64 {
	v.as_i64().or_else(|| v.as_f64().map(|x| x as i64)).or_else(|| v.as_str().and_then(|s| s.trim().parse().ok())).unwrap_or(0)
}

fn f(v: &Value) -> f64 {
	v.as_f64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok())).unwrap_or(0.0)
}

fn st(v: &Value) -> String {
	v.as_str().map(|s| s.trim().to_string()).unwrap_or_default()
}

fn arr(v: &Value) -> &[Value] {
	v.as_array().map(|a| a.as_slice()).unwrap_or(&[])
}

fn parse_dmy(s: &str) -> Option<u32> {
	let p: Vec<u32> = s.trim().split(['-', '.']).filter_map(|x| x.trim().parse().ok()).collect();
	(p.len() == 3).then(|| p[2] * 10000 + p[1] * 100 + p[0])
}

pub fn base_name(name: &str) -> String {
	let head = name.split('»').next().unwrap_or(name);
	let t = head.trim().trim_end_matches(',').trim();
	if t.is_empty() { name.trim().to_string() } else { t.to_string() }
}

fn title(word: &str) -> String {
	let mut c = word.chars();
	match c.next() {
		Some(first) => first.to_uppercase().chain(c.flat_map(|x| x.to_lowercase())).collect(),
		None => String::new(),
	}
}

pub fn spaced_caps(desc: &str) -> Option<String> {
	let mut words: Vec<String> = vec![];
	let mut cur = String::new();
	for tok in desc.trim().split(' ') {
		if tok.is_empty() {
			if !cur.is_empty() {
				words.push(std::mem::take(&mut cur));
			}
			continue;
		}
		if tok == "|" {
			continue;
		}
		let mut chars = tok.chars();
		match (chars.next(), chars.next()) {
			(Some(c), None) if c.is_uppercase() => cur.push(c),
			(Some(c), Some('.')) if c.is_uppercase() && tok.chars().count() == 2 => {
				cur.push(c);
				cur.push('.');
			}
			_ => break,
		}
	}
	if !cur.is_empty() {
		words.push(cur);
	}
	let words: Vec<String> = words.into_iter().filter(|w| w.chars().count() > 1).map(|w| title(&w)).collect();
	(!words.is_empty()).then(|| words.join(" "))
}

fn headsign(desc: &str, from: &str, to: &str) -> String {
	if !to.is_empty() && to != from {
		return to.to_string();
	}
	spaced_caps(desc).unwrap_or_else(|| to.to_string())
}

fn wrap(times: &mut [Option<i32>]) {
	let mut prev: Option<i32> = None;
	for t in times.iter_mut().flatten() {
		if let Some(p) = prev {
			while *t < p - 720 {
				*t += 1440;
			}
		}
		prev = Some(*t);
	}
}

fn assemble(stops: &[i64], at: &HashMap<i64, Vec<i32>>, reference: &[Option<i32>]) -> Vec<Option<i32>> {
	let n = stops.len();
	let mut used: HashMap<i64, usize> = HashMap::new();
	let mut out: Vec<Option<i32>> = vec![None; n];
	for (k, s) in stops.iter().enumerate() {
		let c = used.entry(*s).or_insert(0);
		if let Some(&t) = at.get(s).and_then(|l| l.get(*c)) {
			out[k] = Some(t);
			*c += 1;
		}
	}
	wrap(&mut out);
	let known: Vec<usize> = (0..n).filter(|&k| out[k].is_some()).collect();
	let (Some(&a), Some(&b)) = (known.first(), known.last()) else { return out };
	for k in 0..a {
		if let (Some(rk), Some(ra), Some(ta)) = (reference.get(k).copied().flatten(), reference.get(a).copied().flatten(), out[a]) {
			out[k] = Some(ta - (ra - rk));
		}
	}
	for k in b + 1..n {
		if let (Some(rk), Some(rb), Some(tb)) = (reference.get(k).copied().flatten(), reference.get(b).copied().flatten(), out[b]) {
			out[k] = Some(tb + (rk - rb));
		}
	}
	out
}

async fn crawl(base: &str, tt: i64, from: u32) -> Result<Version, String> {
	let mut v = Version { id: tt, from, crawled_at: now_ms(), ..Default::default() };
	let rl = get_json(base, &format!("GetRouteList?ttId={tt}")).await?;
	for g in arr(&rl) {
		let kind = i(&g[0]);
		let a = arr(&g[1]);
		for k in (0..a.len()).step_by(4) {
			v.routes.push(RouteRec { id: i(&a[k]), short: st(&a[k + 1]), kind });
		}
	}
	if v.routes.is_empty() {
		return Err(format!("timetable {tt} lists no lines"));
	}
	let tracks: Vec<Result<(String, Value), String>> = stream::iter(v.routes.clone())
		.map(|r| async move { get_json(base, &format!("GetTracks?routeId={}&ttId={tt}&transits=0", r.id)).await.map(|t| (r.short.clone(), t)) })
		.buffer_unordered(PARALLEL)
		.collect()
		.await;
	let route_id: HashMap<String, i64> = v.routes.iter().map(|r| (r.short.clone(), r.id)).collect();
	let mut pairs: HashSet<(i64, i64)> = HashSet::new();
	for t in tracks {
		let (short, t) = t?;
		for s in arr(&t[0]) {
			let id = i(&s[0]);
			v.stops.insert(id, StopRec { name: st(&s[1]), code: st(&s[2]), lon: f(&s[3]), lat: f(&s[4]) });
			pairs.insert((route_id[&short], id));
		}
	}
	let route_short: HashMap<i64, String> = v.routes.iter().map(|r| (r.id, r.short.clone())).collect();
	let mut trips: HashMap<i64, (i64, String)> = HashMap::new();
	let mut times: HashMap<i64, HashMap<i64, Vec<i32>>> = HashMap::new();
	let mut vmeta: HashMap<i64, (String, String)> = HashMap::new();
	let mut done: HashSet<(i64, i64)> = HashSet::new();
	let mut todo: Vec<(i64, i64)> = pairs.into_iter().collect();
	let mut variants_done: HashSet<i64> = HashSet::new();
	let mut references: HashMap<i64, Vec<Option<i32>>> = HashMap::new();
	for _round in 0..3 {
		todo.retain(|p| !done.contains(p));
		if todo.is_empty() {
			break;
		}
		let got: Vec<Result<((i64, i64), Value), String>> = stream::iter(todo.drain(..).collect::<Vec<_>>())
			.map(|(rid, sid)| async move { get_json(base, &format!("GetBusStopTimeTable?busStopId={sid}&routeId={rid}&ttId={tt}")).await.map(|x| ((rid, sid), x)) })
			.buffer_unordered(PARALLEL)
			.collect()
			.await;
		for g in got {
			let ((rid, sid), x) = g?;
			done.insert((rid, sid));
			for va in arr(&x[2]) {
				let vid = i(&va[1]);
				vmeta.entry(vid).or_insert_with(|| (route_short.get(&rid).cloned().unwrap_or_default(), headsign(&st(&va[3]), &st(&va[4]), &st(&va[5]))));
			}
			for grp in arr(&x[3]) {
				let code = st(&grp[0]);
				v.days.entry(code.clone()).or_insert_with(|| st(&grp[1]));
				for e in arr(&grp[4]) {
					let (vid, tid, min) = (i(&e[0]), i(&e[1]), i(&e[2]) as i32);
					trips.entry(tid).or_insert_with(|| (vid, code.clone()));
					times.entry(tid).or_default().entry(sid).or_default().push(min);
				}
			}
		}
		let mut sample: HashMap<i64, i64> = HashMap::new();
		for (tid, (vid, _)) in &trips {
			if !variants_done.contains(vid) {
				let e = sample.entry(*vid).or_insert(*tid);
				if tid < e {
					*e = *tid;
				}
			}
		}
		let fetched: Vec<Result<(i64, Value), String>> = stream::iter(sample.into_iter().collect::<Vec<_>>())
			.map(|(vid, tid)| async move { get_json(base, &format!("GetTripTimeTable?tripId={tid}&ttId={tt}")).await.map(|x| (vid, x)) })
			.buffer_unordered(PARALLEL)
			.collect()
			.await;
		for r in fetched {
			let (vid, x) = r?;
			variants_done.insert(vid);
			let body = &x[2];
			let stops_v = arr(&body[0]);
			if stops_v.is_empty() {
				continue;
			}
			let mut rec = VariantRec::default();
			for s in stops_v {
				let id = i(&s[0]);
				v.stops.entry(id).or_insert_with(|| StopRec { name: st(&s[1]), code: st(&s[2]), lon: f(&s[3]), lat: f(&s[4]) });
				rec.stops.push(id);
			}
			for seg in arr(&body[1]) {
				let c = arr(&seg[3]);
				for k in (0..c.len().saturating_sub(1)).step_by(2) {
					let p = [f(&c[k + 1]), f(&c[k])];
					if rec.shape.last() != Some(&p) {
						rec.shape.push(p);
					}
				}
			}
			let mut reference = vec![None; rec.stops.len()];
			for t in arr(&x[1]) {
				let k = i(&t[0]) as usize;
				if k < reference.len() {
					reference[k] = Some(i(&t[1]) as i32);
				}
			}
			wrap(&mut reference);
			references.insert(vid, reference);
			let (route, head) = vmeta.get(&vid).cloned().unwrap_or_default();
			rec.route = route;
			rec.headsign = if head.is_empty() { rec.stops.last().and_then(|s| v.stops.get(s)).map(|s| base_name(&s.name)).unwrap_or_default() } else { head };
			if let Some(rid) = route_id.get(&rec.route) {
				for s in &rec.stops {
					if !done.contains(&(*rid, *s)) {
						todo.push((*rid, *s));
					}
				}
			}
			v.variants.insert(vid, rec);
		}
		todo.sort_unstable();
		todo.dedup();
	}
	let empty = HashMap::new();
	for (tid, (vid, day)) in trips {
		let Some(var) = v.variants.get(&vid) else { continue };
		let reference = references.get(&vid).map(|r| r.as_slice()).unwrap_or(&[]);
		let t = assemble(&var.stops, times.get(&tid).unwrap_or(&empty), reference);
		if t.iter().flatten().count() >= 2 {
			v.trips.push(TripRec { id: tid, variant: vid, day, times: t });
		}
	}
	v.trips.sort_by_key(|t| t.id);
	if v.trips.is_empty() {
		return Err(format!("timetable {tt} has no trips"));
	}
	Ok(v)
}

#[cfg(not(target_arch = "wasm32"))]
async fn version(base: &str, tt: i64, from: u32) -> Result<Version, String> {
	let path = config().data_dir.join(format!("dpmz-tt-{tt}.json"));
	if let Ok(b) = tokio::fs::read(&path).await {
		if let Ok(v) = serde_json::from_slice::<Version>(&b) {
			if now_ms().saturating_sub(v.crawled_at) < VERSION_MAX_AGE_MS && v.from == from {
				return Ok(v);
			}
		}
	}
	let v = crawl(base, tt, from).await?;
	let _ = tokio::fs::create_dir_all(&config().data_dir).await;
	let _ = tokio::fs::write(&path, serde_json::to_vec(&v).unwrap_or_default()).await;
	Ok(v)
}

fn easter(y: i32) -> (u32, u32) {
	let a = y % 19;
	let b = y / 100;
	let c = y % 100;
	let d = b / 4;
	let e = b % 4;
	let f = (b + 8) / 25;
	let g = (b - f + 1) / 3;
	let h = (19 * a + b - d - g + 15) % 30;
	let i = c / 4;
	let k = c % 4;
	let l = (32 + 2 * e + 2 * i - h - k) % 7;
	let m = (a + 11 * h + 22 * l) / 451;
	let month = (h + l - 7 * m + 114) / 31;
	let day = (h + l - 7 * m + 114) % 31 + 1;
	(month as u32, day as u32)
}

pub fn is_holiday(date: u32) -> bool {
	let md = date % 10000;
	if [101, 106, 501, 705, 829, 1101, 1224, 1225, 1226].contains(&md) {
		return true;
	}
	// Working days in 2026 only (law 241/1993, § 4b).
	if [508, 915].contains(&md) && date / 10000 != 2026 {
		return true;
	}
	let (m, d) = easter((date / 10000) as i32);
	let sunday = (date / 10000) * 10000 + m * 100 + d;
	date == add_days(sunday, -2) || date == add_days(sunday, 1)
}

fn day_code(date: u32, today: u32, today_code: Option<&str>, days: &BTreeMap<String, String>) -> Option<String> {
	if date == today {
		if let Some(c) = today_code.filter(|c| days.contains_key(*c)) {
			return Some(c.to_string());
		}
	}
	let known = plan()["days"][date.to_string()]["code"].as_str().map(String::from);
	let want = known.unwrap_or_else(|| if weekday(date) >= 5 || is_holiday(date) { "SN" } else if school_break(date) && days.contains_key("PL") { "PL" } else { "PC" }.into());
	days.contains_key(&want).then_some(want)
}

// Days known ahead: school breaks and the Christmas service, see the file.
fn plan() -> &'static Value {
	static PLAN: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
	PLAN.get_or_init(|| serde_json::from_str(include_str!("dpmz-days.json")).expect("dpmz-days.json"))
}

fn school_break(date: u32) -> bool {
	arr(&plan()["breaks"]).iter().any(|b| (b[0].as_u64().unwrap_or(0)..=b[1].as_u64().unwrap_or(0)).contains(&(date as u64)))
}

fn minutes(v: &Value) -> i32 {
	v.as_str().and_then(|x| x.split_once(':')).and_then(|(h, m)| Some(h.parse::<i32>().ok()? * 60 + m.parse::<i32>().ok()?)).unwrap_or(0)
}

struct Run<'a> {
	line: &'a str,
	day: &'a str,
	headsign: &'a str,
	// Stop names with the minute of the day.
	calls: Vec<(String, i32)>,
}

// Whether a trip runs on a day with its own rules. A rule names the last (or first) departure from a stop;
// a trip that fits none of the named ones is kept only when it is safe for all of them.
fn runs_on(date: u32, code: &str, run: &Run) -> bool {
	let rule = &plan()["days"][date.to_string()]["lines"][run.line];
	if rule["off"].as_bool() == Some(true) || run.day != rule["code"].as_str().unwrap_or(code) {
		return false;
	}
	let Some(start) = run.calls.first().map(|c| c.1) else { return false };
	if let Some(only) = rule["only"].as_array() {
		return only.iter().any(|t| minutes(t) == start);
	}
	for (key, sign) in [("until", 1), ("from", -1)] {
		let list = arr(&rule[key]);
		if list.is_empty() {
			continue;
		}
		let fits: Vec<(i32, i32)> = list
			.iter()
			.filter(|e| e[2].as_str().is_none_or(|h| h == run.headsign))
			.filter_map(|e| {
				let name = e[1].as_str()?;
				// With a direction the named stop may lie on the way, otherwise it is where the trip starts.
				let calls = if e[2].is_string() { &run.calls[..] } else { &run.calls[..1] };
				calls.iter().find(|c| name == "*" || c.0.starts_with(name)).map(|c| (c.1, minutes(&e[0])))
			})
			.collect();
		let good = if fits.is_empty() { list.iter().all(|e| sign * start <= sign * minutes(&e[0])) } else { fits.iter().all(|(at, end)| sign * at <= sign * end) };
		if !good {
			return false;
		}
	}
	true
}

fn hms(min: i32) -> String {
	format!("{:02}:{:02}:00", min / 60, min % 60)
}

fn csv_bytes(header: &[&str], rows: Vec<Vec<String>>) -> Vec<u8> {
	let mut w = csv::Writer::from_writer(vec![]);
	let _ = w.write_record(header);
	for r in rows {
		let _ = w.write_record(&r);
	}
	w.into_inner().unwrap_or_default()
}

fn build_zip(base: &str, versions: &[(Version, u32, u32)], today: u32, today_code: Option<&str>) -> Result<Vec<u8>, String> {
	let mut stops: BTreeMap<i64, StopRec> = BTreeMap::new();
	let mut routes: BTreeMap<String, i64> = BTreeMap::new();
	for (v, _, _) in versions {
		stops.extend(v.stops.clone());
		for r in &v.routes {
			routes.insert(r.short.clone(), r.kind);
		}
	}
	let mut families: BTreeMap<String, Vec<i64>> = BTreeMap::new();
	for (id, s) in &stops {
		let num = s.code.split('/').next().unwrap_or("").trim().to_string();
		if !num.is_empty() {
			families.entry(num).or_default().push(*id);
		}
	}
	let mut stop_rows = vec![];
	let mut parent_of: HashMap<i64, String> = HashMap::new();
	for (num, kids) in &families {
		let mut names: Vec<String> = kids.iter().map(|k| base_name(&stops[k].name)).collect();
		names.sort_by_key(|n| n.len());
		let pid = format!("P{num}");
		let lat = kids.iter().map(|k| stops[k].lat).sum::<f64>() / kids.len() as f64;
		let lon = kids.iter().map(|k| stops[k].lon).sum::<f64>() / kids.len() as f64;
		stop_rows.push(vec![pid.clone(), names[0].clone(), format!("{lat:.6}"), format!("{lon:.6}"), "1".into(), String::new(), String::new()]);
		for k in kids {
			parent_of.insert(*k, pid.clone());
		}
	}
	for (id, s) in &stops {
		let post = s.code.split('/').nth(1).unwrap_or("").trim().to_string();
		stop_rows.push(vec![id.to_string(), base_name(&s.name), format!("{:.6}", s.lat), format!("{:.6}", s.lon), "0".into(), parent_of.get(id).cloned().unwrap_or_default(), post]);
	}
	let route_rows: Vec<Vec<String>> = routes.iter().map(|(short, kind)| vec![short.clone(), "dpmz".into(), short.clone(), String::new(), if *kind == 1 { "800".into() } else { "3".into() }]).collect();
	let (mut trip_rows, mut st_rows, mut shape_rows, mut cal_rows) = (vec![], vec![], vec![], vec![]);
	let (mut start, mut end) = (u32::MAX, 0u32);
	for (v, from, to) in versions {
		let mut date = *from;
		let mut codes: Vec<(u32, String)> = vec![];
		while date <= *to {
			if let Some(code) = day_code(date, today, today_code, &v.days) {
				cal_rows.push(vec![format!("{}-{code}", v.id), date.to_string(), "1".into()]);
				start = start.min(date);
				end = end.max(date);
				codes.push((date, code));
			}
			date = add_days(date, 1);
		}
		let special: Vec<&(u32, String)> = codes.iter().filter(|(d, _)| plan()["days"][d.to_string()]["lines"].is_object()).collect();
		let mut services: BTreeMap<(String, Vec<u32>), String> = BTreeMap::new();
		for (vid, var) in &v.variants {
			for (k, p) in var.shape.iter().enumerate() {
				shape_rows.push(vec![format!("{}-{vid}", v.id), format!("{:.6}", p[0]), format!("{:.6}", p[1]), k.to_string()]);
			}
		}
		for t in &v.trips {
			let Some(var) = v.variants.get(&t.variant) else { continue };
			let tid = format!("{}-{}", v.id, t.id);
			let first = t.times.iter().position(|x| x.is_some());
			let last = t.times.iter().rposition(|x| x.is_some());
			let (Some(a), Some(b)) = (first, last) else { continue };
			let run = Run { line: &var.route, day: &t.day, headsign: &var.headsign, calls: (a..=b).filter_map(|k| Some((base_name(&v.stops.get(&var.stops[k])?.name), t.times[k]?))).collect() };
			// Trips that differ from their day type on some days get a service of their own.
			let odd: Vec<u32> = special.iter().filter(|(d, code)| runs_on(*d, code, &run) != (*code == t.day)).map(|(d, _)| *d).collect();
			let service = if odd.is_empty() {
				format!("{}-{}", v.id, t.day)
			} else {
				let n = services.len();
				services.entry((t.day.clone(), odd)).or_insert_with(|| format!("{}-{}-x{n}", v.id, t.day)).clone()
			};
			trip_rows.push(vec![tid.clone(), var.route.clone(), service, var.headsign.clone(), format!("{}-{}", v.id, t.variant)]);
			for k in a..=b {
				let time = t.times[k].map(hms).unwrap_or_default();
				st_rows.push(vec![tid.clone(), time.clone(), time, var.stops[k].to_string(), (k + 1).to_string()]);
			}
		}
		for ((day, odd), service) in &services {
			for (date, code) in &codes {
				if (code == day) != odd.contains(date) {
					cal_rows.push(vec![service.clone(), date.to_string(), "1".into()]);
				}
			}
		}
	}
	for (v, from, to) in versions {
		for (date, day) in plan()["days"].as_object().into_iter().flatten() {
			let Some(date) = date.parse::<u32>().ok().filter(|d| from <= d && d <= to) else { continue };
			for (n, x) in arr(&day["extra"]).iter().enumerate() {
				let offsets = arr(&x["offsets"]);
				let name = |id: i64| v.stops.get(&id).map(|s| base_name(&s.name)).unwrap_or_default();
				// The stops come from the same line's regular way, the times from the published table.
				let way = v.variants.iter().find(|(_, w)| {
					Some(w.route.as_str()) == x["line"].as_str() && w.stops.len() == offsets.len() && name(w.stops[0]).starts_with(x["first"].as_str().unwrap_or("-")) && w.stops.last().is_some_and(|e| name(*e).starts_with(x["last"].as_str().unwrap_or("-")))
				});
				let Some((vid, way)) = way else { continue };
				let service = format!("{}-extra-{date}", v.id);
				if n == 0 {
					cal_rows.push(vec![service.clone(), date.to_string(), "1".into()]);
				}
				for (m, t) in arr(&x["starts"]).iter().enumerate() {
					let tid = format!("{}-x{date}{n}{m:02}", v.id);
					let whole = offsets.iter().all(|o| !o.is_null());
					trip_rows.push(vec![tid.clone(), way.route.clone(), service.clone(), st(&x["headsign"]), if whole { format!("{}-{vid}", v.id) } else { String::new() }]);
					for (k, o) in offsets.iter().enumerate() {
						let Some(o) = o.as_i64() else { continue };
						let time = hms(minutes(t) + o as i32);
						st_rows.push(vec![tid.clone(), time.clone(), time, way.stops[k].to_string(), (k + 1).to_string()]);
					}
				}
			}
		}
	}
	if trip_rows.is_empty() {
		return Err("no trips in any current timetable".into());
	}
	let files: Vec<(&str, Vec<u8>)> = vec![
		("agency.txt", csv_bytes(&["agency_id", "agency_name", "agency_url", "agency_timezone", "agency_lang"], vec![vec!["dpmz".into(), "Dopravný podnik mesta Žiliny".into(), "https://www.dpmz.sk".into(), "Europe/Bratislava".into(), "sk".into()]])),
		("stops.txt", csv_bytes(&["stop_id", "stop_name", "stop_lat", "stop_lon", "location_type", "parent_station", "platform_code"], stop_rows)),
		("routes.txt", csv_bytes(&["route_id", "agency_id", "route_short_name", "route_long_name", "route_type"], route_rows)),
		("trips.txt", csv_bytes(&["trip_id", "route_id", "service_id", "trip_headsign", "shape_id"], trip_rows)),
		("stop_times.txt", csv_bytes(&["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"], st_rows)),
		("shapes.txt", csv_bytes(&["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"], shape_rows)),
		("calendar_dates.txt", csv_bytes(&["service_id", "date", "exception_type"], cal_rows)),
		("feed_info.txt", csv_bytes(&["feed_publisher_name", "feed_publisher_url", "feed_lang", "feed_start_date", "feed_end_date"], vec![vec!["DPMŽ via MyBus".into(), base.into(), "sk".into(), start.to_string(), end.to_string()]])),
	];
	let mut zw = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
	let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
	for (name, bytes) in files {
		zw.start_file(name, opts).map_err(|e| e.to_string())?;
		zw.write_all(&bytes).map_err(|e| e.to_string())?;
	}
	Ok(zw.finish().map_err(|e| e.to_string())?.into_inner())
}

#[cfg(not(target_arch = "wasm32"))]
pub async fn build_gtfs(base: &str) -> Result<Vec<u8>, String> {
	let info = get_json(base, "GetTimetableInformation").await?;
	let mut list: Vec<(i64, u32)> = arr(&info).iter().filter_map(|x| Some((i(&x[0]), parse_dmy(x[1].as_str()?)?))).collect();
	list.sort_by_key(|x| x.1);
	if list.is_empty() {
		return Err("no timetable versions".into());
	}
	let today = date_key(now(), DEFAULT_TZ);
	let mut ranges = vec![];
	for (k, (tt, from)) in list.iter().enumerate() {
		let to = match list.get(k + 1) {
			Some((_, next)) => add_days(*next, -1),
			None => add_days((*from).max(today), 60),
		};
		if to >= add_days(today, -1) {
			ranges.push((*tt, *from, (*from).max(add_days(today, -1)), to));
		}
	}
	let mut versions = vec![];
	let mut today_code = None;
	for (tt, from, start, to) in ranges {
		let v = version(base, tt, from).await?;
		if from <= today && today_code.is_none() {
			if let (Some(r), Some((_, var))) = (v.routes.first(), v.variants.iter().next()) {
				if let Some(sid) = var.stops.first() {
					today_code = get_json(base, &format!("GetBusStopTimeTable?busStopId={sid}&routeId={}&ttId={tt}", r.id)).await.ok().map(|x| st(&x[1])).filter(|c| !c.is_empty());
				}
			}
		}
		versions.push((v, start, to));
	}
	let base = base.to_string();
	crate::rt::blocking(move || build_zip(&base, &versions, today, today_code.as_deref())).await?
}

fn unescape(s: &str) -> String {
	let s = s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&");
	let mut out = String::with_capacity(s.len());
	let mut rest = s.as_str();
	while let Some(p) = rest.find("&#") {
		out.push_str(&rest[..p]);
		let tail = &rest[p + 2..];
		match tail.find(';').and_then(|e| tail[..e].parse::<u32>().ok().and_then(char::from_u32).map(|c| (c, e))) {
			Some((c, e)) => {
				out.push(c);
				rest = &tail[e + 1..];
			}
			None => {
				out.push_str("&#");
				rest = tail;
			}
		}
	}
	out.push_str(rest);
	out
}

pub fn parse_vehicles(xml: &str) -> Vec<Vec<Value>> {
	let mut out = vec![];
	let mut rest = xml;
	while let Some(a) = rest.find("<p>") {
		let tail = &rest[a + 3..];
		let Some(b) = tail.find("</p>") else { break };
		if let Ok(v) = serde_json::from_str::<Vec<Value>>(&unescape(&tail[..b])) {
			if v.len() >= 27 {
				out.push(v);
			}
		}
		rest = &tail[b + 4..];
	}
	out
}

fn lines_cache() -> &'static Mutex<HashMap<String, (u64, Vec<String>)>> {
	static M: OnceLock<Mutex<HashMap<String, (u64, Vec<String>)>>> = OnceLock::new();
	M.get_or_init(|| Mutex::new(HashMap::new()))
}

async fn lines(base: &str) -> Result<Vec<String>, String> {
	if let Some((at, l)) = lines_cache().lock().unwrap().get(base) {
		if now_ms().saturating_sub(*at) < 3_600_000 {
			return Ok(l.clone());
		}
	}
	let rl = get_json(base, "GetRouteList?ttId=0").await?;
	let mut l = vec![];
	for g in arr(&rl) {
		let a = arr(&g[1]);
		for k in (0..a.len()).step_by(4) {
			l.push(st(&a[k + 1]));
		}
	}
	lines_cache().lock().unwrap().insert(base.to_string(), (now_ms(), l.clone()));
	Ok(l)
}

pub fn vehicle_feed(rows: &[Vec<Value>], ts: u64) -> FeedMessage {
	let mut feed = FeedMessage { timestamp: ts, ..Default::default() };
	let mut seen = HashSet::new();
	for d in rows {
		let id = i(&d[0]).to_string();
		if !seen.insert(id.clone()) {
			continue;
		}
		let (lon, lat) = (f(&d[9]), f(&d[10]));
		if lon == 0.0 || lat == 0.0 || lon == -1.0 || lat == -1.0 {
			continue;
		}
		let state = i(&d[15]);
		let running = matches!(state, 1 | 2) && !st(&d[2]).is_empty() && !st(&d[16]).is_empty();
		let layover = matches!(state, 3 | 6 | 7 | 10) && !st(&d[19]).is_empty() && !st(&d[18]).is_empty();
		let vehicle = VehicleDesc { id: Some(id.clone()), label: Some(i(&d[1]).to_string()), plate: None };
		let trip = if running {
			Some(TripDesc { route_id: Some(st(&d[2])), start_time: Some(format!("{}:00", st(&d[16]))), ..Default::default() })
		} else if layover {
			Some(TripDesc { route_id: Some(st(&d[19])), start_time: Some(format!("{}:00", st(&d[18]))), ..Default::default() })
		} else {
			None
		};
		let seq = if running { Some(i(&d[6])).filter(|&s| s > 0) } else if layover { Some(1) } else { None };
		let bearing = d.get(27).map(f).filter(|&b| b >= 0.0).map(|b| (b + 180.0) % 360.0);
		let (plon, plat) = (f(&d[11]), f(&d[12]));
		let moving = (plon != 0.0 && plat != 0.0).then(|| ((plat - lat) * 111_320.0).hypot((plon - lon) * 111_320.0 * lat.to_radians().cos()) >= 3.0);
		let progress = (running && f(&d[7]) > 0.0).then(|| [f(&d[8]).max(0.0), f(&d[7])]);
		let codes = st(&d[24]);
		let features: Vec<&'static str> = [("N", "low-floor"), ("K", "air-conditioning"), ("B", "ticket-machine")].iter().filter(|(c, _)| codes.split(',').any(|x| x.trim() == *c)).map(|(_, f)| *f).collect();
		let then_line = st(&d[19]);
		let continues_as = (running && !then_line.is_empty() && i(&d[17]) > 0).then(|| {
			let raw = st(&d[26]).replace('|', " ");
			let dir = spaced_caps(&raw).unwrap_or_else(|| raw.split_whitespace().map(title).collect::<Vec<_>>().join(" "));
			if dir.is_empty() { then_line.clone() } else { format!("{then_line} → {dir}") }
		});
		feed.vehicles.push(VehiclePosition { id: id.clone(), trip: trip.clone(), vehicle: Some(vehicle.clone()), lat: Some(lat), lon: Some(lon), bearing, speed: None, seq, status: if layover || (running && state == 2) { Some(1) } else { None }, timestamp: Some(ts), stop_id: None, features, continues_as, moving, progress });
		let delay = if running { Some(-i(&d[13])) } else if layover { Some((-i(&d[22])).max(0)) } else { None };
		if let (Some(trip), Some(seq), Some(delay)) = (trip, seq, delay) {
			let ev = StopEvent { delay: Some(delay), time: None };
			feed.trip_updates.push(TripUpdate { id, trip, vehicle: Some(vehicle), stops: vec![StopTimeUpdate { seq: Some(seq), stop_id: None, arr: Some(ev.clone()), dep: Some(ev), relationship: None }], timestamp: Some(ts), delay: Some(delay) });
		}
	}
	feed
}

#[cfg(target_arch = "wasm32")]
pub async fn live(base: &str) -> Result<FeedMessage, String> {
	let url = crate::gtfs::source::upstream(&format!("{}/AllVehicles", base.trim_end_matches('/')));
	let started = now_ms();
	let r = http_client().get(&url).timeout(Duration::from_secs(10)).send().await.map_err(|e| e.to_string())?;
	crate::rt::note(&url, r.status().as_u16(), started, None);
	if !r.status().is_success() {
		return Err(format!("AllVehicles: HTTP {}", r.status().as_u16()));
	}
	let age = r.headers().get("age").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<u64>().ok()).unwrap_or(0).min(60);
	let xml = r.text().await.map_err(|e| e.to_string())?;
	all_vehicles(&xml, age)
}

/// The site's combined answer for every line, as old as `age` seconds.
pub fn all_vehicles(xml: &str, age: u64) -> Result<FeedMessage, String> {
	if !xml.contains("<VL") {
		return Err("AllVehicles: unexpected answer".into());
	}
	Ok(vehicle_feed(&parse_vehicles(xml), (now_ms() / 1000).saturating_sub(age)))
}

#[cfg(not(target_arch = "wasm32"))]
pub async fn live(base: &str) -> Result<FeedMessage, String> {
	let l = lines(base).await?;
	let got: Vec<Result<String, String>> = stream::iter(l).map(|line| async move { get(base, &format!("CNR_GetVehicles?r={line}&d=&nb=&krs=")).await }).buffer_unordered(PARALLEL).collect().await;
	let mut rows = vec![];
	let mut errors = vec![];
	for g in got {
		match g {
			Ok(x) => rows.extend(parse_vehicles(&x)),
			Err(e) => errors.push(e),
		}
	}
	if rows.is_empty() && !errors.is_empty() {
		return Err(errors.join("; "));
	}
	Ok(vehicle_feed(&rows, (now_ms() / 1000) as u64))
}

fn strip_html(s: &str) -> String {
	let s = s.replace("<br />", "\n").replace("<br/>", "\n").replace("<br>", "\n").replace("</p>", "\n");
	let mut out = String::with_capacity(s.len());
	let mut tag = false;
	for c in s.chars() {
		match c {
			'<' => tag = true,
			'>' if tag => tag = false,
			_ if !tag => out.push(c),
			_ => {}
		}
	}
	let out = unescape(&out).replace("&nbsp;", " ");
	out.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).collect::<Vec<_>>().join("\n")
}

fn epoch_of(date: &str, time: &str) -> Option<u64> {
	let d = parse_dmy(date)?;
	let secs = crate::util::time::parse_gtfs_time(time).max(0) as i64;
	Some((crate::util::time::service_day_start(d, DEFAULT_TZ) + secs) as u64)
}

pub fn alert_feed(rows: &Value, ts: u64) -> FeedMessage {
	use crate::realtime::gtfsrt::{Alert, Period, Translated};
	let mut feed = FeedMessage { timestamp: ts, ..Default::default() };
	for m in arr(rows) {
		let title = strip_html(&st(&m[1]));
		let text = strip_html(&st(&m[2]));
		if title.is_empty() && text.is_empty() {
			continue;
		}
		let start = epoch_of(&st(&m[3]), &st(&m[4]));
		let end = epoch_of(&st(&m[5]), if st(&m[6]).is_empty() { "23:59" } else { m[6].as_str().unwrap_or("23:59") });
		let effect = match st(&m[7]).as_str() {
			"O" => 4,
			"W" => 7,
			_ => 8,
		};
		let tr = |t: String| vec![Translated { text: t, lang: "sk".into() }];
		feed.alerts.push(Alert {
			id: i(&m[0]).to_string(),
			periods: if start.is_some() || end.is_some() { vec![Period { start, end }] } else { vec![] },
			effect: Some(effect),
			header: tr(if title.is_empty() { text.lines().next().unwrap_or_default().to_string() } else { title }),
			description: tr(text),
			url: vec![Translated { text: "https://www.mybus.dpmz.sk".into(), lang: "sk".into() }],
			..Default::default()
		});
	}
	feed
}

pub async fn alerts(base: &str) -> Result<FeedMessage, String> {
	let rows = get_json(base, "GetDispatcherMessages").await?;
	Ok(alert_feed(&rows, now_ms() / 1000))
}

/// A live departure from the City of Žilina's open data (opendata.zilina.sk, ODbL), which serves the
/// same DPMŽ dispatch data as MyBus. Used when MyBus does not answer.
#[derive(Debug, Clone)]
pub struct CityDeparture {
	pub line: String,
	pub scheduled: i64,
	pub predicted: i64,
}

pub const CITY_API: &str = "https://opendata.zilina.sk/api/datasets/v1/public-transport/stops/list";

/// Live departures of one stop from the city's API: only those of a vehicle that is running that
/// very trip right now (a vehicle's later trips are only planned, not predicted).
pub fn parse_city_departures(v: &Value) -> Vec<CityDeparture> {
	let ts = |x: &Value| x.as_str().and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok()).map(|d| d.timestamp());
	let mut out = vec![];
	for d in v.get(0).and_then(|s| s["departures"].as_array()).cloned().unwrap_or_default() {
		let veh = &d["vehicle"];
		if !veh.is_object() || veh["tripId"].as_str().is_none() || veh["tripId"] != d["tripId"] {
			continue;
		}
		if let (Some(line), Some(scheduled), Some(predicted)) = (d["routeShortName"].as_str(), ts(&d["scheduleTime"]), ts(&d["realTime"])) {
			out.push(CityDeparture { line: line.trim().to_string(), scheduled, predicted });
		}
	}
	out
}

pub async fn city_departures(stop: &str) -> Result<(Vec<CityDeparture>, i64), String> {
	if !stop.bytes().all(|b| b.is_ascii_digit()) {
		return Err("stop".into());
	}
	let url = crate::gtfs::source::upstream(&format!("{CITY_API}?stopId={stop}&extras=%7B%22departures%22%3Atrue%7D"));
	let started = now_ms();
	let res = http_client().get(&url).timeout(Duration::from_secs(8)).send().await.map_err(|e| e.to_string())?;
	crate::rt::note(&url, res.status().as_u16(), started, None);
	if !res.status().is_success() {
		return Err(format!("city API: HTTP {}", res.status().as_u16()));
	}
	let age = res.headers().get("age").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<i64>().ok()).unwrap_or(0).clamp(0, 60);
	let bytes = res.bytes().await.map_err(|e| e.to_string())?;
	let v: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
	Ok((parse_city_departures(&v), now() - age))
}

#[derive(Debug, Clone, PartialEq)]
pub struct StopPrediction {
	pub trip: String,
	pub stop: String,
	pub seq: Option<i32>,
	pub secs: i64,
}

fn attr<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
	let key = format!(" {name}=\"");
	let a = tag.find(&key)? + key.len();
	let b = tag[a..].find('"')? + a;
	Some(tag[a..b].trim())
}

pub fn parse_next_departures(xml: &str, stop: &str) -> Vec<StopPrediction> {
	xml.split("<D ")
		.skip(1)
		.filter_map(|rest| {
			let tag = format!(" {}", rest.split("/>").next()?);
			let vehicle = attr(&tag, "n")?;
			if vehicle.is_empty() || vehicle == "0" {
				return None;
			}
			let trip = attr(&tag, "iks")?;
			if trip.is_empty() || trip == "0" {
				return None;
			}
			Some(StopPrediction { trip: trip.to_string(), stop: attr(&tag, "ip").filter(|s| !s.is_empty()).unwrap_or(stop).to_string(), seq: None, secs: attr(&tag, "vr")?.parse().ok()? })
		})
		.collect()
}

pub fn parse_vehicle_timetable(xml: &str, trip: &str) -> Vec<StopPrediction> {
	xml.split("<Stop ")
		.skip(1)
		.filter_map(|rest| {
			let tag = format!(" {}", rest.split("/>").next()?);
			Some(StopPrediction { trip: trip.to_string(), stop: attr(&tag, "id")?.to_string(), seq: attr(&tag, "lp").and_then(|x| x.parse().ok()), secs: attr(&tag, "s")?.parse().ok()? })
		})
		.collect()
}

async fn get_live(base: &str, path: &str) -> Result<(String, i64), String> {
	let url = crate::gtfs::source::upstream(&format!("{}/Home/{}", base.trim_end_matches('/'), path));
	let started = now_ms();
	match http_client().get(&url).header("x-requested-with", "XMLHttpRequest").timeout(Duration::from_secs(8)).send().await {
		Ok(r) if r.status().is_success() => {
			crate::rt::note(&url, r.status().as_u16(), started, None);
			let age = r.headers().get("age").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<i64>().ok()).unwrap_or(0).clamp(0, 60);
			let at = crate::util::time::now() - age;
			r.text().await.map(|t| (t, at)).map_err(|e| e.to_string())
		}
		Ok(r) => {
			crate::rt::note(&url, r.status().as_u16(), started, None);
			Err(format!("{path}: HTTP {}", r.status().as_u16()))
		}
		Err(e) => {
			crate::rt::note(&url, 0, started, Some(e.to_string()));
			Err(format!("{path}: {e}"))
		}
	}
}

pub async fn next_departures(base: &str, stop: &str) -> Result<(Vec<StopPrediction>, i64), String> {
	let (xml, at) = get_live(base, &format!("GetNextDepartues?busStopId={stop}")).await?;
	if !xml.contains("<Departures") {
		return Err("GetNextDepartues: unexpected answer".into());
	}
	Ok((parse_next_departures(&xml, stop), at))
}

pub async fn vehicle_timetable(base: &str, vehicle: &str, trip: &str) -> Result<(Vec<StopPrediction>, i64), String> {
	let (xml, at) = get_live(base, &format!("CNR_GetVehicleTimeTable?n={vehicle}")).await?;
	if !xml.contains("<Schedules") {
		return Err("CNR_GetVehicleTimeTable: unexpected answer".into());
	}
	Ok((parse_vehicle_timetable(&xml, trip), at))
}

#[cfg(test)]
mod tests {
	#[test]
	fn city_departures_only_from_vehicles_on_that_trip() {
		let v: serde_json::Value = serde_json::from_str(r#"[{"stopId":"706","departures":[
			{"tripId":"701_335","routeShortName":"3","scheduleTime":"2026-12-14T12:15:00.000Z","realTime":"2026-12-14T12:15:14.000Z","vehicle":{"tripId":"701_335"}},
			{"tripId":"701_999","routeShortName":"4","scheduleTime":"2026-12-14T12:40:00.000Z","realTime":"2026-12-14T12:40:00.000Z","vehicle":{"tripId":"701_998"}},
			{"tripId":"701_777","routeShortName":"5","scheduleTime":"2026-12-14T12:50:00.000Z","realTime":"2026-12-14T12:50:00.000Z"}
		]}]"#).unwrap();
		let d = super::parse_city_departures(&v);
		assert_eq!(d.len(), 1);
		assert_eq!(d[0].line, "3");
		assert_eq!(d[0].predicted - d[0].scheduled, 14);
		assert_eq!(d[0].scheduled, 1797250500);
	}

	#[test]
	fn parses_dispatcher_messages() {
		let rows = serde_json::json!([[7, "Výluka <b>linky 22</b>", "Linka ide odklonom.<br />Ďakujeme", "14.12.2026", "08:00", "15.12.2026", "", "O", 0]]);
		let f = alert_feed(&rows, 1);
		let a = &f.alerts[0];
		assert_eq!(a.header[0].text, "Výluka linky 22");
		assert_eq!(a.description[0].text, "Linka ide odklonom.\nĎakujeme");
		assert_eq!(a.effect, Some(4));
		assert!(a.periods[0].start.unwrap() < a.periods[0].end.unwrap());
	}

	use super::*;

	#[test]
	fn names_and_headsigns() {
		assert_eq!(base_name("Centrálna, »Solinky"), "Centrálna");
		assert_eq!(base_name("Hurbanova, Úrad práce"), "Hurbanova, Úrad práce");
		assert_eq!(spaced_caps("S O L I N K Y centrum-Fakultná nem.-Bôrik").as_deref(), Some("Solinky"));
		assert_eq!(headsign("Brodno-Bytčica", "Brodno", "Bytčica"), "Bytčica");
		assert_eq!(headsign("S O L I N K Y centrum", "Jaseňová", "Jaseňová"), "Solinky");
	}

	#[test]
	fn parses_vehicle_xml() {
		let xml = r#"<VL xmlns=""><p>[301, 301, "3    ", "B", "T", 6946, 10, 798, 21, 18.74486, 49.22697, 18.74486, 49.22697, -20, "-00:00:20", 1, "18:22", 3041,"19:06","5    ","D","P",0, "R", "T,K,N,Z","S O L I N K Y","H&amp;#193;LKOVA", 109.93,0]</p><p>[278, 278, "", "", "", 0, 0, 0, 0, 18.74613, 49.19955, 18.74613, 49.19955, 276, "00:04:36", 6, "", 3131,"18:42","3    ","B","T",276, "R", "T,K,N,Z","","x", -1.00,0]</p></VL>"#;
		let rows = parse_vehicles(xml);
		assert_eq!(rows.len(), 2);
		assert_eq!(st(&rows[0][26]), "HÁLKOVA");
		let feed = vehicle_feed(&rows, 100);
		assert_eq!(feed.vehicles.len(), 2);
		let run = &feed.trip_updates[0];
		assert_eq!(run.trip.route_id.as_deref(), Some("3"));
		assert_eq!(run.trip.start_time.as_deref(), Some("18:22:00"));
		assert_eq!(run.stops[0].seq, Some(10));
		assert_eq!(run.delay, Some(20));
		let wait = &feed.trip_updates[1];
		assert_eq!(wait.trip.start_time.as_deref(), Some("18:42:00"));
		assert_eq!(wait.delay, Some(0));
		assert_eq!(feed.vehicles[1].bearing, None);
		assert_eq!(feed.vehicles[0].bearing.map(|b| b.round()), Some(290.0));
		assert_eq!(feed.vehicles[0].features, vec!["low-floor", "air-conditioning"]);
		assert_eq!(feed.vehicles[0].continues_as.as_deref(), Some("5 → Hálkova"));
	}

	#[test]
	fn assembles_times_with_reference() {
		let stops = vec![1, 2, 3, 4];
		let mut at = HashMap::new();
		at.insert(1, vec![600]);
		at.insert(2, vec![603]);
		let reference = vec![Some(100), Some(103), Some(106), Some(110)];
		assert_eq!(assemble(&stops, &at, &reference), vec![Some(600), Some(603), Some(606), Some(610)]);
	}

	#[test]
	fn parses_stop_predictions() {
		let xml = r#"<Departures time="08:49" i="255" xmlns="">
  <N />
  <D i="8264" di="371408" n="0" t="46560" r="1" d="DOPRAVNÝ PODNIK" dd="P" p="R" kn="    " vr="14807" m="3" v="12:56" vn="" iks="2361079" ip="255" />
  <D i="11362" di="371680" n="265" t="32160" r="6" d="H Á J I K" dd="T" p="R" kn="    " vr="407" m="2" v="6 min" vn="T,N,Z" iks="2363636" ip="255" />
</Departures>"#;
		let p = parse_next_departures(xml, "255");
		assert_eq!(p, vec![StopPrediction { trip: "2363636".into(), stop: "255".into(), seq: None, secs: 407 }]);
	}

	#[test]
	fn parses_vehicle_predictions() {
		let xml = r#"<Schedules id="11362" nr="6" type="B" o="H Á J I K" xmlns="">
  <Stop lp="8" id="127" name="ŽELEZNIČNÁ STANICA" th="" tm="&lt;1min" s="28" m="1" />
  <Stop lp="11" id="255" name="HÁLKOVA" th="" tm="6 min" s="388" m="2" />
</Schedules>"#;
		let p = parse_vehicle_timetable(xml, "2363636");
		assert_eq!(p.len(), 2);
		assert_eq!(p[1], StopPrediction { trip: "2363636".into(), stop: "255".into(), seq: Some(11), secs: 388 });
	}

	#[test]
	fn holidays() {
		assert!(is_holiday(20261225));
		assert!(is_holiday(20270326));
		assert!(is_holiday(20270329));
		assert!(!is_holiday(20261214));
		assert!(!is_holiday(20260915));
		assert!(is_holiday(20270915));
	}

	#[test]
	fn days_ahead() {
		let days: BTreeMap<String, String> = ["PC", "PL", "SN"].iter().map(|c| (c.to_string(), String::new())).collect();
		let code = |d| day_code(d, 20261217, None, &days).unwrap();
		assert_eq!((code(20261222).as_str(), code(20261223).as_str(), code(20261224).as_str()), ("PC", "PL", "SN"));
		assert_eq!((code(20261228).as_str(), code(20261231).as_str(), code(20270104).as_str(), code(20270108).as_str()), ("SN", "SN", "PL", "PC"));
		assert_eq!((code(20270201).as_str(), code(20270202).as_str(), code(20270217).as_str(), code(20270220).as_str()), ("PL", "PC", "PL", "SN"));
	}

	#[test]
	fn christmas_trips() {
		let run = |line: &'static str, day: &'static str, headsign: &'static str, calls: &[(&str, i32)]| Run { line, day, headsign, calls: calls.iter().map(|c| (c.0.to_string(), c.1)).collect() };
		let eve = 20261224;
		assert!(runs_on(eve, "SN", &run("3", "SN", "Solinky", &[("Jaseňová", 802)])));
		assert!(!runs_on(eve, "SN", &run("3", "SN", "Solinky", &[("Jaseňová", 832)])));
		assert!(!runs_on(eve, "SN", &run("3", "PC", "Solinky", &[("Jaseňová", 600)])));
		assert!(!runs_on(eve, "SN", &run("26", "SN", "x", &[("Dolná", 600)])));
		assert!(runs_on(eve, "SN", &run("21", "SN", "Považský Chlmec", &[("Bánová", 1080), ("Hurbanova", 1098)])));
		assert!(!runs_on(eve, "SN", &run("21", "SN", "Považský Chlmec", &[("Bánová", 1110), ("Hurbanova", 1128)])));
		assert!(runs_on(20261228, "SN", &run("26", "PL", "x", &[("Dolná", 600)])));
		assert!(!runs_on(20261228, "SN", &run("26", "SN", "x", &[("Dolná", 600)])));
		assert!(!runs_on(20270101, "SN", &run("4", "SN", "x", &[("Fatranská", 300)])));
		assert!(runs_on(20270101, "SN", &run("4", "SN", "x", &[("Fatranská", 371)])));
	}
}
