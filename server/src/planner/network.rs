use crate::core::provider::Provider;
use crate::gtfs::feed::GtfsFeed;
use crate::util::geo::distance;
use crate::util::time::{add_days, date_key, service_day_start, DEFAULT_TZ};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

pub struct TripRun {
	pub feed: usize,
	pub ti: u32,
	pub date: u32,
	pub times: Vec<i32>,
}

pub struct Pattern {
	pub stops: Vec<u32>,
	pub flags: Vec<u8>,
	pub trips: Vec<TripRun>,
}

pub struct Network {
	pub providers: Vec<Arc<Provider>>,
	pub feeds: Vec<Arc<GtfsFeed>>,
	pub offsets: Vec<u32>,
	pub n: usize,
	pub lat: Vec<f64>,
	pub lon: Vec<f64>,
	pub feed_of: Vec<u16>,
	pub t0: i64,
	pub patterns: Vec<Pattern>,
	pub sp_offsets: Vec<u32>,
	pub sp_pattern: Vec<u32>,
	pub sp_pos: Vec<u32>,
	pub served: Vec<bool>,
	pub foot_offsets: Vec<u32>,
	pub foot_to: Vec<u32>,
	pub foot_dur: Vec<i32>,
}

impl Network {
	pub fn near(&self, la: f64, lo: f64, r: f64) -> Vec<(u32, f64)> {
		let mut out = vec![];
		for (fi, f) in self.feeds.iter().enumerate() {
			for (o, d) in f.grid.within(&f.stop_lat, &f.stop_lon, la, lo, r, usize::MAX) {
				let g = self.offsets[fi] + o;
				if self.served[g as usize] && !f.guessed(o as usize) {
					out.push((g, d));
				}
			}
		}
		out.sort_by(|a, b| a.1.total_cmp(&b.1));
		out
	}

	pub fn stop_name(&self, g: u32) -> &str {
		let fi = self.feed_of[g as usize] as usize;
		&self.feeds[fi].stop_names[(g - self.offsets[fi]) as usize]
	}

	pub fn stop_distance(&self, a: u32, b: u32) -> f64 {
		distance(self.lat[a as usize], self.lon[a as usize], self.lat[b as usize], self.lon[b as usize])
	}
}

fn cache() -> &'static Mutex<Vec<(String, Arc<Network>)>> {
	static C: OnceLock<Mutex<Vec<(String, Arc<Network>)>>> = OnceLock::new();
	C.get_or_init(|| Mutex::new(Vec::new()))
}

pub fn get_network(providers: Vec<Arc<Provider>>, feeds: Vec<Arc<GtfsFeed>>, epoch: i64) -> Arc<Network> {
	let day = date_key(epoch, DEFAULT_TZ);
	let mut parts: Vec<String> = providers.iter().zip(&feeds).map(|(p, f)| format!("{}:{:p}", p.id(), Arc::as_ptr(f))).collect();
	parts.sort();
	let key = format!("{}#{day}", parts.join("|"));
	if let Some((_, n)) = cache().lock().unwrap().iter().find(|(k, _)| *k == key) {
		return n.clone();
	}
	let net = Arc::new(build(providers, feeds, day));
	let mut c = cache().lock().unwrap();
	c.push((key, net.clone()));
	if c.len() > 3 {
		c.remove(0);
	}
	net
}

fn build(providers: Vec<Arc<Provider>>, feeds: Vec<Arc<GtfsFeed>>, day: u32) -> Network {
	let tz = DEFAULT_TZ;
	let mut offsets = vec![];
	let mut n = 0u32;
	for f in &feeds {
		offsets.push(n);
		n += f.stop_ids.len() as u32;
	}
	let n = n as usize;
	let mut lat = Vec::with_capacity(n);
	let mut lon = Vec::with_capacity(n);
	let mut feed_of = Vec::with_capacity(n);
	for (fi, f) in feeds.iter().enumerate() {
		lat.extend_from_slice(&f.stop_lat);
		lon.extend_from_slice(&f.stop_lon);
		feed_of.extend(std::iter::repeat(fi as u16).take(f.stop_ids.len()));
	}
	let yesterday = add_days(day, -1);
	let t0 = service_day_start(yesterday, tz);
	let mut index: HashMap<Vec<u32>, usize> = HashMap::new();
	let mut patterns: Vec<Pattern> = vec![];
	for (fi, f) in feeds.iter().enumerate() {
		for date in [yesterday, day, add_days(day, 1)] {
			let base = (service_day_start(date, tz) - t0) as i32;
			let active = f.active_for(date);
			for ti in 0..f.trip_ids.len() {
				if !active[f.trip_service[ti] as usize] {
					continue;
				}
				let (a, b) = (f.trip_start[ti] as usize, f.trip_end[ti] as usize);
				if b - a < 2 {
					continue;
				}
				if date == yesterday && f.trip_last[ti] < 86400 - 3600 {
					continue;
				}
				let mut key = Vec::with_capacity(b - a + 1);
				key.push(fi as u32);
				for k in a..b {
					key.push((offsets[fi] + f.st_stop[k]) << 2 | f.st_flags[k] as u32 & 3);
				}
				let pi = *index.entry(key).or_insert_with(|| {
					patterns.push(Pattern { stops: (a..b).map(|k| offsets[fi] + f.st_stop[k]).collect(), flags: f.st_flags[a..b].to_vec(), trips: vec![] });
					patterns.len() - 1
				});
				let mut times = Vec::with_capacity((b - a) * 2);
				for k in a..b {
					times.push(base + f.st_arr[k]);
					times.push(base + f.st_dep[k]);
				}
				// A mistake in the operator's data: nobody arrives before they left.
				if times.windows(2).any(|w| w[1] < w[0]) {
					continue;
				}
				patterns[pi].trips.push(TripRun { feed: fi, ti: ti as u32, date, times });
			}
		}
	}
	for p in &mut patterns {
		p.trips.sort_by_key(|t| t.times[1]);
	}
	let mut count = vec![0u32; n + 1];
	for p in &patterns {
		for &s in &p.stops {
			count[s as usize + 1] += 1;
		}
	}
	for i in 0..n {
		count[i + 1] += count[i];
	}
	let total = count[n] as usize;
	let mut sp_pattern = vec![0u32; total];
	let mut sp_pos = vec![0u32; total];
	let mut fill: Vec<u32> = count[..n].to_vec();
	for (pi, p) in patterns.iter().enumerate() {
		for (pos, &s) in p.stops.iter().enumerate() {
			let at = fill[s as usize] as usize;
			sp_pattern[at] = pi as u32;
			sp_pos[at] = pos as u32;
			fill[s as usize] += 1;
		}
	}
	let served: Vec<bool> = (0..n).map(|s| count[s + 1] > count[s]).collect();
	let mut foot: Vec<(u32, u32, i32)> = vec![];
	for s in 0..n {
		if !served[s] {
			continue;
		}
		let fs = feed_of[s] as usize;
		if feeds[fs].guessed(s - offsets[fs] as usize) {
			continue;
		}
		for (fi, f) in feeds.iter().enumerate() {
			for (o, d) in f.grid.within(&f.stop_lat, &f.stop_lon, lat[s], lon[s], 650.0, usize::MAX) {
				let g = offsets[fi] + o;
				// Bus and railway stations are often some streets apart, and everybody walks between them.
				if d > 350.0 && (providers[fi].def.category == "rail") == (providers[fs].def.category == "rail") {
					continue;
				}
				if g as usize == s || !served[g as usize] || f.guessed(o as usize) {
					continue;
				}
				foot.push((s as u32, g, (d * 1.25 / 1.3).round() as i32 + if fi != fs { 120 } else { 60 }));
			}
		}
	}
	let mut foot_offsets = vec![0u32; n + 1];
	for &(s, _, _) in &foot {
		foot_offsets[s as usize + 1] += 1;
	}
	for i in 0..n {
		foot_offsets[i + 1] += foot_offsets[i];
	}
	let foot_to = foot.iter().map(|x| x.1).collect();
	let foot_dur = foot.iter().map(|x| x.2).collect();
	Network { providers, feeds, offsets, n, lat, lon, feed_of, t0, patterns, sp_offsets: count, sp_pattern, sp_pos, served, foot_offsets, foot_to, foot_dur }
}
