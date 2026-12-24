use crate::config::config;
use crate::core::dto::{DepartureDto, RtInfo, StopDto};
use crate::core::provider::Provider;
use crate::core::registry::Registry;
use crate::util::geo::distance;
use crate::util::text::{natural_cmp, normalize};
use crate::util::time::now;
use futures::future::join_all;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

pub type Query = HashMap<String, String>;

pub struct ApiError {
	pub status: u16,
	pub code: String,
	pub message: String,
}

pub fn fail(status: u16, code: &str) -> ApiError {
	ApiError { status, code: code.into(), message: code.into() }
}

fn internal(message: String) -> ApiError {
	ApiError { status: 500, code: "internal".into(), message }
}

pub struct Reply {
	pub body: Vec<u8>,
	pub cache: Option<&'static str>,
}

pub fn reply<T: Serialize>(v: &T) -> Result<Reply, ApiError> {
	Ok(Reply { body: serde_json::to_vec(v).map_err(|e| internal(e.to_string()))?, cache: None })
}

fn cached<T: Serialize>(v: &T, cache: &'static str) -> Result<Reply, ApiError> {
	let mut r = reply(v)?;
	r.cache = Some(cache);
	Ok(r)
}

pub fn error_body(e: &ApiError) -> Vec<u8> {
	serde_json::to_vec(&json!({ "Error": e.code, "Message": e.message })).unwrap()
}

fn ids(q: &Query, key: &str) -> Vec<String> {
	q.get(key).map(|v| v.split(',').filter(|s| !s.is_empty()).map(String::from).collect()).unwrap_or_default()
}

fn num(q: &Query, key: &str) -> Option<f64> {
	q.get(key).and_then(|v| v.trim().parse::<f64>().ok()).filter(|v| v.is_finite())
}

fn category(q: &Query) -> Option<&str> {
	q.get("category").map(|s| s.as_str()).filter(|s| !s.is_empty())
}

fn refresh_hint(providers: &[Arc<Provider>], vehicles: bool) -> u64 {
	let mut min = 120;
	for p in providers {
		let s = if vehicles { &p.rt_vp } else { &p.rt_tu };
		if let Some(s) = s {
			min = min.min(s.refresh_sec);
		}
	}
	min
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "PascalCase")]
struct ErrorItem {
	provider: String,
	error: String,
}

async fn settle<T, F, Fut>(providers: &[Arc<Provider>], f: F) -> (Vec<T>, Vec<ErrorItem>)
where
	F: Fn(Arc<Provider>) -> Fut,
	Fut: std::future::Future<Output = Result<Vec<T>, String>>,
{
	let res = join_all(providers.iter().map(|p| f(p.clone()))).await;
	let mut values = vec![];
	let mut errors = vec![];
	for (p, r) in providers.iter().zip(res) {
		match r {
			Ok(v) => values.extend(v),
			Err(e) => errors.push(ErrorItem { provider: p.id().to_string(), error: e }),
		}
	}
	(values, errors)
}

#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
struct Place {
	key: String,
	name: String,
	lat: f64,
	lon: f64,
	#[serde(skip_serializing_if = "Option::is_none")]
	dist: Option<i64>,
	modes: Vec<&'static str>,
	stops: Vec<String>,
	lines: Vec<crate::core::dto::LineBadge>,
	providers: Vec<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	departures: Option<Vec<DepartureDto>>,
}

fn group_places(stops: Vec<StopDto>, at: Option<(f64, f64)>) -> Vec<Place> {
	let mut places: Vec<Place> = vec![];
	for s in stops {
		let key = normalize(&s.name);
		let idx = places.iter().position(|x| x.key == key && distance(x.lat, x.lon, s.lat, s.lon) < 250.0);
		let p = match idx {
			Some(i) => &mut places[i],
			None => {
				places.push(Place { key, name: s.name.clone(), lat: s.lat, lon: s.lon, dist: s.dist, modes: vec![], stops: vec![], lines: vec![], providers: vec![], departures: None });
				places.last_mut().unwrap()
			}
		};
		p.stops.push(s.id.clone());
		if !p.providers.contains(&s.provider) {
			p.providers.push(s.provider.clone());
		}
		for m in s.modes.unwrap_or_default() {
			if !p.modes.contains(&m) {
				p.modes.push(m);
			}
		}
		for l in s.lines.unwrap_or_default() {
			if !p.lines.iter().any(|x| x.name == l.name && x.mode == l.mode) {
				p.lines.push(l);
			}
		}
		if let Some(d) = s.dist {
			if p.dist.map(|x| d < x).unwrap_or(true) {
				p.dist = Some(d);
			}
		}
	}
	if let Some((la, lo)) = at {
		for p in &mut places {
			p.dist = Some(distance(la, lo, p.lat, p.lon).round() as i64);
		}
	}
	places
}

struct DepResult {
	items: Vec<DepartureDto>,
	stops: Vec<StopDto>,
	realtime: Vec<RtInfo>,
	errors: Vec<ErrorItem>,
	providers: Vec<Arc<Provider>>,
}

async fn departures_for(registry: &Registry, stop_ids: &[String], from: i64, limit: usize, window: i64, arrivals: bool) -> Result<DepResult, ApiError> {
	let mut jobs = vec![];
	let mut providers: Vec<Arc<Provider>> = vec![];
	for id in stop_ids {
		let (pid, sid) = id.split_once(':').ok_or_else(|| fail(400, "bad-stop"))?;
		let Some(p) = registry.get(pid) else { continue };
		if !providers.iter().any(|x| x.id() == p.id()) {
			providers.push(p.clone());
		}
		jobs.push((p, sid.to_string()));
	}
	let res = join_all(jobs.iter().map(|(p, sid)| p.departures(sid, from, limit, window, arrivals))).await;
	let mut out = DepResult { items: vec![], stops: vec![], realtime: vec![], errors: vec![], providers };
	let mut rt_seen = HashSet::new();
	for ((p, _), r) in jobs.iter().zip(res) {
		match r {
			Ok(r) => {
				out.items.extend(r.items);
				if let Some(s) = r.stop {
					out.stops.push(s);
				}
				if let Some(mut rt) = r.realtime {
					if rt_seen.insert(p.id().to_string()) {
						rt.provider = Some(p.id().to_string());
						out.realtime.push(rt);
					}
				}
			}
			Err(e) => out.errors.push(ErrorItem { provider: p.id().to_string(), error: e }),
		}
	}
	let mut seen = HashSet::new();
	out.items.retain(|d| seen.insert(d.id.clone()));
	out.items.sort_by_key(|d| d.predicted.unwrap_or(d.scheduled));
	out.items.truncate(limit);
	Ok(out)
}

fn partial(providers: &[Arc<Provider>]) -> Vec<&str> {
	providers.iter().filter(|p| p.incomplete()).map(|p| p.id()).collect()
}

fn not_yet(providers: &[Arc<Provider>]) -> Vec<Value> {
	providers.iter().filter_map(|p| p.starts().map(|d| json!({ "Id": p.id(), "From": d }))).collect()
}

fn health() -> Result<Reply, ApiError> {
	reply(&json!({ "Ok": true, "Time": now() }))
}

fn catalog(reg: &Registry) -> Result<Reply, ApiError> {
	let mut c = reg.catalog();
	c["Map"] = json!({ "Light": config().map_style_light, "Dark": config().map_style_dark });
	c["Time"] = json!(now());
	cached(&c, "public, max-age=60")
}

fn status(reg: &Registry, q: &Query) -> Result<Reply, ApiError> {
	let list: Vec<Value> = reg
		.select(&ids(q, "providers"), None)
		.iter()
		.map(|p| {
			let mut v = serde_json::to_value(p.status()).unwrap();
			v["Id"] = json!(p.id());
			v
		})
		.collect();
	reply(&list)
}

async fn nearby(reg: &Arc<Registry>, q: &Query) -> Result<Reply, ApiError> {
	let (Some(lat), Some(lon)) = (num(q, "lat"), num(q, "lon")) else { return Err(fail(400, "bad-location")) };
	let radius = num(q, "radius").filter(|r| *r > 0.0).unwrap_or(800.0).min(3000.0);
	let providers = reg.select(&ids(q, "providers"), category(q));
	let (stops, errors) = settle(&providers, |p| async move { p.nearby(lat, lon, radius, 25).await }).await;
	let mut places = group_places(stops, Some((lat, lon)));
	places.sort_by_key(|p| p.dist.unwrap_or(i64::MAX));
	places.truncate(num(q, "limit").map(|v| v as usize).filter(|v| *v > 0).unwrap_or(12));
	let n = num(q, "departures").map(|v| v as usize).unwrap_or(0).min(5);
	if n > 0 {
		let t = now();
		let deps = join_all(places.iter().map(|pl| {
			let reg = reg.clone();
			let stops = pl.stops.clone();
			async move { departures_for(&reg, &stops, t, n, 2 * 3600, false).await.map(|r| r.items).unwrap_or_default() }
		}))
		.await;
		for (pl, d) in places.iter_mut().zip(deps) {
			pl.departures = Some(d);
		}
	}
	let refresh = if n > 0 { refresh_hint(&providers, false).min(30) } else { 300 };
	reply(&json!({ "Places": places, "Errors": errors, "Time": now(), "Refresh": refresh }))
}

async fn search(reg: &Registry, q: &Query) -> Result<Reply, ApiError> {
	let text = q.get("q").map(|x| x.trim().to_string()).unwrap_or_default();
	if text.chars().count() < 2 {
		return reply(&json!({ "Places": [] }));
	}
	let providers = reg.select(&ids(q, "providers"), category(q));
	let tq = text.clone();
	let (stops, errors) = settle(&providers, |p| {
		let tq = tq.clone();
		async move { p.search(&tq, 15).await }
	})
	.await;
	let at = match (num(q, "lat"), num(q, "lon")) {
		(Some(a), Some(b)) => Some((a, b)),
		_ => None,
	};
	let mut places = group_places(stops, at);
	let nq = normalize(&text);
	// The name of a town means its stations first, not the closest stop that happens to start with it.
	let rank = |p: &Place| {
		let Some(rest) = p.key.strip_prefix(nq.as_str()) else { return 4 };
		// "ko" is the start of many names, not the name of a town.
		if rest.starts_with(|c: char| c.is_alphanumeric()) {
			return 3;
		}
		let has = |list: &[&str]| rest.split(|c: char| !c.is_alphanumeric()).any(|w| list.contains(&w));
		if rest.is_empty() {
			0
		} else if has(&["hl", "hbf", "keleti"]) {
			1
		} else if p.modes.contains(&"train") || has(&["as", "aut", "autobusova", "zel", "zeleznicna"]) {
			2
		} else {
			3
		}
	};
	places.sort_by(|a, b| {
		rank(a).cmp(&rank(b)).then_with(|| if at.is_some() { a.dist.cmp(&b.dist) } else { natural_cmp(&a.name, &b.name) })
	});
	places.truncate(20);
	cached(&json!({ "Places": places, "Errors": errors }), "public, max-age=300")
}

fn bbox(q: &Query) -> Result<Vec<f64>, ApiError> {
	let b: Vec<f64> = q.get("bbox").map(|v| v.split(',').filter_map(|x| x.trim().parse().ok()).collect()).unwrap_or_default();
	if b.len() != 4 || !b.iter().all(|x| x.is_finite()) {
		return Err(fail(400, "bad-bbox"));
	}
	Ok(b)
}

async fn stops_abroad(reg: &Registry, q: &Query) -> Result<Reply, ApiError> {
	let providers = reg.select(&ids(q, "providers"), None);
	let (stops, errors) = settle(&providers, |p| async move { p.abroad().await }).await;
	let list: Vec<Value> = stops.into_iter().map(|(x, n)| json!({ "Id": x.id, "Name": x.name, "Lat": x.lat, "Lon": x.lon, "Modes": x.modes, "Lines": n })).collect();
	reply(&json!({ "Stops": list, "Errors": errors }))
}

async fn stops_box(reg: &Registry, q: &Query) -> Result<Reply, ApiError> {
	let b = bbox(q)?;
	let (south, west, north, east) = (b[0], b[1], b[2], b[3]);
	if (north - south) * (east - west) > 0.06 {
		return reply(&json!({ "Stops": [], "TooLarge": true }));
	}
	let providers = reg.select(&ids(q, "providers"), category(q));
	let children = q.get("children").map(|v| v == "1").unwrap_or(false);
	let (stops, errors) = settle(&providers, |p| async move { p.in_box(south, west, north, east, 500, children).await }).await;
	let list: Vec<Value> = stops.into_iter().map(|x| {
		let mut v = json!({ "Id": x.id, "Name": x.name, "Lat": x.lat, "Lon": x.lon, "Modes": x.modes });
		if let Some(h) = x.heading {
			v["Heading"] = json!(h);
		}
		v
	}).collect();
	let out = json!({ "Stops": list, "Errors": errors });
	if errors.is_empty() { cached(&out, "public, max-age=600") } else { reply(&out) }
}

async fn major(reg: &Registry, q: &Query) -> Result<Reply, ApiError> {
	let providers = reg.select(&ids(q, "providers"), category(q));
	let (stops, errors) = settle(&providers, |p| async move {
		let n = match p.def.category {
			"rail" => 30,
			"regional" => 8,
			_ => 22,
		};
		p.major(n).await
	})
	.await;
	cached(&json!({ "Stops": stops, "Errors": errors }), "public, max-age=3600")
}

async fn departures(reg: &Registry, q: &Query) -> Result<Reply, ApiError> {
	let stops = ids(q, "stops");
	if stops.is_empty() {
		return Err(fail(400, "bad-stops"));
	}
	let stops: Vec<String> = stops.into_iter().take(12).collect();
	let from = num(q, "from").map(|v| v as i64).unwrap_or_else(now);
	let limit = num(q, "limit").map(|v| v as usize).filter(|v| *v > 0).unwrap_or(30).min(80);
	let window = num(q, "window").map(|v| v as i64).filter(|v| *v > 0).unwrap_or(4 * 3600).min(24 * 3600);
	let arrivals = q.get("mode").map(|m| m == "arr").unwrap_or(false);
	let r = departures_for(reg, &stops, from, limit, window, arrivals).await?;
	reply(&json!({ "Items": r.items, "Stops": r.stops, "Realtime": r.realtime, "Errors": r.errors, "Incomplete": partial(&r.providers), "NotYet": not_yet(&r.providers), "Time": now(), "Refresh": refresh_hint(&r.providers, false) }))
}

async fn timetable(reg: &Registry, q: &Query) -> Result<Reply, ApiError> {
	use crate::util::time::{add_days, date_key, service_day_start, DEFAULT_TZ};
	let stops: Vec<String> = ids(q, "stops").into_iter().take(12).collect();
	if stops.is_empty() {
		return Err(fail(400, "bad-stops"));
	}
	let today = date_key(now(), DEFAULT_TZ);
	let date = num(q, "date").map(|v| v as u32).filter(|d| *d > 20000101 && *d < 21000101).unwrap_or(today);
	let start = service_day_start(date, DEFAULT_TZ);
	let end = service_day_start(add_days(date, 1), DEFAULT_TZ);
	let r = departures_for(reg, &stops, start, 3000, end - start, false).await?;
	let items: Vec<Value> = r.items.iter().filter(|d| d.scheduled >= start && d.scheduled < end).map(|d| json!({ "Time": d.scheduled, "Line": d.line, "Headsign": d.headsign, "Number": d.number, "Provider": d.provider, "Trip": d.trip, "Seq": d.seq, "Stop": d.stop, "Start": d.start, "Risk": d.risk })).collect();
	reply(&json!({ "Date": date, "Items": items, "Stops": r.stops, "Errors": r.errors, "Incomplete": partial(&r.providers), "NotYet": not_yet(&r.providers), "Time": now() }))
}

async fn trip(reg: &Registry, provider: &str, r: &str, q: &Query) -> Result<Reply, ApiError> {
	let p = reg.get(provider).ok_or_else(|| fail(404, "provider"))?;
	let live = q.get("static").map(|v| v != "1").unwrap_or(true);
	let t = p.trip_with(r, live).await.map_err(internal)?.ok_or_else(|| fail(404, "trip"))?;
	let mut v = serde_json::to_value(&t).unwrap();
	v["Time"] = json!(now());
	v["Refresh"] = json!(refresh_hint(&[p.clone()], false).min(refresh_hint(&[p], true)));
	reply(&v)
}

async fn trips_search(reg: &Registry, q: &Query) -> Result<Reply, ApiError> {
	let providers = reg.select(&ids(q, "providers"), category(q));
	let text = q.get("q").cloned().unwrap_or_default();
	let (mut trips, _) = settle(&providers, |p| {
		let text = text.clone();
		async move { p.search_trips(&text, 15).await }
	})
	.await;
	trips.sort_by_key(|t| t.departure);
	trips.truncate(30);
	reply(&json!({ "Trips": trips }))
}

async fn vehicles(reg: &Registry, q: &Query) -> Result<Reply, ApiError> {
	let b = bbox(q)?;
	let bbox = [b[0], b[1], b[2], b[3]];
	let providers = reg.select(&ids(q, "providers"), category(q));
	let estimated = q.get("estimated").map(|v| v == "1").unwrap_or(false);
	let area = (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]);
	let est = estimated && area < 25.0;
	let usable: Vec<Arc<Provider>> = providers.into_iter().filter(|p| p.rt_vp.is_some() || est).collect();
	let (list, errors) = settle(&usable, |p| async move { p.vehicles(bbox, est, 1500).await }).await;
	let any_live = list.iter().any(|v| v.kind == "live");
	let live: Vec<&str> = usable.iter().filter(|p| p.rt_vp.is_some()).map(|p| p.id()).collect();
	let pending = usable.iter().any(|p| p.rt_vp.is_some() && p.live_pending());
	let refresh = if pending { 3 } else if any_live { refresh_hint(&usable, true) } else { 30 };
	reply(&json!({ "Vehicles": list, "Errors": errors, "Time": now(), "Refresh": refresh, "Live": live }))
}

async fn disruptions(reg: &Registry, q: &Query) -> Result<Reply, ApiError> {
	let providers: Vec<Arc<Provider>> = reg.select(&ids(q, "providers"), category(q)).into_iter().filter(|p| p.rt_alerts.is_some() || p.rt_tu.is_some()).collect();
	let threshold = num(q, "threshold").filter(|v| *v > 0.0).unwrap_or(10.0) as i64 * 60;
	let (items, errors) = settle(&providers, |p| async move { p.disruptions(threshold).await }).await;
	reply(&json!({ "Items": items, "Errors": errors, "Time": now(), "Refresh": 120 }))
}

async fn lines(reg: &Registry, q: &Query) -> Result<Reply, ApiError> {
	let providers = reg.select(&ids(q, "providers"), category(q));
	let (lines, errors) = settle(&providers, |p| async move { p.lines().await }).await;
	cached(&json!({ "Lines": lines, "Errors": errors }), "public, max-age=900")
}

async fn line(reg: &Registry, provider: &str, route: &str) -> Result<Reply, ApiError> {
	let p = reg.get(provider).ok_or_else(|| fail(404, "provider"))?;
	let l = p.line(route).await.map_err(internal)?;
	cached(&l.ok_or_else(|| fail(404, "line"))?, "public, max-age=900")
}

async fn plan_route(reg: &Registry, q: &Query) -> Result<Reply, ApiError> {
	let (Some(from), Some(to)) = (q.get("from"), q.get("to")) else { return Err(fail(400, "bad-places")) };
	let limit = num(q, "limit").map(|v| v as usize).filter(|v| *v > 0).unwrap_or(5).min(12);
	let d = crate::planner::plan::PlanOptions::default();
	let ways = |k: &str| -> Vec<(String, f64)> { ids(q, k).iter().take(600).filter_map(|x| x.rsplit_once('~').and_then(|(id, m)| Some((id.to_string(), m.parse::<f64>().ok().filter(|m| (0.0..=10000.0).contains(m))?)))).collect() };
	let o = crate::planner::plan::PlanOptions {
		max_transfers: num(q, "transfers").map(|v| v as usize).unwrap_or(d.max_transfers).min(4),
		max_walk: num(q, "walk").filter(|v| *v >= 100.0).unwrap_or(d.max_walk).min(3000.0),
		walk_factor: num(q, "pace").filter(|v| *v > 0.0).unwrap_or(1.0).clamp(0.6, 2.0),
		min_transfer: num(q, "change").map(|v| v as i32).unwrap_or(d.min_transfer),
		modes: ids(q, "modes"),
		from_walk: ways("fromWalk"),
		to_walk: ways("toWalk"),
		change_walk: ids(q, "changeWalk").iter().take(60).filter_map(|x| {
			let mut p = x.split('~');
			Some((p.next()?.to_string(), p.next()?.to_string(), p.next()?.parse::<f64>().ok().filter(|m| m.is_finite())?))
		}).collect(),
	};
	let mut v = crate::planner::plan::plan_with(reg, from, to, num(q, "time").map(|t| t as i64), &ids(q, "providers"), limit, &o).await;
	v["Time"] = json!(now());
	reply(&v)
}

fn decode(s: &str) -> String {
	let b = s.as_bytes();
	let mut out = Vec::with_capacity(b.len());
	let mut i = 0;
	while i < b.len() {
		match b[i] {
			b'%' if i + 2 < b.len() => match u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or(""), 16) {
				Ok(v) => {
					out.push(v);
					i += 3;
					continue;
				}
				Err(_) => out.push(b'%'),
			},
			b'+' => out.push(b' '),
			c => out.push(c),
		}
		i += 1;
	}
	String::from_utf8_lossy(&out).into_owned()
}

pub fn parse_query(qs: &str) -> Query {
	qs.split('&').filter(|p| !p.is_empty()).map(|p| match p.split_once('=') {
		Some((k, v)) => (decode(k), decode(v)),
		None => (decode(p), String::new()),
	}).collect()
}

pub async fn handle(reg: &Arc<Registry>, path: &str, q: &Query) -> Result<Reply, ApiError> {
	let rest = path.strip_prefix("/api/").ok_or_else(|| fail(404, "not-found"))?;
	let parts: Vec<String> = rest.split('/').map(decode).collect();
	let p: Vec<&str> = parts.iter().map(|s| s.as_str()).collect();
	match p.as_slice() {
		["health"] => health(),
		["catalog"] => catalog(reg),
		["status"] => status(reg, q),
		["stops", "nearby"] => nearby(reg, q).await,
		["stops", "search"] => search(reg, q).await,
		["stops", "box"] => stops_box(reg, q).await,
		["stops", "abroad"] => stops_abroad(reg, q).await,
		["stops", "major"] => major(reg, q).await,
		["departures"] => departures(reg, q).await,
		["timetable"] => timetable(reg, q).await,
		["trips", "search"] => trips_search(reg, q).await,
		["trips", provider, r] => trip(reg, provider, r, q).await,
		["vehicles"] => vehicles(reg, q).await,
		["disruptions"] => disruptions(reg, q).await,
		["lines"] => lines(reg, q).await,
		["lines", provider, route] => line(reg, provider, route).await,
		["plan"] => plan_route(reg, q).await,
		["push", "key"] => reply(&json!({ "Key": null })),
		["debug"] => reply(&json!({ "Upstream": crate::rt::notes(num(q, "since").unwrap_or(0.0) as u64), "Time": crate::util::time::now_ms() })),
		_ => Err(fail(404, "not-found")),
	}
}
