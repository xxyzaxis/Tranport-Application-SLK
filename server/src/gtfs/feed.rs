use crate::util::geo::GridIndex;
use crate::util::table::read_table;
use crate::util::text::normalize;
use crate::util::time::{add_days, date_key, parse_gtfs_time, parse_tz, service_day_start, weekday, DEFAULT_TZ};
use chrono_tz::Tz;
use std::collections::HashMap;
use std::io::Read;
use std::sync::{Arc, Mutex};

/// A stop an administrator moved or renamed. Applied to every feed when it is read.
#[derive(Debug, Clone, PartialEq)]
pub struct StopFix {
	pub lat: Option<f64>,
	pub lon: Option<f64>,
	pub name: Option<String>,
}

static FIXES: Mutex<Option<HashMap<String, Vec<(String, StopFix)>>>> = Mutex::new(None);

/// Replaces all stop fixes. Returns the providers whose fixes changed.
pub fn set_stop_fixes(list: Vec<(String, String, StopFix)>) -> Vec<String> {
	let mut next: HashMap<String, Vec<(String, StopFix)>> = HashMap::new();
	for (provider, stop, fix) in list {
		next.entry(provider).or_default().push((stop, fix));
	}
	for v in next.values_mut() {
		v.sort_by(|a, b| a.0.cmp(&b.0));
	}
	let mut g = FIXES.lock().unwrap();
	let old = g.take().unwrap_or_default();
	let mut changed: Vec<String> = next.keys().chain(old.keys()).filter(|k| next.get(*k) != old.get(*k)).cloned().collect();
	changed.sort();
	changed.dedup();
	*g = Some(next);
	changed
}

/// What fixes a provider's feed has to carry, as one comparable string.
pub fn fixes_of(provider: &str) -> String {
	FIXES.lock().unwrap().as_ref().and_then(|m| m.get(provider)).map(|v| format!("{v:?}")).unwrap_or_default()
}

const WANTED: [&str; 9] = ["agency.txt", "stops.txt", "routes.txt", "trips.txt", "stop_times.txt", "calendar.txt", "calendar_dates.txt", "feed_info.txt", "shapes.txt"];

#[derive(Debug, Clone, Copy)]
pub struct Dep {
	pub trip: u32,
	pub st: u32,
	pub date: u32,
	pub time: i64,
}

#[derive(Debug, Clone, Copy)]
pub struct ActiveTrip {
	pub trip: u32,
	pub date: u32,
	pub base: i64,
}

pub struct GtfsFeed {
	pub id: String,
	pub fixes: String,
	pub tz: Tz,
	pub stop_ids: Vec<String>,
	pub stop_names: Vec<String>,
	pub stop_lat: Vec<f64>,
	pub stop_lon: Vec<f64>,
	pub stop_platform: Vec<String>,
	// Stops whose place is only a guess (see place_unlocated). Nobody is sent there on foot.
	pub stop_guess: Vec<bool>,
	pub stop_type: Vec<u8>,
	pub stop_idx: HashMap<String, u32>,
	pub stop_parent: Vec<i32>,
	pub stop_norm: Vec<String>,
	pub stop_children: HashMap<u32, Vec<u32>>,
	pub route_ids: Vec<String>,
	pub route_short: Vec<String>,
	pub route_long: Vec<String>,
	pub route_type: Vec<i32>,
	pub route_color: Vec<String>,
	pub route_text_color: Vec<String>,
	pub route_idx: HashMap<String, u32>,
	pub service_mask: Vec<u8>,
	pub service_start: Vec<u32>,
	pub service_end: Vec<u32>,
	pub added: HashMap<u32, Vec<u32>>,
	pub removed: HashMap<u32, Vec<u32>>,
	pub valid_from: u32,
	pub valid_to: u32,
	// Share of trips published without any times. Nobody can be told when those go.
	pub timeless: f32,
	pub trip_ids: Vec<String>,
	pub trip_route: Vec<u32>,
	pub trip_service: Vec<u32>,
	pub trip_headsign: Vec<String>,
	pub trip_short: Vec<String>,
	pub trip_dir: Vec<i8>,
	pub trip_shape: Vec<i32>,
	pub trip_idx: HashMap<String, u32>,
	pub st_stop: Vec<u32>,
	pub st_arr: Vec<i32>,
	pub st_dep: Vec<i32>,
	pub st_flags: Vec<u8>,
	pub st_seq: Vec<i32>,
	pub st_trip: Vec<u32>,
	pub trip_start: Vec<u32>,
	pub trip_end: Vec<u32>,
	pub trip_first: Vec<i32>,
	pub trip_last: Vec<i32>,
	pub shapes: HashMap<u32, Vec<f32>>,
	pub stop_dep_offsets: Vec<u32>,
	pub stop_dep_idx: Vec<u32>,
	pub stop_served: Vec<bool>,
	pub stop_routes: Vec<Vec<u32>>,
	pub grid: GridIndex,
	active_cache: Mutex<Vec<(u32, Arc<Vec<bool>>)>>,
}

fn unzip(bytes: &[u8]) -> Result<HashMap<String, Vec<u8>>, String> {
	let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| format!("zip: {e}"))?;
	let mut out = HashMap::new();
	for i in 0..archive.len() {
		let mut f = archive.by_index(i).map_err(|e| format!("zip: {e}"))?;
		let name = f.name().rsplit('/').next().unwrap_or("").to_string();
		if !WANTED.contains(&name.as_str()) {
			continue;
		}
		let mut buf = Vec::with_capacity(f.size() as usize);
		f.read_to_end(&mut buf).map_err(|e| format!("zip {name}: {e}"))?;
		out.insert(name, buf);
	}
	Ok(out)
}

impl GtfsFeed {
	pub fn parse(bytes: &[u8], id: &str) -> Result<GtfsFeed, String> {
		let files = unzip(bytes)?;
		for req in ["stops.txt", "routes.txt", "trips.txt", "stop_times.txt"] {
			if !files.contains_key(req) {
				return Err(format!("[GtfsFeed] {id} missing {req}"));
			}
		}
		let mut f = GtfsFeed {
			id: id.to_string(),
			fixes: String::new(),
			tz: DEFAULT_TZ,
			stop_ids: vec![],
			stop_names: vec![],
			stop_lat: vec![],
			stop_lon: vec![],
			stop_platform: vec![],
			stop_guess: vec![],
			stop_type: vec![],
			stop_idx: HashMap::new(),
			stop_parent: vec![],
			stop_norm: vec![],
			stop_children: HashMap::new(),
			route_ids: vec![],
			route_short: vec![],
			route_long: vec![],
			route_type: vec![],
			route_color: vec![],
			route_text_color: vec![],
			route_idx: HashMap::new(),
			service_mask: vec![],
			service_start: vec![],
			service_end: vec![],
			added: HashMap::new(),
			removed: HashMap::new(),
			valid_from: 0,
			valid_to: 0,
			timeless: 0.0,
			trip_ids: vec![],
			trip_route: vec![],
			trip_service: vec![],
			trip_headsign: vec![],
			trip_short: vec![],
			trip_dir: vec![],
			trip_shape: vec![],
			trip_idx: HashMap::new(),
			st_stop: vec![],
			st_arr: vec![],
			st_dep: vec![],
			st_flags: vec![],
			st_seq: vec![],
			st_trip: vec![],
			trip_start: vec![],
			trip_end: vec![],
			trip_first: vec![],
			trip_last: vec![],
			shapes: HashMap::new(),
			stop_dep_offsets: vec![],
			stop_dep_idx: vec![],
			stop_served: vec![],
			stop_routes: vec![],
			grid: GridIndex::new(&[], &[]),
			active_cache: Mutex::new(Vec::new()),
		};
		if let Some(b) = files.get("agency.txt") {
			read_table(b, |c, r| {
				let tz = r.get(c.col("agency_timezone"));
				if !tz.is_empty() {
					f.tz = parse_tz(tz);
				}
			});
		}
		f.parse_stops(&files["stops.txt"]);
		f.parse_routes(&files["routes.txt"]);
		let mut service_ids = HashMap::new();
		f.parse_calendar(files.get("calendar.txt").map(|v| v.as_slice()), files.get("calendar_dates.txt").map(|v| v.as_slice()), &mut service_ids);
		let mut shape_ids = HashMap::new();
		f.parse_trips(&files["trips.txt"], &mut service_ids, &mut shape_ids);
		f.parse_stop_times(&files["stop_times.txt"]);
		f.drop_timeless();
		f.place_unlocated();
		if let Some(b) = files.get("shapes.txt") {
			f.parse_shapes(b, &shape_ids);
		}
		if let Some(b) = files.get("feed_info.txt") {
			let (mut vf, mut vt) = (f.valid_from, f.valid_to);
			read_table(b, |c, r| {
				if let Ok(v) = r.get(c.col("feed_start_date")).trim().parse() {
					vf = v;
				}
				if let Ok(v) = r.get(c.col("feed_end_date")).trim().parse() {
					vt = v;
				}
			});
			f.valid_from = vf;
			f.valid_to = vt;
		}
		f.build_stop_index();
		f.grid = GridIndex::new(&f.stop_lat, &f.stop_lon);
		Ok(f)
	}

	fn parse_stops(&mut self, b: &[u8]) {
		let mut parents: Vec<String> = vec![];
		let mut cols: Option<[Option<usize>; 7]> = None;
		read_table(b, |c, r| {
			let k = *cols.get_or_insert_with(|| [c.col("stop_id"), c.col("stop_name"), c.col("stop_lat"), c.col("stop_lon"), c.col("parent_station"), c.col("platform_code"), c.col("location_type")]);
			self.stop_ids.push(r.get(k[0]).to_string());
			self.stop_names.push(r.get(k[1]).replace(",,", ", "));
			self.stop_lat.push(r.get(k[2]).trim().parse().unwrap_or(0.0));
			self.stop_lon.push(r.get(k[3]).trim().parse().unwrap_or(0.0));
			parents.push(r.get(k[4]).to_string());
			self.stop_platform.push(r.get(k[5]).to_string());
			self.stop_type.push(r.get(k[6]).trim().parse().unwrap_or(0));
		});
		self.stop_idx = self.stop_ids.iter().enumerate().map(|(i, s)| (s.clone(), i as u32)).collect();
		self.stop_parent = parents.iter().map(|p| if p.is_empty() { -1 } else { self.stop_idx.get(p).map(|&x| x as i32).unwrap_or(-1) }).collect();
		for (i, &p) in self.stop_parent.iter().enumerate() {
			if p >= 0 {
				self.stop_children.entry(p as u32).or_default().push(i as u32);
			}
		}
		self.stop_norm = self.stop_names.iter().map(|n| normalize(n)).collect();
		self.fix_positions();
	}

	pub fn located(&self, s: usize) -> bool {
		self.stop_lat[s] != 0.0 || self.stop_lon[s] != 0.0
	}

	pub fn center(&self, stops: impl Iterator<Item = usize>) -> (f64, f64) {
		let (mut la, mut lo, mut n) = (0.0, 0.0, 0.0);
		for s in stops.filter(|&s| self.located(s)) {
			la += self.stop_lat[s];
			lo += self.stop_lon[s];
			n += 1.0;
		}
		if n == 0.0 { (0.0, 0.0) } else { (la / n, lo / n) }
	}

	fn fix_positions(&mut self) {
		let ok = |la: f64, lo: f64| (40.0..60.0).contains(&la) && (5.0..35.0).contains(&lo);
		let mut known: HashMap<String, (f64, f64)> = HashMap::new();
		for i in 0..self.stop_ids.len() {
			if ok(self.stop_lat[i], self.stop_lon[i]) {
				known.entry(self.stop_norm[i].clone()).or_insert((self.stop_lat[i], self.stop_lon[i]));
			}
		}
		for i in 0..self.stop_ids.len() {
			if ok(self.stop_lat[i], self.stop_lon[i]) {
				continue;
			}
			let p = self.stop_parent[i];
			let from_parent = (p >= 0).then(|| (self.stop_lat[p as usize], self.stop_lon[p as usize])).filter(|&(a, b)| ok(a, b));
			let (la, lo) = from_parent.or_else(|| known.get(&self.stop_norm[i]).copied()).unwrap_or((0.0, 0.0));
			self.stop_lat[i] = la;
			self.stop_lon[i] = lo;
		}
	}

	/// Some operators geocode a stop to a same-named village elsewhere, so a bus would have to cover
	/// tens of kilometres in a minute or two to reach it. A stop that is unreachable like that from
	/// its neighbours on most of its trips loses its position, and place_unlocated places it again.
	fn drop_misplaced(&mut self) {
		for i in self.unreachable() {
			self.stop_lat[i] = 0.0;
			self.stop_lon[i] = 0.0;
		}
	}

	/// Stops that a bus could not reach from their neighbours (over 150 km/h for more than 5 km)
	/// on most of their trips.
	fn unreachable(&self) -> Vec<usize> {
		let n = self.stop_ids.len();
		let km = |a: usize, b: usize| {
			let dlat = self.stop_lat[a] - self.stop_lat[b];
			let dlon = (self.stop_lon[a] - self.stop_lon[b]) * self.stop_lat[a].to_radians().cos();
			(dlat * dlat + dlon * dlon).sqrt() * 111.2
		};
		let mut legs = vec![(0u32, 0u32); n];
		let mut bad_legs: Vec<(usize, usize)> = vec![];
		for ti in 0..self.trip_start.len() {
			let (a, b) = (self.trip_start[ti] as usize, self.trip_end[ti] as usize);
			let mut prev: Option<usize> = None;
			for k in a..b {
				let s1 = self.st_stop[k] as usize;
				if !self.located(s1) {
					continue;
				}
				let Some(p) = prev.replace(k) else { continue };
				let s0 = self.st_stop[p] as usize;
				if s0 == s1 {
					continue;
				}
				let d = km(s0, s1);
				let hours = ((self.st_arr[k] - self.st_dep[p]).max(60)) as f64 / 3600.0;
				let bad = d > 5.0 && d / hours > 150.0;
				if bad {
					bad_legs.push((s0, s1));
				}
				for s in [s0, s1] {
					legs[s].0 += 1;
					legs[s].1 += bad as u32;
				}
			}
		}
		let mut out: Vec<usize> = (0..n).filter(|&i| legs[i].1 > 0 && legs[i].1 * 10 >= legs[i].0 * 6).collect();
		// Neither end of an impossible leg stands out: the one far from the town its name starts
		// with is the wrong one.
		let off_town = |i: usize| {
			super::places::locate(&self.stop_names[i], Some((self.stop_lat[i], self.stop_lon[i])))
				.map(|p| ((p.0 - self.stop_lat[i]).powi(2) + ((p.1 - self.stop_lon[i]) * p.0.to_radians().cos()).powi(2)).sqrt() * 111.2)
		};
		for (a, b) in bad_legs {
			if out.contains(&a) || out.contains(&b) {
				continue;
			}
			match (off_town(a), off_town(b)) {
				(Some(x), Some(y)) if x > 15.0 && y < 15.0 => out.push(a),
				(Some(x), Some(y)) if y > 15.0 && x < 15.0 => out.push(b),
				_ => {}
			}
		}
		out
	}

	/// After placing, a stop that is still unreachable from its neighbours (a village name that
	/// exists twice, with the operator's position at the wrong one) moves to the municipality of
	/// its name next to its route, or else between its neighbours.
	fn repair_unreachable(&mut self) {
		let bad = self.unreachable();
		if bad.is_empty() {
			return;
		}
		let flagged: std::collections::HashSet<usize> = bad.iter().copied().collect();
		let mut hint: HashMap<usize, (f64, f64, u32)> = HashMap::new();
		for ti in 0..self.trip_start.len() {
			let (a, b) = (self.trip_start[ti] as usize, self.trip_end[ti] as usize);
			for k in a..b {
				let s = self.st_stop[k] as usize;
				if !flagged.contains(&s) {
					continue;
				}
				for j in [k.checked_sub(1).filter(|&j| j >= a), Some(k + 1).filter(|&j| j < b)].into_iter().flatten() {
					let o = self.st_stop[j] as usize;
					if o != s && !flagged.contains(&o) && self.located(o) {
						let e = hint.entry(s).or_insert((0.0, 0.0, 0));
						e.0 += self.stop_lat[o];
						e.1 += self.stop_lon[o];
						e.2 += 1;
					}
				}
			}
		}
		for i in bad {
			let Some(&(la, lo, c)) = hint.get(&i) else { continue };
			let h = (la / c as f64, lo / c as f64);
			let near = super::places::locate(&self.stop_names[i], Some(h)).filter(|p| ((p.0 - h.0).powi(2) + ((p.1 - h.1) * h.0.to_radians().cos()).powi(2)).sqrt() * 111.2 < 25.0);
			let p = near.unwrap_or(h);
			self.stop_lat[i] = p.0;
			self.stop_lon[i] = p.1;
			self.stop_guess[i] = true;
		}
	}

	pub fn guessed(&self, s: usize) -> bool {
		self.stop_guess.get(s).copied().unwrap_or(false)
	}

	/// Some operators publish stops without a position (0,0 or -1,-1, which would put them off the
	/// coast of Africa). Place them from the timetable itself, best source first:
	/// 1. between the located stops before and after them on each trip, by travel time;
	/// 2. at the middle of the located stops of the same town ("Town,Part,Stop" names);
	/// 3. at the centre of the municipality its name starts with (places_sk.tsv);
	/// 4. a parent station at the middle of its platforms;
	/// then any of them whose name matches an OpenStreetMap stop nearby moves there (stops_osm_sk.tsv).
	/// Stops that none of these can place keep 0,0 and are left off the map.
	fn place_unlocated(&mut self) {
		let n = self.stop_ids.len();
		self.drop_misplaced();
		let real: Vec<bool> = (0..n).map(|i| self.located(i)).collect();
		self.stop_guess = real.iter().map(|r| !r).collect();
		if real.iter().all(|&r| r) {
			return;
		}
		let mut sum = vec![(0.0f64, 0.0f64, 0u32); n];
		for ti in 0..self.trip_start.len() {
			let (a, b) = (self.trip_start[ti] as usize, self.trip_end[ti] as usize);
			let mut last: Option<usize> = None;
			for k in a..b {
				let s = self.st_stop[k] as usize;
				if !real[s] {
					continue;
				}
				if let Some(l) = last {
					if k - l > 1 {
						let (s0, s1) = (self.st_stop[l] as usize, s);
						let (t0, t1) = (self.st_dep[l].max(0) as f64, self.st_arr[k].max(0) as f64);
						for j in l + 1..k {
							let tj = self.st_arr[j] as f64;
							let f = if t1 > t0 && tj >= t0 && tj <= t1 { (tj - t0) / (t1 - t0) } else { (j - l) as f64 / (k - l) as f64 };
							let e = &mut sum[self.st_stop[j] as usize];
							e.0 += self.stop_lat[s0] + (self.stop_lat[s1] - self.stop_lat[s0]) * f;
							e.1 += self.stop_lon[s0] + (self.stop_lon[s1] - self.stop_lon[s0]) * f;
							e.2 += 1;
						}
					}
				}
				last = Some(k);
			}
		}
		let mut hint = vec![(0.0f64, 0.0f64, 0u32); n];
		for ti in 0..self.trip_start.len() {
			let (a, b) = (self.trip_start[ti] as usize, self.trip_end[ti] as usize);
			for k in a..b {
				let s = self.st_stop[k] as usize;
				if real[s] {
					continue;
				}
				let before = (a..k).rev().map(|j| self.st_stop[j] as usize).find(|&o| real[o]);
				let after = (k + 1..b).map(|j| self.st_stop[j] as usize).find(|&o| real[o]);
				for o in [before, after].into_iter().flatten() {
					hint[s].0 += self.stop_lat[o];
					hint[s].1 += self.stop_lon[o];
					hint[s].2 += 1;
				}
			}
		}
		let near_of = |i: usize| (hint[i].2 > 0).then(|| (hint[i].0 / hint[i].2 as f64, hint[i].1 / hint[i].2 as f64));
		let far = |p: (f64, f64), q: Option<(f64, f64)>| q.is_some_and(|q| ((p.0 - q.0).powi(2) + ((p.1 - q.1) * p.0.to_radians().cos()).powi(2)).sqrt() * 111.2 > 30.0);
		for i in 0..n {
			if !real[i] && sum[i].2 > 0 {
				self.stop_lat[i] = sum[i].0 / sum[i].2 as f64;
				self.stop_lon[i] = sum[i].1 / sum[i].2 as f64;
			}
		}
		let town = |name: &str| name.split(',').next().map(|t| normalize(t)).filter(|_| name.contains(','));
		let mut towns: HashMap<String, (f64, f64, u32)> = HashMap::new();
		for i in 0..n {
			if real[i] {
				if let Some(t) = town(&self.stop_names[i]) {
					let e = towns.entry(t).or_insert((0.0, 0.0, 0));
					e.0 += self.stop_lat[i];
					e.1 += self.stop_lon[i];
					e.2 += 1;
				}
			}
		}
		for i in 0..n {
			if self.located(i) {
				continue;
			}
			if let Some((la, lo, c)) = town(&self.stop_names[i]).and_then(|t| towns.get(&t).copied()) {
				let p = (la / c as f64, lo / c as f64);
				if !far(p, near_of(i)) {
					self.stop_lat[i] = p.0;
					self.stop_lon[i] = p.1;
				}
			}
		}
		let placed: Vec<usize> = (0..n).filter(|&i| self.located(i)).collect();
		let centre = (!placed.is_empty()).then(|| (placed.iter().map(|&i| self.stop_lat[i]).sum::<f64>() / placed.len() as f64, placed.iter().map(|&i| self.stop_lon[i]).sum::<f64>() / placed.len() as f64));
		for i in 0..n {
			if self.located(i) || self.stop_children.contains_key(&(i as u32)) {
				continue;
			}
			if let Some((la, lo)) = super::places::locate(&self.stop_names[i], near_of(i).or(centre)) {
				self.stop_lat[i] = la;
				self.stop_lon[i] = lo;
			}
		}
		for i in 0..n {
			if self.located(i) {
				continue;
			}
			if let Some(kids) = self.stop_children.get(&(i as u32)) {
				let placed: Vec<usize> = kids.iter().map(|&k| k as usize).filter(|&k| self.located(k)).collect();
				if !placed.is_empty() {
					self.stop_lat[i] = placed.iter().map(|&k| self.stop_lat[k]).sum::<f64>() / placed.len() as f64;
					self.stop_lon[i] = placed.iter().map(|&k| self.stop_lon[k]).sum::<f64>() / placed.len() as f64;
				}
			}
		}
		// Exact positions from OpenStreetMap for the stops placed above, where one matches by name.
		for i in 0..n {
			if !real[i] && self.located(i) {
				if let Some((la, lo)) = super::places::osm_stop(&self.stop_names[i], (self.stop_lat[i], self.stop_lon[i])) {
					self.stop_lat[i] = la;
					self.stop_lon[i] = lo;
					self.stop_guess[i] = false;
				}
			}
		}
		self.repair_unreachable();
		self.apply_fixes();
	}

	fn apply_fixes(&mut self) {
		let list = FIXES.lock().unwrap().as_ref().and_then(|m| m.get(&self.id)).cloned().unwrap_or_default();
		self.fixes = format!("{list:?}");
		for (stop, fix) in list {
			let Some(&i) = self.stop_idx.get(&stop) else { continue };
			let i = i as usize;
			if let (Some(la), Some(lo)) = (fix.lat, fix.lon) {
				self.stop_lat[i] = la;
				self.stop_lon[i] = lo;
				self.stop_guess[i] = false;
			}
			if let Some(name) = fix.name.filter(|n| !n.trim().is_empty()) {
				self.stop_norm[i] = normalize(&name);
				self.stop_names[i] = name;
			}
		}
	}

	fn parse_routes(&mut self, b: &[u8]) {
		let mut cols: Option<[Option<usize>; 6]> = None;
		read_table(b, |c, r| {
			let k = *cols.get_or_insert_with(|| [c.col("route_id"), c.col("route_short_name"), c.col("route_long_name"), c.col("route_type"), c.col("route_color"), c.col("route_text_color")]);
			self.route_ids.push(r.get(k[0]).to_string());
			self.route_short.push(r.get(k[1]).to_string());
			self.route_long.push(r.get(k[2]).to_string());
			let t: i32 = r.get(k[3]).trim().parse().unwrap_or(3);
			self.route_type.push(if t == 0 && r.get(k[3]).trim().is_empty() { 3 } else { t });
			let color = r.get(k[4]).trim();
			self.route_color.push(if color.is_empty() { String::new() } else { format!("#{color}") });
			let tc = r.get(k[5]).trim();
			self.route_text_color.push(if tc.is_empty() { String::new() } else { format!("#{tc}") });
		});
		self.route_idx = self.route_ids.iter().enumerate().map(|(i, s)| (s.clone(), i as u32)).collect();
	}

	fn service(&mut self, ids: &mut HashMap<String, u32>, id: &str) -> u32 {
		if let Some(&i) = ids.get(id) {
			return i;
		}
		let i = self.service_mask.len() as u32;
		ids.insert(id.to_string(), i);
		self.service_mask.push(0);
		self.service_start.push(0);
		self.service_end.push(0);
		i
	}

	fn parse_calendar(&mut self, cal: Option<&[u8]>, dates: Option<&[u8]>, ids: &mut HashMap<String, u32>) {
		const DAYS: [&str; 7] = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
		let (mut min_date, mut max_date) = (99999999u32, 0u32);
		let mut rows: Vec<(String, u8, u32, u32)> = vec![];
		if let Some(b) = cal {
			read_table(b, |c, r| {
				let mut m = 0u8;
				for (k, d) in DAYS.iter().enumerate() {
					if r.get(c.col(d)).trim() == "1" {
						m |= 1 << k;
					}
				}
				rows.push((r.get(c.col("service_id")).to_string(), m, r.get(c.col("start_date")).trim().parse().unwrap_or(0), r.get(c.col("end_date")).trim().parse().unwrap_or(0)));
			});
		}
		for (id, m, s, e) in rows {
			let i = self.service(ids, &id) as usize;
			self.service_mask[i] = m;
			self.service_start[i] = s;
			self.service_end[i] = e;
			if m != 0 {
				min_date = min_date.min(s);
				max_date = max_date.max(e);
			}
		}
		let mut exc: Vec<(String, u32, bool)> = vec![];
		if let Some(b) = dates {
			read_table(b, |c, r| {
				exc.push((r.get(c.col("service_id")).to_string(), r.get(c.col("date")).trim().parse().unwrap_or(0), r.get(c.col("exception_type")).trim() == "1"));
			});
		}
		for (id, d, add) in exc {
			let i = self.service(ids, &id);
			if add {
				self.added.entry(d).or_default().push(i);
				min_date = min_date.min(d);
				max_date = max_date.max(d);
			} else {
				self.removed.entry(d).or_default().push(i);
			}
		}
		self.valid_from = if min_date == 99999999 { 0 } else { min_date };
		self.valid_to = max_date;
	}

	fn parse_trips(&mut self, b: &[u8], service_ids: &mut HashMap<String, u32>, shape_ids: &mut HashMap<String, u32>) {
		let mut rows: Vec<[String; 7]> = vec![];
		let mut cols: Option<[Option<usize>; 7]> = None;
		read_table(b, |c, r| {
			let k = *cols.get_or_insert_with(|| [c.col("trip_id"), c.col("route_id"), c.col("service_id"), c.col("trip_headsign"), c.col("trip_short_name"), c.col("direction_id"), c.col("shape_id")]);
			rows.push(std::array::from_fn(|i| r.get(k[i]).to_string()));
		});
		for [tid, rid, sid, head, short, dir, shape] in rows {
			let Some(&ri) = self.route_idx.get(&rid) else { continue };
			let si = self.service(service_ids, &sid);
			self.trip_ids.push(tid);
			self.trip_route.push(ri);
			self.trip_service.push(si);
			self.trip_headsign.push(head);
			self.trip_short.push(short);
			self.trip_dir.push(dir.trim().parse().unwrap_or(0));
			if shape.is_empty() {
				self.trip_shape.push(-1);
			} else {
				let n = shape_ids.len() as u32;
				let k = *shape_ids.entry(shape).or_insert(n);
				self.trip_shape.push(k as i32);
			}
		}
		self.trip_idx = self.trip_ids.iter().enumerate().map(|(i, s)| (s.clone(), i as u32)).collect();
	}

	fn parse_stop_times(&mut self, b: &[u8]) {
		let mut trip: Vec<u32> = Vec::with_capacity(1 << 16);
		let mut seq: Vec<i32> = Vec::with_capacity(1 << 16);
		let mut stop: Vec<u32> = Vec::with_capacity(1 << 16);
		let mut arr: Vec<i32> = Vec::with_capacity(1 << 16);
		let mut dep: Vec<i32> = Vec::with_capacity(1 << 16);
		let mut flags: Vec<u8> = Vec::with_capacity(1 << 16);
		let mut cols: Option<[Option<usize>; 7]> = None;
		read_table(b, |c, r| {
			let k = *cols.get_or_insert_with(|| [c.col("trip_id"), c.col("arrival_time"), c.col("departure_time"), c.col("stop_id"), c.col("stop_sequence"), c.col("pickup_type"), c.col("drop_off_type")]);
			let (Some(&ti), Some(&si)) = (self.trip_idx.get(r.get(k[0])), self.stop_idx.get(r.get(k[3]))) else { return };
			trip.push(ti);
			seq.push(r.get(k[4]).trim().parse().unwrap_or(0));
			stop.push(si);
			let a = parse_gtfs_time(r.get(k[1]));
			let d = parse_gtfs_time(r.get(k[2]));
			arr.push(if a < 0 { d } else { a });
			dep.push(if d < 0 { a } else { d });
			flags.push((if r.get(k[5]).trim() == "1" { 1 } else { 0 }) | (if r.get(k[6]).trim() == "1" { 2 } else { 0 }));
		});
		let n = trip.len();
		let nt = self.trip_ids.len();
		let mut count = vec![0u32; nt + 1];
		for &t in &trip {
			count[t as usize + 1] += 1;
		}
		for i in 0..nt {
			count[i + 1] += count[i];
		}
		let mut order = vec![0u32; n];
		let mut pos: Vec<u32> = count[..nt].to_vec();
		for (i, &t) in trip.iter().enumerate() {
			order[pos[t as usize] as usize] = i as u32;
			pos[t as usize] += 1;
		}
		self.st_stop = vec![0; n];
		self.st_arr = vec![0; n];
		self.st_dep = vec![0; n];
		self.st_flags = vec![0; n];
		self.st_seq = vec![0; n];
		self.st_trip = vec![0; n];
		self.trip_start = count[..nt].to_vec();
		self.trip_end = count[1..].to_vec();
		for ti in 0..nt {
			let (a, bb) = (self.trip_start[ti] as usize, self.trip_end[ti] as usize);
			let slice = &mut order[a..bb];
			slice.sort_by_key(|&o| seq[o as usize]);
			for (k, &o) in slice.iter().enumerate() {
				let o = o as usize;
				self.st_stop[a + k] = stop[o];
				self.st_arr[a + k] = arr[o];
				self.st_dep[a + k] = dep[o];
				self.st_flags[a + k] = flags[o];
				self.st_seq[a + k] = seq[o];
				self.st_trip[a + k] = ti as u32;
			}
			let mut last: i64 = -1;
			for k in a..bb {
				if self.st_dep[k] >= 0 {
					if last >= 0 && k as i64 - last > 1 {
						let l = last as usize;
						let (t0, t1) = (self.st_dep[l] as f64, self.st_arr[k] as f64);
						for j in l + 1..k {
							let v = (t0 + (t1 - t0) * (j - l) as f64 / (k - l) as f64).round() as i32;
							self.st_arr[j] = v;
							self.st_dep[j] = v;
						}
					}
					last = k as i64;
				}
			}
		}
		self.trip_first = (0..nt).map(|ti| if self.trip_end[ti] > self.trip_start[ti] { self.st_dep[self.trip_start[ti] as usize] } else { 0 }).collect();
		self.trip_last = (0..nt).map(|ti| if self.trip_end[ti] > self.trip_start[ti] { self.st_arr[self.trip_end[ti] as usize - 1] } else { 0 }).collect();
	}

	fn drop_timeless(&mut self) {
		let keep: Vec<bool> = (0..self.trip_ids.len()).map(|t| self.trip_end[t] > self.trip_start[t]).collect();
		let n = keep.iter().filter(|k| **k).count();
		if n == keep.len() {
			return;
		}
		self.timeless = (keep.len() - n) as f32 / keep.len() as f32;
		fn pick<T>(v: &mut Vec<T>, keep: &[bool]) {
			let mut i = 0;
			v.retain(|_| {
				i += 1;
				keep[i - 1]
			});
		}
		let mut next = 0;
		let new: Vec<u32> = keep.iter().map(|k| { next += *k as u32; next.saturating_sub(1) }).collect();
		self.st_trip.iter_mut().for_each(|t| *t = new[*t as usize]);
		pick(&mut self.trip_ids, &keep);
		pick(&mut self.trip_route, &keep);
		pick(&mut self.trip_service, &keep);
		pick(&mut self.trip_headsign, &keep);
		pick(&mut self.trip_short, &keep);
		pick(&mut self.trip_dir, &keep);
		pick(&mut self.trip_shape, &keep);
		pick(&mut self.trip_start, &keep);
		pick(&mut self.trip_end, &keep);
		pick(&mut self.trip_first, &keep);
		pick(&mut self.trip_last, &keep);
		self.trip_idx = self.trip_ids.iter().enumerate().map(|(i, s)| (s.clone(), i as u32)).collect();
	}

	fn parse_shapes(&mut self, b: &[u8], shape_ids: &HashMap<String, u32>) {
		let mut tmp: HashMap<u32, Vec<(i32, f32, f32)>> = HashMap::new();
		let mut cols: Option<[Option<usize>; 4]> = None;
		read_table(b, |c, r| {
			let k = *cols.get_or_insert_with(|| [c.col("shape_id"), c.col("shape_pt_lat"), c.col("shape_pt_lon"), c.col("shape_pt_sequence")]);
			let Some(&s) = shape_ids.get(r.get(k[0])) else { return };
			tmp.entry(s).or_default().push((r.get(k[3]).trim().parse().unwrap_or(0), r.get(k[1]).trim().parse().unwrap_or(0.0), r.get(k[2]).trim().parse().unwrap_or(0.0)));
		});
		for (k, mut pts) in tmp {
			pts.sort_by_key(|p| p.0);
			let mut out = Vec::with_capacity(pts.len() * 2);
			for (_, la, lo) in pts {
				out.push(la);
				out.push(lo);
			}
			self.shapes.insert(k, out);
		}
	}

	fn build_stop_index(&mut self) {
		let ns = self.stop_ids.len();
		let n = self.st_stop.len();
		let mut count = vec![0u32; ns + 1];
		for &s in &self.st_stop {
			count[s as usize + 1] += 1;
		}
		for i in 0..ns {
			count[i + 1] += count[i];
		}
		let mut idx = vec![0u32; n];
		let mut pos: Vec<u32> = count[..ns].to_vec();
		for (i, &s) in self.st_stop.iter().enumerate() {
			idx[pos[s as usize] as usize] = i as u32;
			pos[s as usize] += 1;
		}
		for s in 0..ns {
			let (a, b) = (count[s] as usize, count[s + 1] as usize);
			if b - a >= 2 {
				let dep = &self.st_dep;
				idx[a..b].sort_by_key(|&x| dep[x as usize]);
			}
		}
		self.stop_served = (0..ns).map(|s| count[s + 1] > count[s]).collect();
		self.stop_routes = (0..ns)
			.map(|s| {
				let mut v: Vec<u32> = (count[s]..count[s + 1]).map(|k| self.trip_route[self.st_trip[idx[k as usize] as usize] as usize]).collect();
				v.sort_unstable();
				v.dedup();
				v
			})
			.collect();
		for s in 0..ns {
			let p = self.stop_parent[s];
			if p >= 0 && self.stop_served[s] {
				self.stop_served[p as usize] = true;
			}
		}
		self.stop_dep_offsets = count;
		self.stop_dep_idx = idx;
	}

	pub fn active_for(&self, date: u32) -> Arc<Vec<bool>> {
		{
			let c = self.active_cache.lock().unwrap();
			if let Some((_, v)) = c.iter().find(|(d, _)| *d == date) {
				return v.clone();
			}
		}
		let bit = 1u8 << weekday(date);
		let mut out: Vec<bool> = (0..self.service_mask.len()).map(|i| self.service_mask[i] & bit != 0 && self.service_start[i] <= date && self.service_end[i] >= date).collect();
		if let Some(a) = self.added.get(&date) {
			for &i in a {
				out[i as usize] = true;
			}
		}
		if let Some(r) = self.removed.get(&date) {
			for &i in r {
				out[i as usize] = false;
			}
		}
		let v = Arc::new(out);
		let mut c = self.active_cache.lock().unwrap();
		if c.len() > 14 {
			c.remove(0);
		}
		c.push((date, v.clone()));
		v
	}

	pub fn has_service_on(&self, date: u32) -> bool {
		self.active_for(date).iter().any(|&x| x)
	}

	pub fn stop_family(&self, s: u32) -> Vec<u32> {
		let mut out = vec![s];
		if self.stop_type[s as usize] == 1 {
			if let Some(ch) = self.stop_children.get(&s) {
				out.extend_from_slice(ch);
			}
		}
		out
	}

	pub fn departures(&self, stops: &[u32], from_epoch: i64, window_sec: i64, limit: usize, lookback_sec: i64, arrivals: bool) -> Vec<Dep> {
		let mut out = Vec::new();
		let today = date_key(from_epoch, self.tz);
		for date in [add_days(today, -1), today, add_days(today, 1)] {
			let base = service_day_start(date, self.tz);
			let from = from_epoch - base - lookback_sec;
			let to = from_epoch - base + window_sec;
			if to < 0 || from > 48 * 3600 {
				continue;
			}
			let active = self.active_for(date);
			for &s in stops {
				let (a, b) = (self.stop_dep_offsets[s as usize] as usize, self.stop_dep_offsets[s as usize + 1] as usize);
				let slice = &self.stop_dep_idx[a..b];
				let lo = slice.partition_point(|&st| (self.st_dep[st as usize] as i64) < from);
				for &st in &slice[lo..] {
					let st_u = st as usize;
					let t = self.st_dep[st_u] as i64;
					if t > to {
						break;
					}
					let ti = self.st_trip[st_u] as usize;
					if !active[self.trip_service[ti] as usize] {
						continue;
					}
					let is_last = st + 1 == self.trip_end[ti];
					let is_first = st == self.trip_start[ti];
					let skip = if arrivals { is_first || self.st_flags[st_u] & 2 != 0 } else { is_last || self.st_flags[st_u] & 1 != 0 };
					if skip {
						continue;
					}
					out.push(Dep { trip: ti as u32, st, date, time: base + if arrivals { self.st_arr[st_u] as i64 } else { t } });
				}
			}
		}
		out.sort_by_key(|d| d.time);
		out.truncate(limit * 3);
		out
	}

	pub fn active_trips(&self, epoch: i64, skip: &dyn Fn(u32) -> bool) -> Vec<ActiveTrip> {
		let mut out = Vec::new();
		let today = date_key(epoch, self.tz);
		for date in [add_days(today, -1), today] {
			let base = service_day_start(date, self.tz);
			let t = epoch - base;
			let active = self.active_for(date);
			for ti in 0..self.trip_ids.len() {
				if (self.trip_first[ti] as i64) - 120 > t || (self.trip_last[ti] as i64) + 120 < t {
					continue;
				}
				if !active[self.trip_service[ti] as usize] || skip(ti as u32) {
					continue;
				}
				out.push(ActiveTrip { trip: ti as u32, date, base });
			}
		}
		out
	}
}
