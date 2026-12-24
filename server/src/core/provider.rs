use super::dto::*;
use super::modes::mode_of;
use crate::config::config;
use crate::gtfs::feed::GtfsFeed;
use crate::gtfs::source::{fetch_feed, FeedMeta};
use crate::realtime::gtfsrt::{index_trip_updates, index_vehicles, FeedMessage, TripDesc, TripUpdate, VehicleDesc, VehiclePosition};
use crate::realtime::source::{RealtimeSource, RtStatus};
use crate::util::text::{natural_cmp, normalize};
use crate::util::time::{date_key, now, now_ms, service_day_start};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex};
use tokio::sync::Mutex as AsyncMutex;

#[derive(Debug, Clone, Default)]
pub struct RtUrls {
	pub trip_updates: Option<String>,
	pub vehicle_positions: Option<String>,
	pub alerts: Option<String>,
	pub headers: HashMap<String, String>,
	pub trip_updates_refresh: Option<u64>,
	pub vehicle_positions_refresh: Option<u64>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Official {
	pub website: Option<String>,
	#[serde(rename = "Static")]
	pub static_url: Option<String>,
	pub realtime: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub realtime_note: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct ProviderDef {
	pub id: String,
	pub name: String,
	pub short: String,
	pub category: &'static str,
	pub operator: String,
	pub cities: Vec<String>,
	pub regions: Vec<String>,
	pub color: String,
	pub attribution: String,
	pub license: String,
	pub notes: String,
	pub official: Official,
	pub static_urls: Vec<String>,
	pub rt: RtUrls,
	pub rail: bool,
	pub pick_current: bool,
	pub rt_by_number: bool,
	pub rt_by_start: bool,
	pub ticket: Option<SmsTicket>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct SmsTicket {
	pub number: String,
	pub body: String,
	pub price: f64,
	pub currency: String,
	pub minutes: u32,
	pub source: String,
}

#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Capabilities {
	pub schedule: bool,
	pub realtime_departures: bool,
	pub vehicle_positions: bool,
	pub estimated_positions: bool,
	pub alerts: bool,
	pub platforms: bool,
	pub arrivals: bool,
	pub planner: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct Status {
	pub state: String,
	pub error: Option<String>,
	pub valid_from: Option<u32>,
	pub valid_to: Option<u32>,
	pub service_today: Option<bool>,
	pub expired: Option<bool>,
	pub loaded_at: Option<u64>,
	pub source_url: Option<String>,
	pub fetched_at: Option<u64>,
	pub stale: bool,
	pub realtime: BTreeMap<&'static str, RtStatus>,
}

pub struct TuIndex {
	pub at: u64,
	pub ts: u64,
	pub map: HashMap<String, Arc<TripUpdate>>,
}

pub struct VpIndex {
	pub at: u64,
	pub ts: u64,
	pub map: HashMap<String, usize>,
	pub feed: Arc<FeedMessage>,
}

impl VpIndex {
	fn get(&self, key: &str) -> Option<&VehiclePosition> {
		self.map.get(key).map(|&i| &self.feed.vehicles[i])
	}
}

#[derive(Default)]
struct Inner {
	feed: Option<Arc<GtfsFeed>>,
	meta: Option<FeedMeta>,
	loaded_at: u64,
	last_used: u64,
	state: String,
	error: Option<String>,
}

pub struct Pred {
	pub scheduled: i64,
	pub predicted: Option<i64>,
	pub delay: Option<i64>,
	pub status: &'static str,
	pub vehicle: Option<VehicleDesc>,
	pub at: Option<i64>,
}

impl Pred {
	fn sched(t: i64) -> Pred {
		Pred { scheduled: t, predicted: None, delay: None, status: "scheduled", vehicle: None, at: None }
	}
}

#[derive(Clone, Copy)]
struct StopPred {
	at: i64,
	time: i64,
	seq: Option<i32>,
}

// In the browser the answers come through the site, which shares them, so every push of live data can bring new ones.
const STOP_PRED_EVERY: i64 = if cfg!(target_arch = "wasm32") { 7 } else { 10 };
const STOP_PRED_MAX_AGE: i64 = 90;

pub struct Provider {
	pub def: ProviderDef,
	pub rt_tu: Option<Arc<RealtimeSource>>,
	pub rt_vp: Option<Arc<RealtimeSource>>,
	pub rt_alerts: Option<Arc<RealtimeSource>>,
	inner: Mutex<Inner>,
	load_gate: AsyncMutex<()>,
	tu_index: Mutex<Option<Arc<TuIndex>>>,
	vp_index: Mutex<Option<Arc<VpIndex>>>,
	number_idx: Mutex<Option<(usize, Arc<HashMap<String, Vec<u32>>>)>>,
	start_idx: Mutex<Option<(usize, Arc<HashMap<(String, i32), Vec<u32>>>)>>,
	stop_preds: Mutex<HashMap<(String, String), StopPred>>,
	pred_fetch: Mutex<HashMap<String, i64>>,
	risks: Mutex<(u64, HashMap<u32, Option<String>>)>,
}

pub struct Resolved {
	pub si: u32,
	pub family: Vec<u32>,
}

fn sorted_dedup(mut v: Vec<&'static str>) -> Vec<&'static str> {
	let mut seen = HashSet::new();
	v.retain(|x| seen.insert(*x));
	v
}

impl Provider {
	pub fn new(def: ProviderDef) -> Arc<Provider> {
		let h = def.rt.headers.clone();
		let rt_tu = def.rt.trip_updates.clone().map(|u| Arc::new(RealtimeSource::new(u, def.rt.trip_updates_refresh.unwrap_or(20), h.clone())));
		let rt_vp = match (&rt_tu, &def.rt.vehicle_positions) {
			(Some(tu), Some(u)) if &tu.url == u => Some(tu.clone()),
			_ => def.rt.vehicle_positions.clone().map(|u| Arc::new(RealtimeSource::new(u, def.rt.vehicle_positions_refresh.unwrap_or(10), h.clone()))),
		};
		let rt_alerts = def.rt.alerts.clone().map(|u| Arc::new(RealtimeSource::new(u, 120, h.clone())));
		Arc::new(Provider {
			def,
			rt_tu,
			rt_vp,
			rt_alerts,
			inner: Mutex::new(Inner { state: "idle".into(), ..Default::default() }),
			load_gate: AsyncMutex::new(()),
			tu_index: Mutex::new(None),
			vp_index: Mutex::new(None),
			number_idx: Mutex::new(None),
			start_idx: Mutex::new(None),
			stop_preds: Mutex::new(HashMap::new()),
			pred_fetch: Mutex::new(HashMap::new()),
			risks: Mutex::new((0, HashMap::new())),
		})
	}

	pub fn id(&self) -> &str {
		&self.def.id
	}

	pub fn has_static(&self) -> bool {
		!self.def.static_urls.is_empty()
	}

	/// The first day of a timetable that has not started yet.
	pub fn starts(&self) -> Option<u32> {
		let f = self.feed()?;
		(f.valid_from > date_key(now(), crate::util::time::DEFAULT_TZ)).then_some(f.valid_from)
	}

	/// A noticeable part of the trips has no times in what the operator published.
	pub fn incomplete(&self) -> bool {
		self.feed().is_some_and(|f| f.timeless > 0.05)
	}

	pub fn loaded_at(&self) -> u64 {
		self.inner.lock().unwrap().loaded_at
	}

	pub fn feed(&self) -> Option<Arc<GtfsFeed>> {
		self.inner.lock().unwrap().feed.clone()
	}

	pub fn is_loading(&self) -> bool {
		self.load_gate.try_lock().is_err()
	}

	pub fn capabilities(&self) -> Capabilities {
		let has = self.has_static();
		Capabilities {
			schedule: has,
			realtime_departures: self.rt_tu.is_some(),
			vehicle_positions: self.rt_vp.is_some(),
			estimated_positions: has,
			alerts: self.rt_alerts.is_some() || self.rt_tu.is_some(),
			platforms: self.feed().map(|f| f.stop_platform.iter().any(|p| !p.is_empty())).unwrap_or(false),
			arrivals: has,
			planner: has,
		}
	}

	pub fn status(&self) -> Status {
		let i = self.inner.lock().unwrap();
		let today = date_key(now(), crate::util::time::DEFAULT_TZ);
		let f = i.feed.clone();
		let mut realtime = BTreeMap::new();
		if let Some(s) = &self.rt_tu {
			realtime.insert("TripUpdates", s.status());
		}
		if let Some(s) = &self.rt_vp {
			realtime.insert("VehiclePositions", s.status());
		}
		if let Some(s) = &self.rt_alerts {
			realtime.insert("Alerts", s.status());
		}
		Status {
			state: if self.has_static() { i.state.clone() } else { "unconfigured".into() },
			error: i.error.clone(),
			valid_from: f.as_ref().map(|f| f.valid_from),
			valid_to: f.as_ref().map(|f| f.valid_to),
			service_today: f.as_ref().map(|f| f.has_service_on(today)),
			expired: f.as_ref().map(|f| f.valid_to > 0 && f.valid_to < today),
			loaded_at: if i.loaded_at > 0 { Some(i.loaded_at) } else { None },
			source_url: i.meta.as_ref().map(|m| m.url.clone()),
			fetched_at: i.meta.as_ref().map(|m| m.fetched_at as u64),
			stale: i.meta.as_ref().map(|m| m.stale).unwrap_or(false),
			realtime,
		}
	}

	pub fn describe(&self) -> Value {
		json!({
			"Id": self.def.id,
			"Name": self.def.name,
			"Short": self.def.short,
			"Category": self.def.category,
			"Operator": self.def.operator,
			"Cities": self.def.cities,
			"Regions": self.def.regions,
			"Color": self.def.color,
			"Attribution": self.def.attribution,
			"License": self.def.license,
			"Notes": self.def.notes,
			"Capabilities": self.capabilities(),
			"Official": self.def.official,
			"Ticket": self.def.ticket,
			"Status": self.status(),
		})
	}

	pub async fn ensure(self: &Arc<Self>) -> Result<Arc<GtfsFeed>, String> {
		let (feed, stale) = {
			let mut i = self.inner.lock().unwrap();
			i.last_used = now_ms();
			let aged = now_ms().saturating_sub(i.loaded_at) / 1000 > config().static_refresh_sec;
			let outdated = self.def.pick_current && now_ms().saturating_sub(i.loaded_at) > 600_000 && i.feed.as_ref().is_some_and(|f| !f.has_service_on(date_key(now(), crate::util::time::DEFAULT_TZ)));
			(i.feed.clone(), i.feed.is_some() && (aged || outdated))
		};
		if let Some(f) = feed {
			if stale && !self.is_loading() {
				let me = self.clone();
				crate::rt::spawn(async move {
					let _ = me.reload().await;
				});
			}
			return Ok(f);
		}
		if !self.has_static() {
			return Err(format!("[GtfsProvider] {} has no static source configured", self.def.id));
		}
		self.reload().await
	}

	/// Reads the feed again when the stop fixes for it changed since it was read.
	pub fn refix(self: &Arc<Self>) {
		let loaded = self.inner.lock().unwrap().feed.as_ref().is_some_and(|f| f.fixes != crate::gtfs::feed::fixes_of(&self.def.id));
		if loaded {
			let me = self.clone();
			crate::rt::spawn(async move {
				let _ = me.reload().await;
			});
		}
	}

	pub async fn reload(self: &Arc<Self>) -> Result<Arc<GtfsFeed>, String> {
		let started = now_ms();
		let _g = self.load_gate.lock().await;
		{
			let mut i = self.inner.lock().unwrap();
			if i.loaded_at >= started {
				if let Some(f) = &i.feed {
					return Ok(f.clone());
				}
			}
			i.state = if i.feed.is_some() { "refreshing".into() } else { "loading".into() };
		}
		let loaded = if self.def.pick_current && self.def.static_urls.len() > 1 { self.load_current().await } else { self.load_single().await };
		match loaded {
			Ok((feed, meta)) => {
				let mut i = self.inner.lock().unwrap();
				i.feed = Some(feed.clone());
				i.loaded_at = now_ms();
				i.state = if meta.stale { "stale".into() } else { "ready".into() };
				i.error = if meta.stale { Some(meta.errors.join("; ")) } else { None };
				i.meta = Some(meta);
				*self.tu_index.lock().unwrap() = None;
				*self.vp_index.lock().unwrap() = None;
				Ok(feed)
			}
			Err(e) => self.fail(e),
		}
	}

	async fn load_single(&self) -> Result<(Arc<GtfsFeed>, FeedMeta), String> {
		let fetched = fetch_feed(&self.def.id, &self.def.static_urls, config().static_refresh_sec).await?;
		let (cur, cur_meta) = {
			let i = self.inner.lock().unwrap();
			(i.feed.clone(), i.meta.clone())
		};
		let reparse = cur.is_none() || !fetched.from_cache || cur.as_ref().is_some_and(|f| f.fixes != crate::gtfs::feed::fixes_of(&self.def.id)) || cur_meta.as_ref().map(|m| m.fetched_at != fetched.meta.fetched_at || m.url != fetched.meta.url).unwrap_or(true);
		if !reparse {
			return Ok((cur.unwrap(), fetched.meta));
		}
		let id = self.def.id.clone();
		let bytes = fetched.bytes;
		let feed = crate::rt::blocking(move || GtfsFeed::parse(&bytes, &id)).await??;
		Ok((Arc::new(feed), fetched.meta))
	}

	async fn load_current(&self) -> Result<(Arc<GtfsFeed>, FeedMeta), String> {
		let today = date_key(now(), crate::util::time::DEFAULT_TZ);
		let mut first: Option<(Arc<GtfsFeed>, FeedMeta)> = None;
		let mut errors = vec![];
		for (k, url) in self.def.static_urls.iter().enumerate() {
			let cache_id = format!("{}-{k}", self.def.id);
			let fetched = match fetch_feed(&cache_id, std::slice::from_ref(url), config().static_refresh_sec).await {
				Ok(f) => f,
				Err(e) => {
					errors.push(e);
					continue;
				}
			};
			let id = self.def.id.clone();
			let bytes = fetched.bytes;
			let feed = match crate::rt::blocking(move || GtfsFeed::parse(&bytes, &id)).await {
				Ok(Ok(f)) => Arc::new(f),
				Ok(Err(e)) | Err(e) => {
					errors.push(e);
					continue;
				}
			};
			if feed.has_service_on(today) {
				return Ok((feed, fetched.meta));
			}
			if first.is_none() {
				first = Some((feed, fetched.meta));
			}
		}
		first.ok_or_else(|| errors.join("; "))
	}

	fn fail(&self, e: String) -> Result<Arc<GtfsFeed>, String> {
		let mut i = self.inner.lock().unwrap();
		i.error = Some(e.clone());
		match i.feed.clone() {
			Some(f) => {
				i.state = "stale".into();
				Ok(f)
			}
			None => {
				i.state = "error".into();
				Err(e)
			}
		}
	}

	pub fn release(&self) {
		{
			let mut i = self.inner.lock().unwrap();
			if i.feed.is_some() && now_ms().saturating_sub(i.last_used) > config().provider_idle_sec * 1000 {
				i.feed = None;
				i.state = "idle".into();
				*self.tu_index.lock().unwrap() = None;
				*self.vp_index.lock().unwrap() = None;
			}
		}
		for s in [&self.rt_tu, &self.rt_vp, &self.rt_alerts].into_iter().flatten() {
			s.release();
		}
	}

	pub async fn trip_updates(&self) -> Option<Arc<TuIndex>> {
		self.trip_updates_when(true).await
	}

	pub async fn vehicle_positions(&self) -> Option<Arc<VpIndex>> {
		self.vehicle_positions_when(true).await
	}

	pub fn live_pending(&self) -> bool {
		[&self.rt_tu, &self.rt_vp].into_iter().flatten().any(|s| !s.has_data())
	}

	async fn trip_updates_when(&self, wait: bool) -> Option<Arc<TuIndex>> {
		let src = self.rt_tu.as_ref()?;
		let feed = if wait { src.get().await? } else { src.recent(4000).await? };
		let at = src.fetched_at();
		if let Some(ix) = self.tu_index.lock().unwrap().as_ref() {
			if ix.at == at {
				return Some(ix.clone());
			}
		}
		let feed = self.remap(feed)?;
		let ix = Arc::new(TuIndex { at, ts: feed.timestamp, map: index_trip_updates(&feed) });
		*self.tu_index.lock().unwrap() = Some(ix.clone());
		Some(ix)
	}

	async fn vehicle_positions_when(&self, wait: bool) -> Option<Arc<VpIndex>> {
		let src = self.rt_vp.as_ref()?;
		let feed = if wait { src.get().await? } else { src.recent(4000).await? };
		let at = src.fetched_at();
		if let Some(ix) = self.vp_index.lock().unwrap().as_ref() {
			if ix.at == at {
				return Some(ix.clone());
			}
		}
		let feed = self.remap(feed)?;
		let ix = Arc::new(VpIndex { at, ts: feed.timestamp, map: index_vehicles(&feed), feed });
		*self.vp_index.lock().unwrap() = Some(ix.clone());
		Some(ix)
	}

	fn remap(&self, feed: Arc<FeedMessage>) -> Option<Arc<FeedMessage>> {
		if self.def.rt_by_number {
			Some(Arc::new(self.remap_by_number(&feed)?))
		} else if self.def.rt_by_start {
			Some(Arc::new(self.remap_by_start(&feed)?))
		} else {
			Some(feed)
		}
	}

	fn start_index(&self, f: &Arc<GtfsFeed>) -> Arc<HashMap<(String, i32), Vec<u32>>> {
		let key = Arc::as_ptr(f) as usize;
		let mut slot = self.start_idx.lock().unwrap();
		if let Some((k, ix)) = slot.as_ref() {
			if *k == key {
				return ix.clone();
			}
		}
		let mut map: HashMap<(String, i32), Vec<u32>> = HashMap::new();
		for ti in 0..f.trip_ids.len() {
			let ri = f.trip_route[ti] as usize;
			map.entry((f.route_short[ri].clone(), f.trip_first[ti])).or_default().push(ti as u32);
		}
		let ix = Arc::new(map);
		*slot = Some((key, ix.clone()));
		ix
	}

	fn link_by_start(&self, f: &GtfsFeed, starts: &HashMap<(String, i32), Vec<u32>>, trip: &TripDesc, pos: Option<(f64, f64)>, seq: Option<i64>) -> Option<(u32, u32)> {
		let line = trip.route_id.as_deref()?.trim().to_string();
		let secs = crate::util::time::parse_gtfs_time(trip.start_time.as_deref()?);
		if secs < 0 {
			return None;
		}
		let t = now();
		let today = date_key(t, f.tz);
		let yesterday = crate::util::time::add_days(today, -1);
		let of_day = (t - service_day_start(today, f.tz)) as i32;
		let order = if secs <= of_day + 3600 { [(today, secs), (yesterday, secs + 86400), (yesterday, secs)] } else { [(yesterday, secs), (yesterday, secs + 86400), (today, secs)] };
		for (date, s) in order {
			let Some(cands) = starts.get(&(line.clone(), s)) else { continue };
			let active = f.active_for(date);
			let mut best: Option<(u32, f64)> = None;
			for &ti in cands.iter().filter(|&&ti| active[f.trip_service[ti as usize] as usize]) {
				let d = match pos {
					Some((la, lo)) => {
						let st = seq.and_then(|q| self.st_of_seq(f, ti, q as i32)).unwrap_or(f.trip_start[ti as usize] as usize);
						let si = f.st_stop[st] as usize;
						crate::util::geo::distance(la, lo, f.stop_lat[si], f.stop_lon[si])
					}
					None => 0.0,
				};
				if best.map(|b| d < b.1).unwrap_or(true) {
					best = Some((ti, d));
				}
			}
			if let Some((ti, d)) = best {
				if d < 2500.0 {
					return Some((ti, date));
				}
			}
		}
		None
	}

	fn remap_by_start(&self, feed: &FeedMessage) -> Option<FeedMessage> {
		let f = self.feed()?;
		let starts = self.start_index(&f);
		let mut out = FeedMessage { timestamp: feed.timestamp, alerts: feed.alerts.clone(), ..Default::default() };
		let mut linked: HashMap<String, (u32, u32)> = HashMap::new();
		for vp in &feed.vehicles {
			let mut v = vp.clone();
			let hit = vp.trip.as_ref().and_then(|t| self.link_by_start(&f, &starts, t, vp.lat.zip(vp.lon), vp.seq));
			match hit {
				Some((ti, date)) => {
					v.trip = Some(TripDesc { trip_id: Some(f.trip_ids[ti as usize].clone()), start_date: Some(date.to_string()), ..Default::default() });
					linked.insert(vp.id.clone(), (ti, date));
				}
				None => {
					v.trip = vp.trip.as_ref().and_then(|t| t.route_id.clone()).map(|r| TripDesc { route_id: Some(r), ..Default::default() });
					v.seq = None;
				}
			}
			out.vehicles.push(v);
		}
		for tu in &feed.trip_updates {
			let Some(&(ti, date)) = linked.get(&tu.id) else { continue };
			let mut t = tu.clone();
			t.trip = TripDesc { trip_id: Some(f.trip_ids[ti as usize].clone()), start_date: Some(date.to_string()), ..Default::default() };
			out.trip_updates.push(t);
		}
		Some(out)
	}

	fn number_index(&self, f: &Arc<GtfsFeed>) -> Arc<HashMap<String, Vec<u32>>> {
		let key = Arc::as_ptr(f) as usize;
		let mut slot = self.number_idx.lock().unwrap();
		if let Some((k, ix)) = slot.as_ref() {
			if *k == key {
				return ix.clone();
			}
		}
		let mut map: HashMap<String, Vec<u32>> = HashMap::new();
		for ti in 0..f.trip_ids.len() {
			let ri = f.trip_route[ti] as usize;
			if let Some(n) = train_number(&f.trip_short[ti]).or_else(|| train_number(&f.route_short[ri])) {
				map.entry(n).or_default().push(ti as u32);
			}
		}
		let ix = Arc::new(map);
		*slot = Some((key, ix.clone()));
		ix
	}

	fn remap_by_number(&self, feed: &FeedMessage) -> Option<FeedMessage> {
		let f = self.feed()?;
		let numbers = self.number_index(&f);
		let today = date_key(now(), f.tz);
		let find = |vehicle: Option<&VehicleDesc>, start_date: Option<&String>| -> Option<(u32, u32)> {
			let v = vehicle?;
			let n = v.id.as_deref().and_then(train_number).or_else(|| v.label.as_deref().and_then(train_number))?;
			let date = start_date.and_then(|d| d.parse().ok()).unwrap_or(today);
			let active = f.active_for(date);
			let ti = numbers.get(&n)?.iter().copied().find(|&ti| active[f.trip_service[ti as usize] as usize])?;
			Some((ti, date))
		};
		let mut out = FeedMessage { timestamp: feed.timestamp, alerts: feed.alerts.clone(), ..Default::default() };
		for tu in &feed.trip_updates {
			let Some((ti, date)) = find(tu.vehicle.as_ref(), tu.trip.start_date.as_ref()) else { continue };
			let len = (f.trip_end[ti as usize] - f.trip_start[ti as usize]) as i64;
			let mut t = tu.clone();
			t.trip.trip_id = Some(f.trip_ids[ti as usize].clone());
			t.trip.start_date = Some(date.to_string());
			t.stops.retain(|s| s.seq.map(|q| q >= 0 && q < len).unwrap_or(false));
			for s in &mut t.stops {
				let st = f.trip_start[ti as usize] as usize + s.seq.unwrap() as usize;
				s.seq = Some(f.st_seq[st] as i64);
				s.stop_id = None;
			}
			out.trip_updates.push(t);
		}
		for vp in &feed.vehicles {
			let mut v = vp.clone();
			match find(vp.vehicle.as_ref(), vp.trip.as_ref().and_then(|t| t.start_date.as_ref())) {
				Some((ti, date)) => {
					v.trip = Some(TripDesc { trip_id: Some(f.trip_ids[ti as usize].clone()), start_date: Some(date.to_string()), ..Default::default() });
					v.seq = None;
					v.stop_id = None;
				}
				None => v.trip = None,
			}
			out.vehicles.push(v);
		}
		Some(out)
	}

	pub fn line_of(&self, f: &GtfsFeed, ti: u32) -> LineDto {
		let ri = f.trip_route[ti as usize] as usize;
		LineDto {
			id: f.route_ids[ri].clone(),
			name: self.line_name(f, ti),
			long: f.route_long[ri].clone(),
			color: non_empty(&f.route_color[ri]).unwrap_or(&self.def.color).to_string(),
			text_color: non_empty(&f.route_text_color[ri]).unwrap_or("#ffffff").to_string(),
			mode: mode_of(f.route_type[ri]),
		}
	}

	pub fn line_name(&self, f: &GtfsFeed, ti: u32) -> String {
		let ri = f.trip_route[ti as usize] as usize;
		let short = &f.route_short[ri];
		let ts = &f.trip_short[ti as usize];
		if !short.is_empty() {
			return short.clone();
		}
		if !ts.is_empty() {
			return ts.clone();
		}
		if self.def.rail {
			return String::new();
		}
		f.route_long[ri].clone()
	}

	pub fn headsign(&self, f: &GtfsFeed, ti: u32) -> String {
		let h = &f.trip_headsign[ti as usize];
		if !h.is_empty() {
			return h.clone();
		}
		let end = f.trip_end[ti as usize];
		if end == 0 {
			return String::new();
		}
		f.stop_names[f.st_stop[end as usize - 1] as usize].clone()
	}

	pub fn trip_ref(&self, f: &GtfsFeed, ti: u32, date: u32) -> String {
		format!("{}@{}", f.trip_ids[ti as usize], date)
	}

	pub fn parse_trip_ref(&self, f: &GtfsFeed, r: &str) -> Option<(u32, u32)> {
		let (tid, date) = match r.rfind('@') {
			Some(at) => (&r[..at], r[at + 1..].parse().ok()?),
			None => (r, date_key(now(), f.tz)),
		};
		f.trip_idx.get(tid).map(|&ti| (ti, date))
	}

	fn seq_of_stop(&self, f: &GtfsFeed, ti: u32, stop_id: Option<&str>) -> Option<i32> {
		let si = *f.stop_idx.get(stop_id?)?;
		(f.trip_start[ti as usize]..f.trip_end[ti as usize]).find(|&k| f.st_stop[k as usize] == si).map(|k| f.st_seq[k as usize])
	}

	fn st_of_seq(&self, f: &GtfsFeed, ti: u32, seq: i32) -> Option<usize> {
		(f.trip_start[ti as usize]..f.trip_end[ti as usize]).find(|&k| f.st_seq[k as usize] == seq).map(|k| k as usize)
	}

	pub fn predict(&self, f: &GtfsFeed, rt: Option<&TuIndex>, ti: u32, date: u32, st: usize, arr: bool) -> Pred {
		let p = self.predict_feed(f, rt, ti, date, st, arr);
		if p.status == "cancelled" || p.status == "skipped" {
			return p;
		}
		match self.stop_pred(f, ti, date, st, p.scheduled) {
			Some(sp) => Pred { scheduled: p.scheduled, predicted: Some(sp.time), delay: Some(sp.time - p.scheduled), status: "live", vehicle: p.vehicle, at: Some(sp.at) },
			None => p,
		}
	}

	/// Puts pushed positions of all MyBus vehicles in place. Returns whether someone is watching them.
	pub fn push_vehicles(&self, xml: &str, age: u64) -> bool {
		if self.mybus_base().is_none() {
			return false;
		}
		match (&self.rt_tu, crate::mybus::all_vehicles(xml, age)) {
			(Some(src), Ok(feed)) => src.accept(feed),
			_ => false,
		}
	}

	fn mybus_base(&self) -> Option<&str> {
		let url = self.rt_tu.as_ref()?.url.strip_prefix(crate::mybus::PREFIX)?;
		(!url.contains('#')).then_some(url)
	}

	fn stop_pred(&self, f: &GtfsFeed, ti: u32, date: u32, st: usize, sched: i64) -> Option<StopPred> {
		self.mybus_base()?;
		let raw = f.trip_ids[ti as usize].rsplit('-').next()?.to_string();
		let si = f.st_stop[st];
		let p = *self.stop_preds.lock().unwrap().get(&(raw, f.stop_ids[si as usize].clone()))?;
		if now() - p.at > STOP_PRED_MAX_AGE || (p.time - sched).abs() > 3600 {
			return None;
		}
		if let Some(q) = p.seq {
			if q != f.st_seq[st] {
				return None;
			}
		}
		let base = service_day_start(date, f.tz);
		let here = (p.time - sched).abs();
		let closer = (f.trip_start[ti as usize] as usize..f.trip_end[ti as usize] as usize).any(|k| k != st && f.st_stop[k] == si && (p.time - (base + f.st_dep[k] as i64)).abs() < here);
		(!closer).then_some(p)
	}

	fn store_preds(&self, list: Vec<crate::mybus::StopPrediction>, at: i64, replace_stop: Option<&str>, replace_trip: Option<&str>) {
		let t = now();
		let mut m = self.stop_preds.lock().unwrap();
		m.retain(|k, v| t - v.at < 600 && Some(k.1.as_str()) != replace_stop && Some(k.0.as_str()) != replace_trip);
		for p in list {
			m.insert((p.trip, p.stop), StopPred { at, time: at + p.secs, seq: p.seq });
		}
	}

	fn due(&self, key: String) -> bool {
		let t = now();
		let mut m = self.pred_fetch.lock().unwrap();
		if m.get(&key).is_some_and(|&at| t - at < STOP_PRED_EVERY) {
			return false;
		}
		m.insert(key, t);
		if m.len() > 400 {
			m.retain(|_, at| t - *at < 600);
		}
		true
	}

	/// Live predictions are worth a short wait only. When they do not come, nobody waits for them again for a while.
	pub async fn refresh_stop_predictions(&self, f: &GtfsFeed, stops: &[u32]) {
		if self.pred_fetch.lock().unwrap().get("silent").is_some_and(|&at| now() - at < 30) {
			return;
		}
		if crate::rt::timeout(std::time::Duration::from_secs(4), self.load_stop_predictions(f, stops)).await.is_none() {
			self.pred_fetch.lock().unwrap().insert("silent".into(), now());
		}
	}

	async fn load_stop_predictions(&self, f: &GtfsFeed, stops: &[u32]) {
		let Some(base) = self.mybus_base() else { return };
		let mut ids: Vec<String> = stops.iter().filter(|&&si| f.stop_type[si as usize] == 0 && f.stop_served[si as usize]).map(|&si| f.stop_ids[si as usize].clone()).collect();
		ids.sort();
		ids.dedup();
		let todo: Vec<String> = ids.into_iter().filter(|id| self.due(format!("s{id}"))).take(8).collect();
		if todo.is_empty() {
			return;
		}
		let got = futures::future::join_all(todo.iter().map(|id| crate::mybus::next_departures(base, id))).await;
		let mut failed = vec![];
		for (id, r) in todo.iter().zip(got) {
			match r {
				Ok((list, at)) => self.store_preds(list, at, Some(id), None),
				Err(_) => failed.push(id.clone()),
			}
		}
		if failed.is_empty() || self.def.id != "dpmz" {
			return;
		}
		// MyBus did not answer: the city's open data has the same live times. Its trips are matched to
		// the timetable by line and scheduled time at the stop.
		let city = futures::future::join_all(failed.iter().map(|id| crate::mybus::city_departures(id))).await;
		for (id, r) in failed.iter().zip(city) {
			let (Ok((list, at)), Some(&si)) = (r, f.stop_idx.get(id)) else { continue };
			let mut preds = vec![];
			for c in list {
				let hit = f.departures(&[si], c.scheduled, 60, 8, 60, false).into_iter().find(|d| (d.time - c.scheduled).abs() <= 30 && self.line_of(f, d.trip).name.trim() == c.line);
				if let Some(d) = hit {
					let raw = f.trip_ids[d.trip as usize].rsplit('-').next().unwrap_or("").to_string();
					preds.push(crate::mybus::StopPrediction { trip: raw, stop: id.clone(), seq: Some(f.st_seq[d.st as usize]), secs: c.predicted - at });
				}
			}
			self.store_preds(preds, at, Some(id), None);
		}
	}

	pub async fn refresh_vehicle_predictions(&self, f: &GtfsFeed, ti: u32, vehicle: &str) {
		let Some(base) = self.mybus_base() else { return };
		let Some(raw) = f.trip_ids[ti as usize].rsplit('-').next().map(String::from) else { return };
		if vehicle.is_empty() || !self.due(format!("v{vehicle}")) {
			return;
		}
		if let Ok((list, at)) = crate::mybus::vehicle_timetable(base, vehicle, &raw).await {
			self.store_preds(list, at, None, Some(&raw));
		}
	}

	fn predict_feed(&self, f: &GtfsFeed, rt: Option<&TuIndex>, ti: u32, date: u32, st: usize, arr: bool) -> Pred {
		let base = service_day_start(date, f.tz);
		let sched = base + if arr { f.st_arr[st] } else { f.st_dep[st] } as i64;
		let Some(rt) = rt else { return Pred::sched(sched) };
		let tid = &f.trip_ids[ti as usize];
		let Some(tu) = rt.map.get(&format!("{tid}@{date}")).or_else(|| rt.map.get(tid)) else { return Pred::sched(sched) };
		if let Some(sd) = &tu.trip.start_date {
			if sd.parse::<u32>().ok() != Some(date) {
				return Pred::sched(sched);
			}
		}
		if tu.trip.relationship == Some(3) {
			return Pred { status: "cancelled", vehicle: tu.vehicle.clone(), ..Pred::sched(sched) };
		}
		let seq = f.st_seq[st];
		let stop_id = &f.stop_ids[f.st_stop[st] as usize];
		let mut best = None;
		for u in &tu.stops {
			let useq = match u.seq {
				Some(s) => Some(s as i32),
				None => self.seq_of_stop(f, ti, u.stop_id.as_deref()),
			};
			let Some(useq) = useq else { continue };
			if useq <= seq {
				best = Some((u, useq));
			} else {
				break;
			}
		}
		let mut delay = None;
		let mut predicted = None;
		if let Some((u, useq)) = best {
			let exact = useq == seq || u.stop_id.as_deref() == Some(stop_id.as_str());
			if exact && u.relationship == Some(1) {
				return Pred { status: "skipped", vehicle: tu.vehicle.clone(), ..Pred::sched(sched) };
			}
			let (ev, is_arr) = if arr {
				match (&u.arr, &u.dep) {
					(Some(a), _) => (Some(a), true),
					(None, Some(d)) => (Some(d), false),
					_ => (None, false),
				}
			} else {
				match (&u.dep, &u.arr) {
					(Some(d), _) => (Some(d), false),
					(None, Some(a)) => (Some(a), true),
					_ => (None, false),
				}
			};
			if let Some(ev) = ev {
				if exact && ev.time.is_some_and(|t| t != 0) {
					predicted = ev.time;
					delay = Some(ev.time.unwrap() - sched);
				} else if let Some(d) = ev.delay {
					delay = Some(d);
				} else if let Some(t) = ev.time.filter(|&t| t != 0) {
					if let Some(ust) = self.st_of_seq(f, ti, useq) {
						delay = Some(t - (base + if is_arr { f.st_arr[ust] } else { f.st_dep[ust] } as i64));
					}
				}
			}
		} else if let Some(d) = tu.delay {
			delay = Some(d);
		}
		let Some(d) = delay else { return Pred { vehicle: tu.vehicle.clone(), ..Pred::sched(sched) } };
		Pred { scheduled: sched, predicted: Some(predicted.unwrap_or(sched + d)), delay: Some(d), status: "live", vehicle: tu.vehicle.clone(), at: Some((rt.at / 1000) as i64) }
	}

	pub fn stop_dto(&self, f: &GtfsFeed, si: u32, dist: Option<f64>) -> StopDto {
		let s = si as usize;
		StopDto {
			id: format!("{}:{}", self.def.id, f.stop_ids[s]),
			provider: self.def.id.clone(),
			name: f.stop_names[s].clone(),
			lat: f.stop_lat[s],
			lon: f.stop_lon[s],
			platform: non_empty(&f.stop_platform[s]).map(String::from),
			dist: dist.map(|d| d.round() as i64),
			modes: None,
			lines: None,
			heading: None,
		}
	}

	/// The direction vehicles leave a platform in: the average bearing to the next stop of the trips
	/// that call there. None when the trips go different ways (a stop served in both directions).
	pub fn stop_heading(&self, f: &GtfsFeed, si: u32) -> Option<f64> {
		let s = si as usize;
		let (a, b) = (f.stop_dep_offsets[s] as usize, f.stop_dep_offsets[s + 1] as usize);
		let (mut x, mut y, mut n) = (0.0f64, 0.0f64, 0usize);
		for &st in f.stop_dep_idx[a..b].iter().step_by(((b - a) / 60).max(1)) {
			let st = st as usize;
			let t = f.st_trip[st] as usize;
			if st + 1 >= f.trip_end[t] as usize {
				continue;
			}
			let o = f.st_stop[st + 1] as usize;
			if !f.located(o) || (f.stop_lat[o] == f.stop_lat[s] && f.stop_lon[o] == f.stop_lon[s]) {
				continue;
			}
			let br = bearing_of(f.stop_lat[s], f.stop_lon[s], f.stop_lat[o], f.stop_lon[o]).to_radians();
			x += br.sin();
			y += br.cos();
			n += 1;
		}
		if n == 0 || (x * x + y * y).sqrt() / (n as f64) < 0.6 {
			return None;
		}
		Some(((x.atan2(y).to_degrees() + 360.0) % 360.0).round())
	}

	pub fn stop_modes(&self, f: &GtfsFeed, si: u32) -> Vec<&'static str> {
		let mut v = vec![];
		for s in f.stop_family(si) {
			for &ri in &f.stop_routes[s as usize] {
				v.push(mode_of(f.route_type[ri as usize]));
			}
		}
		sorted_dedup(v)
	}

	pub fn stop_lines(&self, f: &GtfsFeed, si: u32, max: usize) -> Vec<LineBadge> {
		let mut seen: Vec<LineBadge> = vec![];
		for s in f.stop_family(si) {
			for &ri in &f.stop_routes[s as usize] {
				let ri = ri as usize;
				let name = non_empty(&f.route_short[ri]).unwrap_or(&f.route_long[ri]).to_string();
				if seen.iter().any(|l| l.name == name) {
					continue;
				}
				seen.push(LineBadge {
					name,
					color: non_empty(&f.route_color[ri]).unwrap_or(&self.def.color).to_string(),
					text_color: non_empty(&f.route_text_color[ri]).unwrap_or("#ffffff").to_string(),
					mode: mode_of(f.route_type[ri]),
				});
			}
		}
		seen.sort_by(|a, b| natural_cmp(&a.name, &b.name));
		seen.truncate(max);
		seen
	}

	pub fn public_stop(&self, f: &GtfsFeed, si: u32) -> u32 {
		let p = f.stop_parent[si as usize];
		if p >= 0 { p as u32 } else { si }
	}

	pub async fn nearby(self: &Arc<Self>, lat: f64, lon: f64, radius: f64, limit: usize) -> Result<Vec<StopDto>, String> {
		let f = self.ensure().await?;
		let mut out: HashMap<u32, f64> = HashMap::new();
		for (si, d) in f.grid.within(&f.stop_lat, &f.stop_lon, lat, lon, radius, limit * 6) {
			if !f.stop_served[si as usize] {
				continue;
			}
			let ps = self.public_stop(&f, si);
			let e = out.entry(ps).or_insert(d);
			if *e > d {
				*e = d;
			}
		}
		let mut v: Vec<(u32, f64)> = out.into_iter().collect();
		v.sort_by(|a, b| a.1.total_cmp(&b.1));
		v.truncate(limit);
		Ok(v.into_iter()
			.map(|(si, d)| {
				let mut s = self.stop_dto(&f, si, Some(d));
				s.modes = Some(self.stop_modes(&f, si));
				s.lines = Some(self.stop_lines(&f, si, 12));
				s
			})
			.collect())
	}

	pub async fn major(self: &Arc<Self>, limit: usize) -> Result<Vec<Value>, String> {
		let f = self.ensure().await?;
		struct Group {
			name: String,
			stops: Vec<u32>,
			routes: HashSet<u32>,
		}
		let mut groups: Vec<Group> = vec![];
		let mut by_name: HashMap<String, Vec<usize>> = HashMap::new();
		for si in 0..f.stop_ids.len() {
			if !f.stop_served[si] {
				continue;
			}
			let ps = self.public_stop(&f, si as u32);
			let key = normalize(&f.stop_names[ps as usize]);
			let (la, lo) = (f.stop_lat[ps as usize], f.stop_lon[ps as usize]);
			let slot = by_name.entry(key).or_default();
			let gi = match slot.iter().copied().find(|&g| {
				let s0 = groups[g].stops[0] as usize;
				crate::util::geo::distance(f.stop_lat[s0], f.stop_lon[s0], la, lo) < 400.0
			}) {
				Some(g) => g,
				None => {
					groups.push(Group { name: f.stop_names[ps as usize].clone(), stops: vec![], routes: HashSet::new() });
					slot.push(groups.len() - 1);
					groups.len() - 1
				}
			};
			let g = &mut groups[gi];
			if !g.stops.contains(&ps) {
				g.stops.push(ps);
			}
			g.routes.extend(f.stop_routes[si].iter().copied());
		}
		groups.retain(|g| g.routes.len() >= 3);
		groups.sort_by(|a, b| b.routes.len().cmp(&a.routes.len()).then_with(|| a.name.cmp(&b.name)));
		groups.truncate(limit);
		Ok(groups
			.into_iter()
			.map(|g| {
				let (lat, lon) = f.center(g.stops.iter().map(|&s| s as usize));
				let modes = sorted_dedup(g.routes.iter().map(|&r| mode_of(f.route_type[r as usize])).collect());
				json!({ "Name": g.name, "Lat": lat, "Lon": lon, "Ids": g.stops.iter().map(|&s| format!("{}:{}", self.def.id, f.stop_ids[s as usize])).collect::<Vec<_>>(), "Modes": modes, "Lines": g.routes.len(), "Provider": self.def.id })
			})
			.collect())
	}

	pub async fn in_box(self: &Arc<Self>, s: f64, w: f64, n: f64, e: f64, limit: usize, children: bool) -> Result<Vec<StopDto>, String> {
		let f = self.ensure().await?;
		let mut seen = HashSet::new();
		let mut out = vec![];
		for si in f.grid.in_box(&f.stop_lat, &f.stop_lon, s, w, n, e, limit * 3) {
			if !f.stop_served[si as usize] || !f.located(si as usize) {
				continue;
			}
			if children && f.stop_type[si as usize] == 1 && f.stop_children.contains_key(&si) {
				continue;
			}
			let ps = if children { si } else { self.public_stop(&f, si) };
			if !seen.insert(ps) {
				continue;
			}
			let mut d = self.stop_dto(&f, ps, None);
			d.modes = Some(self.stop_modes(&f, ps));
			if children {
				d.heading = self.stop_heading(&f, ps);
			}
			out.push(d);
			if out.len() >= limit {
				break;
			}
		}
		Ok(out)
	}

	/// Stations outside Slovakia that its trips go to, each with how many lines stop there.
	pub async fn abroad(self: &Arc<Self>) -> Result<Vec<(StopDto, usize)>, String> {
		let f = self.ensure().await?;
		let mut seen = HashSet::new();
		let mut out = vec![];
		for si in 0..f.stop_ids.len() as u32 {
			let s = si as usize;
			if !f.stop_served[s] || !f.located(s) || crate::util::border::in_slovakia(f.stop_lon[s], f.stop_lat[s]) {
				continue;
			}
			let ps = self.public_stop(&f, si);
			if !seen.insert(ps) {
				continue;
			}
			let mut d = self.stop_dto(&f, ps, None);
			d.modes = Some(self.stop_modes(&f, ps));
			out.push((d, self.stop_lines(&f, ps, 60).len()));
		}
		Ok(out)
	}

	pub async fn search(self: &Arc<Self>, q: &str, limit: usize) -> Result<Vec<StopDto>, String> {
		let f = self.ensure().await?;
		let nq = normalize(q);
		if nq.is_empty() {
			return Ok(vec![]);
		}
		let words: Vec<&str> = nq.split(' ').collect();
		let mut hits: Vec<(u32, f64)> = vec![];
		let mut seen = HashSet::new();
		let first_word = format!(" {}", words[0]);
		for si in 0..f.stop_ids.len() {
			if !f.stop_served[si] {
				continue;
			}
			let name = &f.stop_norm[si];
			if !words.iter().all(|w| name.contains(w)) {
				continue;
			}
			let ps = self.public_stop(&f, si as u32);
			if !seen.insert(f.stop_norm[ps as usize].as_str()) {
				continue;
			}
			let score = (if name.starts_with(&nq) { 0.0 } else if name.contains(&first_word) { 1.0 } else { 2.0 }) + name.len() as f64 / 1000.0;
			hits.push((ps, score));
		}
		hits.sort_by(|a, b| a.1.total_cmp(&b.1));
		hits.truncate(limit);
		Ok(hits
			.into_iter()
			.map(|(si, _)| {
				let mut s = self.stop_dto(&f, si, None);
				s.modes = Some(self.stop_modes(&f, si));
				s.lines = Some(self.stop_lines(&f, si, 8));
				s
			})
			.collect())
	}

	pub fn resolve_stop(&self, f: &GtfsFeed, stop_id: &str) -> Option<Resolved> {
		let si = *f.stop_idx.get(stop_id)?;
		// Followed from stop to stop, so a station is the same whichever of its signs is asked for.
		let name = &f.stop_norm[si as usize];
		let mut family: Vec<u32> = vec![si];
		let mut i = 0;
		while i < family.len() {
			let o = family[i];
			i += 1;
			let parent = self.public_stop(f, o);
			let close = f.grid.within(&f.stop_lat, &f.stop_lon, f.stop_lat[o as usize], f.stop_lon[o as usize], 120.0, usize::MAX);
			let same = close.into_iter().map(|(x, _)| x).filter(|&x| &f.stop_norm[x as usize] == name);
			for x in f.stop_family(o).into_iter().chain(f.stop_family(parent)).chain(same) {
				if !family.contains(&x) {
					family.push(x);
				}
			}
		}
		Some(Resolved { si, family })
	}

	pub async fn departures(self: &Arc<Self>, stop_id: &str, from: i64, limit: usize, window_sec: i64, arrivals: bool) -> Result<DeparturesResult, String> {
		let f = self.ensure().await?;
		let Some(stop) = self.resolve_stop(&f, stop_id) else { return Ok(DeparturesResult { stop: None, items: vec![], realtime: None }) };
		let rt = self.trip_updates().await;
		if from <= now() + 7200 {
			self.refresh_stop_predictions(&f, &stop.family).await;
		}
		let lookback = if rt.is_some() { 1800 } else { 60 };
		let raw = f.departures(&stop.family, from, window_sec, limit * 3 + 40, lookback, arrivals);
		let majors = self.major_names(&f);
		let mut items = vec![];
		for d in raw {
			let p = self.predict(&f, rt.as_deref(), d.trip, d.date, d.st as usize, arrivals);
			let t = p.predicted.unwrap_or(p.scheduled);
			if t < from - 30 && p.status != "cancelled" {
				continue;
			}
			if p.status == "cancelled" && p.scheduled < from - 60 {
				continue;
			}
			let mut dto = self.departure_dto(&f, d.trip, d.st as usize, d.date, p, arrivals);
			if !arrivals {
				self.direction(&f, &majors, d.trip, d.st as usize, &mut dto);
			}
			items.push(dto);
			if items.len() >= limit {
				break;
			}
		}
		items.sort_by_key(|d| d.predicted.unwrap_or(d.scheduled));
		let mut sd = self.stop_dto(&f, stop.si, None);
		sd.modes = Some(self.stop_modes(&f, stop.si));
		Ok(DeparturesResult { stop: Some(sd), items, realtime: rt.map(|r| RtInfo { ts: r.ts, fetched_at: r.at / 1000, has_trip: None, provider: None }) })
	}

	/// A traffic event anywhere on the trip's whole way, from its first stop to its last.
	pub fn trip_risk(&self, f: &GtfsFeed, ti: u32) -> Option<String> {
		let rev = crate::core::hazards::revision();
		{
			let mut c = self.risks.lock().unwrap();
			if c.0 != rev {
				*c = (rev, HashMap::new());
			}
			if let Some(r) = c.1.get(&ti) {
				return r.clone();
			}
		}
		let r = crate::core::hazards::on_way(&self.shape_of(f, ti));
		self.risks.lock().unwrap().1.insert(ti, r.clone());
		r
	}

	pub fn departure_dto(&self, f: &GtfsFeed, ti: u32, st: usize, date: u32, p: Pred, arrivals: bool) -> DepartureDto {
		let t = ti as usize;
		let stop = f.st_stop[st] as usize;
		DepartureDto {
			id: format!("{}:{}@{}:{}", self.def.id, f.trip_ids[t], date, f.st_seq[st]),
			provider: self.def.id.clone(),
			trip: self.trip_ref(f, ti, date),
			line: self.line_of(f, ti),
			headsign: if arrivals { f.stop_names[f.st_stop[f.trip_start[t] as usize] as usize].clone() } else { self.headsign(f, ti) },
			number: non_empty(&f.trip_short[t]).map(String::from),
			stop: StopRef { id: format!("{}:{}", self.def.id, f.stop_ids[stop]), name: f.stop_names[stop].clone(), platform: non_empty(&f.stop_platform[stop]).map(String::from), lat: Some(f.stop_lat[stop]), lon: Some(f.stop_lon[stop]) },
			seq: f.st_seq[st],
			scheduled: p.scheduled,
			predicted: p.predicted,
			delay: p.delay,
			status: p.status,
			live_at: p.at.filter(|_| p.status == "live"),
			vehicle: p.vehicle.map(|v| VehicleRef { id: v.id, label: v.label }),
			toward: None,
			via: None,
			start: Some({
				let m = (f.trip_first[t] as i64 / 60).rem_euclid(1440);
				format!("{:02}:{:02}", m / 60, m % 60)
			}),
			risk: self.trip_risk(f, ti),
		}
	}

	fn major_names(&self, f: &Arc<GtfsFeed>) -> Arc<HashSet<String>> {
		static CACHE: std::sync::OnceLock<Mutex<HashMap<String, (usize, Arc<HashSet<String>>)>>> = std::sync::OnceLock::new();
		let key = Arc::as_ptr(f) as usize;
		let cache = CACHE.get_or_init(Default::default);
		if let Some((k, v)) = cache.lock().unwrap().get(&self.def.id) {
			if *k == key {
				return v.clone();
			}
		}
		let mut by: HashMap<String, HashSet<u32>> = HashMap::new();
		for si in 0..f.stop_ids.len() {
			if f.stop_served[si] {
				by.entry(normalize(&f.stop_names[si])).or_default().extend(f.stop_routes[si].iter().copied());
			}
		}
		let mut v: Vec<(String, usize)> = by.into_iter().map(|(k, s)| (k, s.len())).collect();
		v.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
		let n = (v.len() / 10).max(12);
		let set: Arc<HashSet<String>> = Arc::new(v.into_iter().take(n).filter(|x| x.1 >= 3).map(|x| x.0).collect());
		cache.lock().unwrap().insert(self.def.id.clone(), (key, set.clone()));
		set
	}

	fn direction(&self, f: &GtfsFeed, majors: &HashSet<String>, ti: u32, st: usize, dto: &mut DepartureDto) {
		let end = f.trip_end[ti as usize] as usize;
		if st + 1 >= end {
			return;
		}
		let ns = f.st_stop[st + 1] as usize;
		dto.toward = Some(TowardDto { name: f.stop_names[ns].clone(), lat: f.stop_lat[ns], lon: f.stop_lon[ns] });
		let here = normalize(&f.stop_names[f.st_stop[st] as usize]);
		let last = normalize(&f.stop_names[f.st_stop[end - 1] as usize]);
		dto.via = (st + 1..end.min(st + 20))
			.map(|k| f.st_stop[k] as usize)
			.find(|&s| {
				let n = normalize(&f.stop_names[s]);
				n != here && n != last && majors.contains(&n)
			})
			.map(|s| f.stop_names[s].clone());
	}

	pub async fn trip(self: &Arc<Self>, r: &str) -> Result<Option<TripDto>, String> {
		self.trip_with(r, true).await
	}

	pub async fn trip_with(self: &Arc<Self>, r: &str, with_rt: bool) -> Result<Option<TripDto>, String> {
		let f = self.ensure().await?;
		let Some((ti, date)) = self.parse_trip_ref(&f, r) else { return Ok(None) };
		let rt = if with_rt { self.trip_updates().await } else { None };
		let vp = if with_rt { self.vehicle_positions().await } else { None };
		let base = service_day_start(date, f.tz);
		let t = ti as usize;
		if with_rt && self.mybus_base().is_some() {
			let key = format!("{}@{date}", f.trip_ids[t]);
			let label = rt.as_ref().and_then(|r| r.map.get(&key)).and_then(|tu| tu.vehicle.as_ref()).and_then(|v| v.label.clone().or_else(|| v.id.clone()));
			if let Some(label) = label {
				self.refresh_vehicle_predictions(&f, ti, &label).await;
			}
		}
		let mut stops = vec![];
		for k in f.trip_start[t] as usize..f.trip_end[t] as usize {
			let a = self.predict(&f, rt.as_deref(), ti, date, k, true);
			let d = self.predict(&f, rt.as_deref(), ti, date, k, false);
			let status = if d.status == "skipped" || d.status == "cancelled" {
				d.status
			} else if d.status == "live" || a.status == "live" {
				"live"
			} else {
				"scheduled"
			};
			stops.push(TripStopDto {
				stop: self.stop_dto(&f, f.st_stop[k], None),
				seq: f.st_seq[k],
				arr: base + f.st_arr[k] as i64,
				dep: base + f.st_dep[k] as i64,
				pred_arr: a.predicted,
				pred_dep: d.predicted,
				delay: d.delay.or(a.delay),
				live_at: d.at.or(a.at).filter(|_| status == "live"),
				status,
			});
		}
		let tid = &f.trip_ids[t];
		let live = vp.as_ref().and_then(|v| v.get(&format!("{tid}@{date}")).or_else(|| v.get(tid)));
		let vehicle = match live {
			Some(v) if v.lat.is_some_and(|x| x != 0.0) => Some(self.live_vehicle_dto(&f, v, Some(ti), date, rt.as_deref())),
			_ if !with_rt => None,
			_ => self.estimate_vehicle(&f, ti, date, base, rt.as_deref(), now()),
		};
		let cancelled = !stops.is_empty() && stops.iter().all(|s| s.status == "cancelled");
		let has_trip = stops.iter().any(|s| s.status != "scheduled");
		Ok(Some(TripDto {
			provider: self.def.id.clone(),
			trip: self.trip_ref(&f, ti, date),
			line: self.line_of(&f, ti),
			headsign: self.headsign(&f, ti),
			number: non_empty(&f.trip_short[t]).map(String::from),
			date,
			cancelled,
			stops,
			vehicle,
			shape: self.shape_of(&f, ti),
			shape_exact: self.shape_exact(&f, ti),
			realtime: rt.map(|r| RtInfo { ts: r.ts, fetched_at: r.at / 1000, has_trip: Some(has_trip), provider: None }),
		}))
	}

	pub fn shape_of(&self, f: &GtfsFeed, ti: u32) -> Vec<[f64; 2]> {
		let t = ti as usize;
		let mut out = vec![];
		if f.trip_shape[t] >= 0 {
			if let Some(sh) = f.shapes.get(&(f.trip_shape[t] as u32)) {
				if sh.len() >= 4 {
					let n = sh.len() / 2;
					let step = (n / 600).max(1);
					let mut i = 0;
					while i < n {
						out.push([round5(sh[i * 2] as f64), round5(sh[i * 2 + 1] as f64)]);
						i += step;
					}
					out.push([round5(sh[(n - 1) * 2] as f64), round5(sh[(n - 1) * 2 + 1] as f64)]);
					return out;
				}
			}
		}
		for k in f.trip_start[t] as usize..f.trip_end[t] as usize {
			let s = f.st_stop[k] as usize;
			out.push([round5(f.stop_lat[s]), round5(f.stop_lon[s])]);
		}
		out
	}

	pub fn live_vehicle_dto(&self, f: &GtfsFeed, v: &VehiclePosition, ti: Option<u32>, date: u32, rt: Option<&TuIndex>) -> VehicleDto {
		let mut delay = None;
		let mut next = None;
		if let Some(ti) = ti {
			let t = now();
			let ahead = v.progress.and(v.seq).map(|s| if v.status == Some(1) { s } else { s + 1 });
			for k in f.trip_start[ti as usize] as usize..f.trip_end[ti as usize] as usize {
				let p = self.predict(f, rt, ti, date, k, true);
				let reached = match ahead {
					Some(n) => f.st_seq[k] as i64 >= n,
					None => p.predicted.unwrap_or(p.scheduled) >= t - 20 || v.seq.is_some_and(|s| f.st_seq[k] as i64 >= s),
				};
				if reached {
					delay = p.delay;
					next = Some(f.stop_names[f.st_stop[k] as usize].clone());
					break;
				}
			}
		}
		let vid = v.vehicle.as_ref().and_then(|x| x.id.clone());
		let label = v.vehicle.as_ref().and_then(|x| x.label.clone());
		let key = vid.clone().or_else(|| if v.id.is_empty() { None } else { Some(v.id.clone()) }).or_else(|| v.trip.as_ref().and_then(|t| t.trip_id.clone())).unwrap_or_default();
		VehicleDto {
			id: format!("{}:{}", self.def.id, key),
			provider: self.def.id.clone(),
			kind: "live",
			basis: None,
			trip: ti.map(|ti| self.trip_ref(f, ti, date)),
			line: match ti {
				Some(ti) => self.line_of(f, ti),
				None => match v.trip.as_ref().and_then(|t| t.route_id.as_deref()).map(|r| r.trim()).filter(|r| !r.is_empty()) {
					Some(r) => match (0..f.trip_ids.len()).find(|&ti| non_empty(&f.route_short[f.trip_route[ti] as usize]).map(|s| s.trim()) == Some(r)) {
						Some(ti) => self.line_of(f, ti as u32),
						None => LineDto { id: String::new(), name: r.to_string(), long: String::new(), color: self.def.color.clone(), text_color: "#fff".into(), mode: "bus" },
					},
					None => LineDto { id: String::new(), name: label.clone().unwrap_or_default(), long: String::new(), color: self.def.color.clone(), text_color: "#fff".into(), mode: "bus" },
				},
			},
			headsign: ti.map(|ti| self.headsign(f, ti)),
			lat: round6(v.lat.unwrap_or(0.0)),
			lon: round6(v.lon.unwrap_or(0.0)),
			bearing: v.bearing,
			speed: v.speed,
			ts: v.timestamp.map(|x| x as i64),
			delay,
			next_stop: next,
			label,
			vehicle_id: vid,
			features: v.features.clone(),
			continues_as: v.continues_as.clone(),
			stop_seq: if ti.is_some() && self.def.rt_by_start { v.seq } else { None },
			at_stop: (v.status == Some(1)).then_some(true),
			moving: v.moving,
			progress: v.progress,
		}
	}

	pub fn shape_exact(&self, f: &GtfsFeed, ti: u32) -> bool {
		let s = f.trip_shape[ti as usize];
		s >= 0 && f.shapes.get(&(s as u32)).is_some_and(|sh| sh.len() >= 8)
	}

	pub fn estimate_vehicle(&self, f: &GtfsFeed, ti: u32, date: u32, base: i64, rt: Option<&TuIndex>, at: i64) -> Option<VehicleDto> {
		let t = ti as usize;
		let (a, b) = (f.trip_start[t] as usize, f.trip_end[t] as usize);
		let mut delay = 0i64;
		let mut has_rt = false;
		let mut times: Vec<(i64, i64)> = Vec::with_capacity(b - a);
		for k in a..b {
			let p = self.predict(f, rt, ti, date, k, false);
			if p.status == "cancelled" {
				return None;
			}
			if let Some(d) = p.delay {
				delay = d;
				has_rt = true;
			}
			times.push((base + f.st_arr[k] as i64 + delay, base + f.st_dep[k] as i64 + delay));
		}
		if times.is_empty() || at < times[0].1 - 60 || at > times[times.len() - 1].0 + 60 {
			return None;
		}
		let s0 = f.st_stop[a] as usize;
		let (mut lat, mut lon, mut bearing, mut next) = (f.stop_lat[s0], f.stop_lon[s0], None, f.stop_names[s0].clone());
		for i in 0..times.len() {
			let k = a + i;
			let s = f.st_stop[k] as usize;
			if at <= times[i].1 {
				next = f.stop_names[s].clone();
				if at >= times[i].0 || i == 0 {
					lat = f.stop_lat[s];
					lon = f.stop_lon[s];
				} else {
					let p = f.st_stop[k - 1] as usize;
					let (t0, t1) = (times[i - 1].1, times[i].0);
					let r = if t1 > t0 { ((at - t0) as f64 / (t1 - t0) as f64).clamp(0.0, 1.0) } else { 1.0 };
					let (la0, lo0, la1, lo1) = (f.stop_lat[p], f.stop_lon[p], f.stop_lat[s], f.stop_lon[s]);
					let on_shape = if self.shape_exact(f, ti) { f.shapes.get(&(f.trip_shape[t] as u32)).and_then(|sh| point_on_shape(sh, (la0, lo0), (la1, lo1), r)) } else { None };
					match on_shape {
						Some((la, lo, br)) => {
							lat = la;
							lon = lo;
							bearing = br;
						}
						None => {
							let (la, lo) = if r < 0.5 { (la0, lo0) } else { (la1, lo1) };
							lat = la;
							lon = lo;
						}
					}
				}
				break;
			}
			lat = f.stop_lat[s];
			lon = f.stop_lon[s];
		}
		Some(VehicleDto {
			id: format!("{}:est:{}@{}", self.def.id, f.trip_ids[t], date),
			provider: self.def.id.clone(),
			kind: "estimated",
			basis: Some(if has_rt { "realtime-delay" } else { "schedule" }),
			trip: Some(self.trip_ref(f, ti, date)),
			line: self.line_of(f, ti),
			headsign: Some(self.headsign(f, ti)),
			lat: round6(lat),
			lon: round6(lon),
			bearing,
			speed: None,
			ts: Some(at),
			delay: if has_rt { Some(delay) } else { None },
			next_stop: Some(next),
			label: None,
			vehicle_id: None,
			features: vec![],
			continues_as: None,
			stop_seq: None,
			at_stop: None,
			moving: None,
			progress: None,
		})
	}

	pub async fn vehicles(self: &Arc<Self>, bbox: [f64; 4], estimated: bool, limit: usize) -> Result<Vec<VehicleDto>, String> {
		let f = self.ensure().await?;
		let [s, w, n, e] = bbox;
		let in_box = |la: f64, lo: f64| la >= s && la <= n && lo >= w && lo <= e;
		let mut out = vec![];
		let rt = self.trip_updates_when(false).await;
		let vp = self.vehicle_positions_when(false).await;
		let mut live_trips = HashSet::new();
		if let Some(vp) = &vp {
			let today = date_key(now(), f.tz);
			for v in &vp.feed.vehicles {
				let (Some(la), Some(lo)) = (v.lat, v.lon) else { continue };
				if la == 0.0 || !in_box(la, lo) {
					continue;
				}
				let ti = v.trip.as_ref().and_then(|t| t.trip_id.as_ref()).and_then(|id| f.trip_idx.get(id).copied());
				let date = v.trip.as_ref().and_then(|t| t.start_date.as_ref()).and_then(|d| d.parse().ok()).unwrap_or(today);
				if let Some(ti) = ti {
					live_trips.insert(ti);
				}
				out.push(self.live_vehicle_dto(&f, v, ti, date, rt.as_deref()));
				if out.len() >= limit {
					break;
				}
			}
		}
		if estimated && vp.is_none() {
			let t = now();
			for a in f.active_trips(t, &|ti| live_trips.contains(&ti)) {
				if let Some(v) = self.estimate_vehicle(&f, a.trip, a.date, a.base, rt.as_deref(), t) {
					if in_box(v.lat, v.lon) {
						out.push(v);
					}
				}
				if out.len() >= limit {
					break;
				}
			}
		}
		Ok(out)
	}

	pub async fn alerts(self: &Arc<Self>) -> Vec<Value> {
		let mut out = vec![];
		let Some(src) = &self.rt_alerts else { return out };
		let Some(feed) = src.get().await else { return out };
		let f = self.feed();
		let t = now() as u64;
		for a in &feed.alerts {
			let active = a.periods.is_empty() || a.periods.iter().any(|p| p.start.map(|s| s == 0 || s <= t + 3600).unwrap_or(true) && p.end.map(|e| e == 0 || e >= t).unwrap_or(true));
			if !active {
				continue;
			}
			let pick = |arr: &Vec<crate::realtime::gtfsrt::Translated>| arr.iter().find(|x| x.lang.starts_with("sk")).or(arr.first()).map(|x| x.text.clone());
			let mut lines: Vec<String> = vec![];
			let mut stops: Vec<String> = vec![];
			if let Some(f) = &f {
				for e in &a.entities {
					if let Some(ri) = e.route_id.as_ref().and_then(|r| f.route_idx.get(r)) {
						let ri = *ri as usize;
						push_unique(&mut lines, non_empty(&f.route_short[ri]).unwrap_or(&f.route_long[ri]).to_string());
					}
					if let Some(ti) = e.trip.as_ref().and_then(|t| t.trip_id.as_ref()).filter(|_| !self.def.rt_by_number).and_then(|id| f.trip_idx.get(id)) {
						push_unique(&mut lines, self.line_name(f, *ti));
					}
					if let Some(si) = e.stop_id.as_ref().and_then(|s| f.stop_idx.get(s)) {
						push_unique(&mut stops, f.stop_names[*si as usize].clone());
					}
				}
			}
			let effect = match a.effect.unwrap_or(8) {
				1 => "no-service",
				2 => "reduced-service",
				3 => "delays",
				4 => "detour",
				5 => "additional-service",
				6 => "modified-service",
				7 => "other",
				9 => "stop-moved",
				10 => "no-effect",
				11 => "accessibility",
				_ => "unknown",
			};
			let header = pick(&a.header).unwrap_or_default();
			let description = pick(&a.description).unwrap_or_default();
			let points = f.as_ref().map(|f| self.alert_points(f, &stops, &format!("{header} {description}"))).unwrap_or_default();
			out.push(json!({
				"Id": format!("{}:{}", self.def.id, a.id),
				"Provider": self.def.id,
				"Kind": "alert",
				"Points": points,
				"Effect": effect,
				"Header": header,
				"Description": description,
				"Url": pick(&a.url),
				"Start": a.periods.first().and_then(|p| p.start),
				"End": a.periods.first().and_then(|p| p.end),
				"Lines": lines,
				"Stops": stops,
			}));
		}
		out
	}

	fn alert_points(&self, f: &GtfsFeed, stops: &[String], text: &str) -> Vec<Value> {
		let mut names: Vec<String> = stops.to_vec();
		if names.is_empty() {
			let hay = format!(" {} ", normalize(text));
			let mut found: Vec<(usize, String)> = vec![];
			let mut seen = HashSet::new();
			for si in 0..f.stop_ids.len() {
				if !f.stop_served[si] {
					continue;
				}
				let n = normalize(&f.stop_names[si]);
				if n.chars().count() < 5 || !seen.insert(n.clone()) {
					continue;
				}
				if hay.contains(&format!(" {n} ")) {
					found.push((n.len(), f.stop_names[si].clone()));
				}
			}
			found.sort_by(|a, b| b.0.cmp(&a.0));
			names = found.into_iter().take(8).map(|x| x.1).collect();
		}
		let mut out = vec![];
		for name in names {
			let key = normalize(&name);
			let members: Vec<usize> = (0..f.stop_ids.len()).filter(|&s| f.stop_served[s] && normalize(&f.stop_names[s]) == key).collect();
			if members.is_empty() {
				continue;
			}
			let (lat, lon) = f.center(members.iter().copied());
			out.push(json!({ "Name": name, "Lat": lat, "Lon": lon, "Ids": members.iter().map(|&s| format!("{}:{}", self.def.id, f.stop_ids[s])).collect::<Vec<_>>() }));
		}
		out
	}

	pub async fn disruptions(self: &Arc<Self>, delay_threshold_sec: i64) -> Result<Vec<Value>, String> {
		let f = self.ensure().await?;
		let mut out = self.alerts().await;
		let Some(rt) = self.trip_updates().await else { return Ok(out) };
		let t = now();
		let mut cancelled: BTreeMap<String, Vec<(i64, Value)>> = BTreeMap::new();
		let mut delayed: BTreeMap<String, Vec<(i64, Value)>> = BTreeMap::new();
		let mut seen = HashSet::new();
		for tu in rt.map.values() {
			if !seen.insert(Arc::as_ptr(tu)) {
				continue;
			}
			let Some(ti) = tu.trip.trip_id.as_ref().and_then(|id| f.trip_idx.get(id)).copied() else { continue };
			let date = tu.trip.start_date.as_ref().and_then(|d| d.parse().ok()).unwrap_or_else(|| date_key(t, f.tz));
			let base = service_day_start(date, f.tz);
			let ts = ti as usize;
			if base + (f.trip_last[ts] as i64) < t - 600 {
				continue;
			}
			let name = self.line_name(&f, ti);
			if tu.trip.relationship == Some(3) {
				if base + (f.trip_first[ts] as i64) > t + 6 * 3600 {
					continue;
				}
				let time = base + f.trip_first[ts] as i64;
				cancelled.entry(name).or_default().push((time, json!({ "Trip": self.trip_ref(&f, ti, date), "Time": time, "Headsign": self.headsign(&f, ti) })));
				continue;
			}
			let mut max = tu.delay;
			for u in &tu.stops {
				let d = u.dep.as_ref().and_then(|e| e.delay).or_else(|| u.arr.as_ref().and_then(|e| e.delay));
				if let Some(d) = d {
					if max.map(|m| d > m).unwrap_or(true) {
						max = Some(d);
					}
				}
			}
			if let Some(m) = max {
				if m >= delay_threshold_sec && base + (f.trip_first[ts] as i64) <= t + 1800 {
					delayed.entry(name).or_default().push((m, json!({ "Trip": self.trip_ref(&f, ti, date), "Delay": m, "Headsign": self.headsign(&f, ti), "Number": non_empty(&f.trip_short[ts]) })));
				}
			}
		}
		for (name, mut list) in cancelled {
			list.sort_by_key(|x| x.0);
			let count = list.len();
			out.push(json!({ "Id": format!("{}:cancel:{}", self.def.id, name), "Provider": self.def.id, "Kind": "cancelled", "Lines": [name], "Items": list.into_iter().take(20).map(|x| x.1).collect::<Vec<_>>(), "Count": count }));
		}
		for (name, mut list) in delayed {
			list.sort_by_key(|x| -x.0);
			let count = list.len();
			let max = list.first().map(|x| x.0).unwrap_or(0);
			out.push(json!({ "Id": format!("{}:delay:{}", self.def.id, name), "Provider": self.def.id, "Kind": "delayed", "Lines": [name], "Items": list.into_iter().take(20).map(|x| x.1).collect::<Vec<_>>(), "Count": count, "MaxDelay": max }));
		}
		Ok(out)
	}

	pub async fn lines(self: &Arc<Self>) -> Result<Vec<LineSummary>, String> {
		let f = self.ensure().await?;
		let active = f.active_for(date_key(now(), f.tz));
		let mut map: HashMap<u32, (HashMap<String, u32>, u32)> = HashMap::new();
		for ti in 0..f.trip_ids.len() {
			let ri = f.trip_route[ti];
			let e = map.entry(ri).or_default();
			*e.0.entry(self.headsign(&f, ti as u32)).or_insert(0) += 1;
			if active[f.trip_service[ti] as usize] {
				e.1 += 1;
			}
		}
		let mut out: Vec<LineSummary> = map
			.into_iter()
			.map(|(ri, (heads, today))| {
				let r = ri as usize;
				let mut h: Vec<(String, u32)> = heads.into_iter().collect();
				h.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
				LineSummary {
					id: f.route_ids[r].clone(),
					name: non_empty(&f.route_short[r]).unwrap_or(&f.route_long[r]).to_string(),
					long: f.route_long[r].clone(),
					color: non_empty(&f.route_color[r]).unwrap_or(&self.def.color).to_string(),
					text_color: non_empty(&f.route_text_color[r]).unwrap_or("#ffffff").to_string(),
					mode: mode_of(f.route_type[r]),
					destinations: h.into_iter().take(2).map(|x| x.0).collect(),
					trips_today: today,
					provider: Some(self.def.id.clone()),
				}
			})
			.collect();
		out.sort_by(|a, b| natural_cmp(&a.name, &b.name));
		Ok(out)
	}

	pub async fn line(self: &Arc<Self>, route_id: &str) -> Result<Option<Value>, String> {
		let f = self.ensure().await?;
		let Some(&ri) = f.route_idx.get(route_id) else { return Ok(None) };
		let active = f.active_for(date_key(now(), f.tz));
		let mut patterns: HashMap<&[u32], (u32, u32, u32)> = HashMap::new();
		let mut order: Vec<&[u32]> = vec![];
		for ti in 0..f.trip_ids.len() {
			if f.trip_route[ti] != ri {
				continue;
			}
			let key = &f.st_stop[f.trip_start[ti] as usize..f.trip_end[ti] as usize];
			let e = patterns.entry(key).or_insert_with(|| {
				order.push(key);
				(ti as u32, 0, 0)
			});
			e.1 += 1;
			if active[f.trip_service[ti] as usize] {
				e.2 += 1;
			}
		}
		let mut list: Vec<(u32, u32, u32)> = order.iter().map(|k| patterns[k]).collect();
		list.sort_by(|a, b| b.2.cmp(&a.2).then(b.1.cmp(&a.1)));
		list.truncate(6);
		let r = ri as usize;
		Ok(Some(json!({
			"Id": route_id,
			"Provider": self.def.id,
			"Name": non_empty(&f.route_short[r]).unwrap_or(&f.route_long[r]),
			"Long": f.route_long[r],
			"Color": non_empty(&f.route_color[r]).unwrap_or(&self.def.color),
			"TextColor": non_empty(&f.route_text_color[r]).unwrap_or("#ffffff"),
			"Mode": mode_of(f.route_type[r]),
			"Patterns": list.iter().map(|&(ti, _, today)| json!({
				"Headsign": self.headsign(&f, ti),
				"Direction": f.trip_dir[ti as usize],
				"TripsToday": today,
				"Stops": (f.trip_start[ti as usize]..f.trip_end[ti as usize]).map(|k| self.stop_dto(&f, f.st_stop[k as usize], None)).collect::<Vec<_>>(),
				"Shape": self.shape_of(&f, ti),
				"ShapeExact": self.shape_exact(&f, ti),
			})).collect::<Vec<_>>(),
		})))
	}

	pub async fn search_trips(self: &Arc<Self>, q: &str, limit: usize) -> Result<Vec<TripSearchDto>, String> {
		let f = self.ensure().await?;
		let nq: String = normalize(q).chars().filter(|c| !c.is_whitespace()).collect();
		if nq.is_empty() {
			return Ok(vec![]);
		}
		let numeric = nq.chars().all(|c| c.is_ascii_digit());
		let date = date_key(now(), f.tz);
		let active = f.active_for(date);
		let base = service_day_start(date, f.tz);
		let mut out = vec![];
		for ti in 0..f.trip_ids.len() {
			if !active[f.trip_service[ti] as usize] {
				continue;
			}
			let ri = f.trip_route[ti] as usize;
			let a: String = normalize(&f.trip_short[ti]).chars().filter(|c| !c.is_whitespace()).collect();
			let b: String = normalize(&f.route_short[ri]).chars().filter(|c| !c.is_whitespace()).collect();
			let digits: String = b.chars().filter(|c| c.is_ascii_digit()).collect();
			let named = !numeric && nq.len() >= 3 && self.def.rail && {
				let long: String = normalize(&f.route_long[ri]).chars().filter(|c| !c.is_whitespace()).collect();
				!long.is_empty() && !long.chars().all(|c| c.is_ascii_digit()) && long.starts_with(&nq)
			};
			let hit = a == nq || b == nq || (b.ends_with(&nq) && numeric && digits == nq) || (b.starts_with(&nq) && nq.len() >= 3) || named;
			if !hit {
				continue;
			}
			let t = ti as u32;
			out.push(TripSearchDto {
				provider: self.def.id.clone(),
				trip: self.trip_ref(&f, t, date),
				line: self.line_of(&f, t),
				number: non_empty(&f.trip_short[ti]).map(String::from),
				headsign: self.headsign(&f, t),
				from: f.stop_names[f.st_stop[f.trip_start[ti] as usize] as usize].clone(),
				departure: base + f.trip_first[ti] as i64,
				arrival: base + f.trip_last[ti] as i64,
			});
			if out.len() >= limit {
				break;
			}
		}
		out.sort_by_key(|x| x.departure);
		Ok(out)
	}
}

fn push_unique(v: &mut Vec<String>, s: String) {
	if !v.contains(&s) {
		v.push(s);
	}
}

fn bearing_of(la0: f64, lo0: f64, la1: f64, lo1: f64) -> f64 {
	(((lo1 - lo0) * (la0 * std::f64::consts::PI / 180.0).cos()).atan2(la1 - la0) * 180.0 / std::f64::consts::PI + 360.0) % 360.0
}

pub fn point_on_shape(sh: &[f32], from: (f64, f64), to: (f64, f64), r: f64) -> Option<(f64, f64, Option<f64>)> {
	let n = sh.len() / 2;
	if n < 2 {
		return None;
	}
	let pt = |i: usize| (sh[i * 2] as f64, sh[i * 2 + 1] as f64);
	let nearest = |p: (f64, f64), start: usize| -> (usize, f64) {
		let mut best = (start, f64::MAX);
		for i in start..n {
			let q = pt(i);
			let d = crate::util::geo::distance(p.0, p.1, q.0, q.1);
			if d < best.1 {
				best = (i, d);
			}
		}
		best
	};
	let (i0, d0) = nearest(from, 0);
	let (i1, d1) = nearest(to, i0);
	if i1 <= i0 || d0 > 300.0 || d1 > 300.0 {
		return None;
	}
	let mut seg = Vec::with_capacity(i1 - i0);
	let mut total = 0.0;
	for i in i0..i1 {
		let (a, b) = (pt(i), pt(i + 1));
		let d = crate::util::geo::distance(a.0, a.1, b.0, b.1);
		seg.push(d);
		total += d;
	}
	if total <= 0.0 {
		return None;
	}
	let mut left = total * r.clamp(0.0, 1.0);
	for (k, d) in seg.iter().enumerate() {
		let (a, b) = (pt(i0 + k), pt(i0 + k + 1));
		if left <= *d || k == seg.len() - 1 {
			let f = if *d > 0.0 { (left / d).clamp(0.0, 1.0) } else { 0.0 };
			return Some((a.0 + (b.0 - a.0) * f, a.1 + (b.1 - a.1) * f, Some(bearing_of(a.0, a.1, b.0, b.1))));
		}
		left -= d;
	}
	None
}

pub fn train_number(s: &str) -> Option<String> {
	let digits: String = s.chars().skip_while(|c| !c.is_ascii_digit()).take_while(|c| c.is_ascii_digit()).collect();
	let trimmed = digits.trim_start_matches('0');
	if trimmed.is_empty() { None } else { Some(trimmed.to_string()) }
}

pub fn non_empty(s: &str) -> Option<&str> {
	if s.is_empty() { None } else { Some(s) }
}

#[cfg(test)]
mod tests {
	use super::{point_on_shape, train_number};

	#[test]
	fn follows_shape_not_straight_line() {
		let sh: Vec<f32> = vec![49.0, 18.0, 49.0, 18.01, 49.01, 18.01];
		let (la, lo, _) = point_on_shape(&sh, (49.0, 18.0), (49.01, 18.01), 0.5).unwrap();
		assert!((lo - 18.01).abs() < 1e-6 && la > 49.0 && la < 49.003);
		assert!(point_on_shape(&sh, (48.0, 17.0), (49.01, 18.01), 0.5).is_none());
	}

	#[test]
	fn train_numbers() {
		assert_eq!(train_number("120").as_deref(), Some("120"));
		assert_eq!(train_number("EC 120 VALAŠSKÝ EXPRES Púchov -> Praha").as_deref(), Some("120"));
		assert_eq!(train_number("Os 07552").as_deref(), Some("7552"));
		assert_eq!(train_number("REX"), None);
	}
}
