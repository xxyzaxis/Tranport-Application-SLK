use super::server::{etag_of, send};
use crate::config::config;
use crate::core::dto::{DepartureDto, RtInfo, StopDto};
use crate::core::provider::Provider;
use crate::core::registry::Registry;
use crate::planner::plan::plan;
use crate::push::PushService;
use crate::util::geo::distance;
use crate::util::text::{natural_cmp, normalize};
use crate::util::time::now;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use axum::routing::{get, post};
use axum::Router;
use futures::future::join_all;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(Clone)]
pub struct AppState {
	pub registry: Arc<Registry>,
	pub push: Option<Arc<PushService>>,
}

type Q = Query<HashMap<String, String>>;

pub struct ApiError {
	status: StatusCode,
	code: String,
	message: String,
}

fn fail(status: u16, code: &str) -> ApiError {
	ApiError { status: StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_REQUEST), code: code.into(), message: code.into() }
}

struct Reply {
	body: Vec<u8>,
	cache: Option<&'static str>,
}

fn reply<T: Serialize>(v: &T) -> Result<Reply, ApiError> {
	Ok(Reply { body: serde_json::to_vec(v).map_err(|e| ApiError { status: StatusCode::INTERNAL_SERVER_ERROR, code: "internal".into(), message: e.to_string() })?, cache: None })
}

fn cached<T: Serialize>(v: &T, cache: &'static str) -> Result<Reply, ApiError> {
	let mut r = reply(v)?;
	r.cache = Some(cache);
	Ok(r)
}

fn finish(headers: &HeaderMap, r: Result<Reply, ApiError>) -> Response {
	match r {
		Ok(r) => {
			let cache = r.cache.unwrap_or("no-store");
			let etag = if cache.contains("max-age") { Some(etag_of(&r.body)) } else { None };
			send(headers, StatusCode::OK, r.body, "application/json; charset=utf-8", cache, etag, None, false)
		}
		Err(e) => {
			if e.status.as_u16() >= 500 {
				eprintln!("[server] {} {}", e.code, e.message);
			}
			send(headers, e.status, serde_json::to_vec(&json!({ "Error": e.code, "Message": e.message })).unwrap(), "application/json; charset=utf-8", "no-store", None, None, false)
		}
	}
}

fn ids(q: &HashMap<String, String>, key: &str) -> Vec<String> {
	q.get(key).map(|v| v.split(',').filter(|s| !s.is_empty()).map(String::from).collect()).unwrap_or_default()
}

fn num(q: &HashMap<String, String>, key: &str) -> Option<f64> {
	q.get(key).and_then(|v| v.trim().parse::<f64>().ok()).filter(|v| v.is_finite())
}

fn category(q: &HashMap<String, String>) -> Option<&str> {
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

async fn health(h: HeaderMap) -> Response {
	finish(&h, reply(&json!({ "Ok": true, "Time": now() })))
}

async fn catalog(State(s): State<AppState>, h: HeaderMap) -> Response {
	let mut c = s.registry.catalog();
	c["Map"] = json!({ "Light": config().map_style_light, "Dark": config().map_style_dark });
	c["Time"] = json!(now());
	finish(&h, cached(&c, "public, max-age=60"))
}

async fn status(State(s): State<AppState>, Query(q): Q, h: HeaderMap) -> Response {
	let list: Vec<Value> = s
		.registry
		.select(&ids(&q, "providers"), None)
		.iter()
		.map(|p| {
			let mut v = serde_json::to_value(p.status()).unwrap();
			v["Id"] = json!(p.id());
			v
		})
		.collect();
	finish(&h, reply(&list))
}

async fn nearby(State(s): State<AppState>, Query(q): Q, h: HeaderMap) -> Response {
	let r = async {
		let (Some(lat), Some(lon)) = (num(&q, "lat"), num(&q, "lon")) else { return Err(fail(400, "bad-location")) };
		let radius = num(&q, "radius").filter(|r| *r > 0.0).unwrap_or(800.0).min(3000.0);
		let providers = s.registry.select(&ids(&q, "providers"), category(&q));
		let (stops, errors) = settle(&providers, |p| async move { p.nearby(lat, lon, radius, 25).await }).await;
		let mut places = group_places(stops, Some((lat, lon)));
		places.sort_by_key(|p| p.dist.unwrap_or(i64::MAX));
		places.truncate(num(&q, "limit").map(|v| v as usize).filter(|v| *v > 0).unwrap_or(12));
		let n = num(&q, "departures").map(|v| v as usize).unwrap_or(0).min(5);
		if n > 0 {
			let t = now();
			let reg = s.registry.clone();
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
	.await;
	finish(&h, r)
}

async fn search(State(s): State<AppState>, Query(q): Q, h: HeaderMap) -> Response {
	let r = async {
		let text = q.get("q").map(|x| x.trim().to_string()).unwrap_or_default();
		if text.chars().count() < 2 {
			return reply(&json!({ "Places": [] }));
		}
		let providers = s.registry.select(&ids(&q, "providers"), category(&q));
		let tq = text.clone();
		let (stops, errors) = settle(&providers, |p| {
			let tq = tq.clone();
			async move { p.search(&tq, 15).await }
		})
		.await;
		let at = match (num(&q, "lat"), num(&q, "lon")) {
			(Some(a), Some(b)) => Some((a, b)),
			_ => None,
		};
		let mut places = group_places(stops, at);
		let nq = normalize(&text);
		places.sort_by(|a, b| {
			let pa = if a.key.starts_with(&nq) { 0 } else { 1 };
			let pb = if b.key.starts_with(&nq) { 0 } else { 1 };
			pa.cmp(&pb).then_with(|| if at.is_some() { a.dist.cmp(&b.dist) } else { natural_cmp(&a.name, &b.name) })
		});
		places.truncate(20);
		cached(&json!({ "Places": places, "Errors": errors }), "public, max-age=300")
	}
	.await;
	finish(&h, r)
}

async fn stops_box(State(s): State<AppState>, Query(q): Q, h: HeaderMap) -> Response {
	let r = async {
		let b: Vec<f64> = q.get("bbox").map(|v| v.split(',').filter_map(|x| x.trim().parse().ok()).collect()).unwrap_or_default();
		if b.len() != 4 || !b.iter().all(|x| x.is_finite()) {
			return Err(fail(400, "bad-bbox"));
		}
		let (south, west, north, east) = (b[0], b[1], b[2], b[3]);
		if (north - south) * (east - west) > 0.06 {
			return reply(&json!({ "Stops": [], "TooLarge": true }));
		}
		let providers = s.registry.select(&ids(&q, "providers"), category(&q));
		let children = q.get("children").map(|v| v == "1").unwrap_or(false);
		let (stops, _) = settle(&providers, |p| async move { p.in_box(south, west, north, east, 500, children).await }).await;
		let list: Vec<Value> = stops.into_iter().map(|x| json!({ "Id": x.id, "Name": x.name, "Lat": x.lat, "Lon": x.lon, "Modes": x.modes })).collect();
		cached(&json!({ "Stops": list }), "public, max-age=600")
	}
	.await;
	finish(&h, r)
}

async fn departures(State(s): State<AppState>, Query(q): Q, h: HeaderMap) -> Response {
	let r = async {
		let stops = ids(&q, "stops");
		if stops.is_empty() {
			return Err(fail(400, "bad-stops"));
		}
		let stops: Vec<String> = stops.into_iter().take(12).collect();
		let from = num(&q, "from").map(|v| v as i64).unwrap_or_else(now);
		let limit = num(&q, "limit").map(|v| v as usize).filter(|v| *v > 0).unwrap_or(30).min(80);
		let window = num(&q, "window").map(|v| v as i64).filter(|v| *v > 0).unwrap_or(4 * 3600).min(24 * 3600);
		let arrivals = q.get("mode").map(|m| m == "arr").unwrap_or(false);
		let r = departures_for(&s.registry, &stops, from, limit, window, arrivals).await?;
		reply(&json!({ "Items": r.items, "Stops": r.stops, "Realtime": r.realtime, "Errors": r.errors, "Time": now(), "Refresh": refresh_hint(&r.providers, false) }))
	}
	.await;
	finish(&h, r)
}

async fn timetable(State(s): State<AppState>, Query(q): Q, h: HeaderMap) -> Response {
	let r = async {
		let stops: Vec<String> = ids(&q, "stops").into_iter().take(12).collect();
		if stops.is_empty() {
			return Err(fail(400, "bad-stops"));
		}
		let today = crate::util::time::date_key(now(), crate::util::time::DEFAULT_TZ);
		let date = num(&q, "date").map(|v| v as u32).filter(|d| *d > 20000101 && *d < 21000101).unwrap_or(today);
		let start = crate::util::time::service_day_start(date, crate::util::time::DEFAULT_TZ);
		let end = crate::util::time::service_day_start(crate::util::time::add_days(date, 1), crate::util::time::DEFAULT_TZ);
		let r = departures_for(&s.registry, &stops, start, 3000, end - start, false).await?;
		let items: Vec<Value> = r.items.iter().filter(|d| d.scheduled >= start && d.scheduled < end).map(|d| json!({ "Time": d.scheduled, "Line": d.line, "Headsign": d.headsign, "Number": d.number, "Provider": d.provider, "Trip": d.trip, "Seq": d.seq, "Stop": d.stop })).collect();
		reply(&json!({ "Date": date, "Items": items, "Stops": r.stops, "Errors": r.errors, "Time": now() }))
	}
	.await;
	finish(&h, r)
}

fn release_asset(name: &str) -> Option<&'static str> {
	if name == "Spoje-Setup.exe" || name == "Spoje-x64.exe" {
		return Some("application/vnd.microsoft.portable-executable");
	}
	let variant = name.strip_prefix("Spoje-android-")?.strip_suffix(".apk")?;
	["light", "dark", "blue", "indigo"].contains(&variant).then_some("application/vnd.android.package-archive")
}

fn plain(status: u16, msg: &str) -> Response {
	Response::builder().status(status).header("content-type", "text/plain; charset=utf-8").body(axum::body::Body::from(msg.to_string())).unwrap()
}

async fn download(Path(file): Path<String>) -> Response {
	static GATE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
	let Some(mime) = release_asset(&file) else { return plain(404, "unknown file") };
	let dir = config().data_dir.join("releases");
	let path = dir.join(&file);
	let fresh = |p: &std::path::Path| std::fs::metadata(p).ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).is_some_and(|age| age.as_secs() < 6 * 3600);
	if !fresh(&path) {
		let _g = GATE.lock().await;
		if !fresh(&path) {
			let repo = std::env::var("RELEASE_REPO").ok().filter(|v| !v.is_empty()).unwrap_or_else(|| "xxyzaxis/Tranport-Application-SLK".into());
			let url = format!("https://github.com/{repo}/releases/latest/download/{file}");
			match crate::gtfs::source::http_client().get(&url).timeout(std::time::Duration::from_secs(300)).send().await {
				Ok(res) if res.status().is_success() => {
					if let Ok(bytes) = res.bytes().await {
						let _ = tokio::fs::create_dir_all(&dir).await;
						let part = dir.join(format!("{file}.part"));
						if tokio::fs::write(&part, &bytes).await.is_ok() {
							let _ = tokio::fs::rename(&part, &path).await;
						}
					}
				}
				Ok(res) if res.status().as_u16() == 404 && !path.exists() => return plain(404, "not published"),
				_ => {}
			}
		}
	}
	match tokio::fs::read(&path).await {
		Ok(bytes) => Response::builder()
			.header("content-type", mime)
			.header("content-length", bytes.len())
			.header("content-disposition", format!("attachment; filename=\"{file}\""))
			.header("cache-control", "no-store")
			.body(axum::body::Body::from(bytes))
			.unwrap(),
		Err(_) => plain(502, "download unavailable"),
	}
}

async fn trip(State(s): State<AppState>, Path((provider, r)): Path<(String, String)>, h: HeaderMap) -> Response {
	let res = async {
		let p = s.registry.get(&provider).ok_or_else(|| fail(404, "provider"))?;
		let t = p.trip(&r).await.map_err(|e| ApiError { status: StatusCode::INTERNAL_SERVER_ERROR, code: "internal".into(), message: e })?;
		let t = t.ok_or_else(|| fail(404, "trip"))?;
		let mut v = serde_json::to_value(&t).unwrap();
		v["Time"] = json!(now());
		v["Refresh"] = json!(refresh_hint(&[p.clone()], false).min(refresh_hint(&[p], true)));
		reply(&v)
	}
	.await;
	finish(&h, res)
}

async fn trips_search(State(s): State<AppState>, Query(q): Q, h: HeaderMap) -> Response {
	let providers = s.registry.select(&ids(&q, "providers"), category(&q));
	let text = q.get("q").cloned().unwrap_or_default();
	let (mut trips, _) = settle(&providers, |p| {
		let text = text.clone();
		async move { p.search_trips(&text, 15).await }
	})
	.await;
	trips.sort_by_key(|t| t.departure);
	trips.truncate(30);
	finish(&h, reply(&json!({ "Trips": trips })))
}

async fn vehicles(State(s): State<AppState>, Query(q): Q, h: HeaderMap) -> Response {
	let r = async {
		let b: Vec<f64> = q.get("bbox").map(|v| v.split(',').filter_map(|x| x.trim().parse().ok()).collect()).unwrap_or_default();
		if b.len() != 4 || !b.iter().all(|x| x.is_finite()) {
			return Err(fail(400, "bad-bbox"));
		}
		let bbox = [b[0], b[1], b[2], b[3]];
		let providers = s.registry.select(&ids(&q, "providers"), category(&q));
		let estimated = q.get("estimated").map(|v| v == "1").unwrap_or(false);
		let area = (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]);
		let est = estimated && area < 0.5;
		let usable: Vec<Arc<Provider>> = providers.into_iter().filter(|p| p.rt_vp.is_some() || est).collect();
		let (list, errors) = settle(&usable, |p| async move { p.vehicles(bbox, est, 1500).await }).await;
		let any_live = list.iter().any(|v| v.kind == "live");
		let live: Vec<&str> = usable.iter().filter(|p| p.rt_vp.is_some()).map(|p| p.id()).collect();
		let pending = usable.iter().any(|p| p.rt_vp.is_some() && p.live_pending());
		let refresh = if pending { 3 } else if any_live { refresh_hint(&usable, true) } else { 30 };
		reply(&json!({ "Vehicles": list, "Errors": errors, "Time": now(), "Refresh": refresh, "Live": live }))
	}
	.await;
	finish(&h, r)
}

async fn disruptions(State(s): State<AppState>, Query(q): Q, h: HeaderMap) -> Response {
	let providers: Vec<Arc<Provider>> = s.registry.select(&ids(&q, "providers"), category(&q)).into_iter().filter(|p| p.rt_alerts.is_some() || p.rt_tu.is_some()).collect();
	let threshold = num(&q, "threshold").filter(|v| *v > 0.0).unwrap_or(10.0) as i64 * 60;
	let (items, errors) = settle(&providers, |p| async move { p.disruptions(threshold).await }).await;
	finish(&h, reply(&json!({ "Items": items, "Errors": errors, "Time": now(), "Refresh": 120 })))
}

async fn lines(State(s): State<AppState>, Query(q): Q, h: HeaderMap) -> Response {
	let providers = s.registry.select(&ids(&q, "providers"), category(&q));
	let (lines, errors) = settle(&providers, |p| async move { p.lines().await }).await;
	finish(&h, cached(&json!({ "Lines": lines, "Errors": errors }), "public, max-age=900"))
}

async fn line(State(s): State<AppState>, Path((provider, route)): Path<(String, String)>, h: HeaderMap) -> Response {
	let r = async {
		let p = s.registry.get(&provider).ok_or_else(|| fail(404, "provider"))?;
		let l = p.line(&route).await.map_err(|e| ApiError { status: StatusCode::INTERNAL_SERVER_ERROR, code: "internal".into(), message: e })?;
		cached(&l.ok_or_else(|| fail(404, "line"))?, "public, max-age=900")
	}
	.await;
	finish(&h, r)
}

async fn plan_route(State(s): State<AppState>, Query(q): Q, h: HeaderMap) -> Response {
	let r = async {
		let (Some(from), Some(to)) = (q.get("from"), q.get("to")) else { return Err(fail(400, "bad-places")) };
		let limit = num(&q, "limit").map(|v| v as usize).filter(|v| *v > 0).unwrap_or(5).min(8);
		let mut v = plan(&s.registry, from, to, num(&q, "time").map(|t| t as i64), &ids(&q, "providers"), limit).await;
		v["Time"] = json!(now());
		reply(&v)
	}
	.await;
	finish(&h, r)
}

async fn push_key(State(s): State<AppState>, h: HeaderMap) -> Response {
	finish(&h, reply(&json!({ "Key": s.push.as_ref().map(|p| p.public_key()) })))
}

async fn push_subscribe(State(s): State<AppState>, h: HeaderMap, body: axum::body::Bytes) -> Response {
	let r = async {
		let push = s.push.as_ref().ok_or_else(|| fail(503, "push-disabled"))?;
		let v: Value = serde_json::from_slice(&body).map_err(|_| fail(400, "bad-body"))?;
		let res = push.upsert(&v["Subscription"], &v["Watches"], v["Lang"].as_str()).await.map_err(|e| ApiError { status: StatusCode::BAD_REQUEST, code: "bad-subscription".into(), message: e })?;
		reply(&res)
	}
	.await;
	finish(&h, r)
}

async fn push_unsubscribe(State(s): State<AppState>, h: HeaderMap, body: axum::body::Bytes) -> Response {
	let r = async {
		let push = s.push.as_ref().ok_or_else(|| fail(503, "push-disabled"))?;
		let v: Value = serde_json::from_slice(&body).map_err(|_| fail(400, "bad-body"))?;
		push.remove(v["Endpoint"].as_str().unwrap_or("")).await;
		reply(&json!({ "Ok": true }))
	}
	.await;
	finish(&h, r)
}

pub fn api_router(state: AppState) -> Router {
	Router::new()
		.route("/api/health", get(health))
		.route("/api/catalog", get(catalog))
		.route("/api/status", get(status))
		.route("/api/stops/nearby", get(nearby))
		.route("/api/stops/search", get(search))
		.route("/api/stops/box", get(stops_box))
		.route("/api/departures", get(departures))
		.route("/api/timetable", get(timetable))
		.route("/download/:file", get(download))
		.route("/api/trips/search", get(trips_search))
		.route("/api/trips/:provider/:ref", get(trip))
		.route("/api/vehicles", get(vehicles))
		.route("/api/disruptions", get(disruptions))
		.route("/api/lines", get(lines))
		.route("/api/lines/:provider/:route", get(line))
		.route("/api/plan", get(plan_route))
		.route("/api/push/key", get(push_key))
		.route("/api/push/subscribe", post(push_subscribe))
		.route("/api/push/unsubscribe", post(push_unsubscribe))
		.with_state(state)
}
