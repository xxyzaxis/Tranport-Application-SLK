use super::network::{get_network, Network};
use super::raptor::{raptor_with, Journey, Leg, Options};
use crate::core::provider::{non_empty, Provider};
use crate::core::registry::Registry;
use crate::util::geo::distance;
use crate::util::time::now;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;

struct Place {
	lat: f64,
	lon: f64,
	name: Option<String>,
	points: Vec<(u32, i32, f64)>,
}

fn walk_sec(m: f64) -> i32 {
	(m * 1.25 / 1.3).round() as i32
}

#[derive(Clone, Debug)]
pub struct PlanOptions {
	pub max_transfers: usize,
	pub max_walk: f64,
	pub walk_factor: f64,
	pub min_transfer: i32,
	pub modes: Vec<String>,
	// Real ways on foot from the start and to the destination: stop id and meters. Worked out by the
	// client along the streets; without them the straight distance is used.
	pub from_walk: Vec<(String, f64)>,
	pub to_walk: Vec<(String, f64)>,
	// The same between two stops, for changes: both ids and meters, negative when there is no way.
	pub change_walk: Vec<(String, String, f64)>,
}

impl Default for PlanOptions {
	fn default() -> Self {
		PlanOptions { max_transfers: 4, max_walk: 1500.0, walk_factor: 1.0, min_transfer: 60, modes: vec![], from_walk: vec![], to_walk: vec![], change_walk: vec![] }
	}
}

fn is_coord(spec: &str) -> Option<(f64, f64)> {
	let (a, b) = spec.split_once(',')?;
	Some((a.trim().parse().ok()?, b.trim().parse().ok()?))
}

fn changes_on_foot(net: &Network, o: &PlanOptions) -> HashMap<(u32, u32), i32> {
	let find = |id: &str| -> Option<u32> {
		let (pid, stop) = id.split_once(':')?;
		let fi = net.providers.iter().position(|p| p.id() == pid)?;
		Some(net.offsets[fi] + *net.feeds[fi].stop_idx.get(stop)?)
	};
	let mut out = HashMap::new();
	for (a, b, meters) in &o.change_walk {
		let (Some(a), Some(b)) = (find(a), find(b)) else { continue };
		// A minute more than the walk itself, to find the other stop.
		let sec = if *meters < 0.0 { super::raptor::INF } else { (meters / 1.3 * o.walk_factor).round() as i32 + 60 };
		out.insert((a, b), sec);
		out.insert((b, a), sec);
	}
	out
}

// Puts the known ways on foot in place of the guessed ones. Stops without one cannot be reached.
fn on_foot(place: Option<Place>, ways: &[(String, f64)], net: &Network, o: &PlanOptions) -> Option<Place> {
	let mut place = place?;
	if ways.is_empty() {
		return Some(place);
	}
	place.points.retain(|p| p.1 == 0);
	for (id, meters) in ways {
		let Some((pid, stop)) = id.split_once(':') else { continue };
		let Some(fi) = net.providers.iter().position(|p| p.id() == pid) else { continue };
		let Some(&si) = net.feeds[fi].stop_idx.get(stop).filter(|&&s| !net.feeds[fi].guessed(s as usize)) else { continue };
		let g = net.offsets[fi] + si;
		if !place.points.iter().any(|p| p.0 == g) {
			place.points.push((g, (meters / 1.3 * o.walk_factor).round() as i32, meters / 1.3));
		}
	}
	Some(place)
}

fn parse_place(spec: &str, net: &Network, o: &PlanOptions) -> Option<Place> {
	let walk = |d: f64| (walk_sec(d) as f64 * o.walk_factor).round() as i32;
	if let Some((la, lo)) = is_coord(spec) {
		let near = net.near(la, lo, o.max_walk / 1.2);
		let points = near.into_iter().take(80).map(|(g, d)| (g, walk(d), d)).collect();
		return Some(Place { lat: la, lon: lo, name: None, points });
	}
	let (pid, stop_id) = spec.split_once(':')?;
	let fi = net.providers.iter().position(|p| p.id() == pid)?;
	let prov = &net.providers[fi];
	let f = &net.feeds[fi];
	let r = prov.resolve_stop(f, stop_id)?;
	let (la, lo) = (f.stop_lat[r.si as usize], f.stop_lon[r.si as usize]);
	let mut pts: Vec<(u32, i32, f64)> = vec![];
	for s in r.family {
		let g = net.offsets[fi] + s;
		if !pts.iter().any(|p| p.0 == g) {
			let d = crate::util::geo::distance(la, lo, f.stop_lat[s as usize], f.stop_lon[s as usize]);
			pts.push(if d > 60.0 { (g, walk(d), d) } else { (g, 0, 0.0) });
		}
	}
	for (g, d) in net.near(la, lo, o.max_walk / 1.2).into_iter().take(60) {
		if !pts.iter().any(|p| p.0 == g) {
			pts.push((g, walk(d) + 60, d));
		}
	}
	Some(Place { lat: la, lon: lo, name: Some(f.stop_names[r.si as usize].clone()), points: pts })
}

fn tighten(net: &Network, j: &mut Journey, min_transfer: i32) {
	let mut deadline: Option<i32> = None;
	let n = j.legs.len();
	for i in (0..n).rev() {
		let prev_is_ride = i > 0 && matches!(j.legs[i - 1], Leg::Ride { .. });
		match &mut j.legs[i] {
			Leg::Transfer { dur, .. } => {
				if let Some(d) = deadline.as_mut() {
					*d -= *dur;
				}
			}
			Leg::Ride { pattern, trip, from, to } => {
				let p = &net.patterns[*pattern];
				if let Some(d) = deadline {
					for t in (*trip + 1..p.trips.len()).rev() {
						if p.trips[t].times[*to * 2] <= d {
							*trip = t;
							break;
						}
					}
				}
				deadline = Some(p.trips[*trip].times[*from * 2 + 1] - if prev_is_ride { min_transfer.max(60) } else { (min_transfer - 60).max(0) });
			}
		}
	}
}

// The search looks only for the earliest arrival, so it gets on where it can first catch a trip, even
// when the same trip passes a closer stop later. Here every ride keeps its trip, and the stops where
// people get on, change and get off are chosen again: a second of walking counts as two of waiting.
fn refine(net: &Network, j: &mut Journey, access: &[(u32, i32)], egress: &[(u32, i32)], depart: i32, o: &Options) {
	let rides: Vec<usize> = j.legs.iter().enumerate().filter(|(_, l)| matches!(l, Leg::Ride { .. })).map(|(i, _)| i).collect();
	let ride = |j: &Journey, i: usize| match j.legs[i] {
		Leg::Ride { pattern, trip, from, to } => (pattern, trip, from, to),
		_ => unreachable!(),
	};
	let (Some(&first), Some(&last)) = (rides.first(), rides.last()) else { return };
	if first == 0 {
		let (p, t, from, to) = ride(j, first);
		let pat = &net.patterns[p];
		let times = &pat.trips[t].times;
		let mut best = (times[from * 2 + 1] - 2 * j.access.1, from, j.access);
		for i in 0..to {
			if pat.flags[i] & 1 != 0 {
				continue;
			}
			for &(s, w) in access.iter().filter(|a| a.0 == pat.stops[i]) {
				let (dep, score) = (times[i * 2 + 1], times[i * 2 + 1] - 2 * w);
				if dep - w >= depart && score > best.0 {
					best = (score, i, (s, w));
				}
			}
		}
		j.access = best.2;
		j.legs[first] = Leg::Ride { pattern: p, trip: t, from: best.1, to };
	}
	if last + 1 == j.legs.len() {
		let (p, t, from, to) = ride(j, last);
		let pat = &net.patterns[p];
		let times = &pat.trips[t].times;
		let mut best = (times[to * 2] + 2 * j.egress.1, to, j.egress);
		for i in from + 1..pat.stops.len() {
			if pat.flags[i] & 2 != 0 {
				continue;
			}
			for &(s, w) in egress.iter().filter(|e| e.0 == pat.stops[i]) {
				let score = times[i * 2] + 2 * w;
				if score < best.0 {
					best = (score, i, (s, w));
				}
			}
		}
		j.egress = best.2;
		j.arrival = times[best.1 * 2] + j.egress.1;
		j.legs[last] = Leg::Ride { pattern: p, trip: t, from, to: best.1 };
	}
	let mut legs: Vec<Leg> = vec![j.legs[first].clone()];
	for w in rides.windows(2) {
		let Some(Leg::Ride { pattern: p0, trip: t0, from: f0, to: e0 }) = legs.last().cloned() else { return };
		let (p1, t1, b1, to1) = ride(j, w[1]);
		let between = if w[1] == w[0] + 2 { if let Leg::Transfer { dur, .. } = j.legs[w[0] + 1] { dur } else { 0 } } else { 0 };
		let (a, b) = (&net.patterns[p0], &net.patterns[p1]);
		let (ta, tb) = (&a.trips[t0].times, &b.trips[t1].times);
		let mut best = (between, e0, b1);
		for i in f0 + 1..a.stops.len() {
			if best.0 == 0 {
				break;
			}
			if a.flags[i] & 2 != 0 {
				continue;
			}
			let s = a.stops[i];
			for k in 0..to1 {
				if b.flags[k] & 1 != 0 {
					continue;
				}
				let dur = if b.stops[k] == s {
					0
				} else {
					let (x, y) = (net.foot_offsets[s as usize] as usize, net.foot_offsets[s as usize + 1] as usize);
					match (x..y).find(|&e| net.foot_to[e] == b.stops[k]) {
						Some(e) => o.walk(net, s, e),
						None => continue,
					}
				};
				if dur < best.0 && dur < i32::MAX / 4 && ta[i * 2] + dur + o.min_transfer.max(60) <= tb[k * 2 + 1] {
					best = (dur, i, k);
				}
			}
		}
		let n = legs.len();
		legs[n - 1] = Leg::Ride { pattern: p0, trip: t0, from: f0, to: best.1 };
		let (s, e) = (a.stops[best.1], b.stops[best.2]);
		if s != e {
			legs.push(Leg::Transfer { from: s, to: e, dur: best.0 });
		}
		legs.push(Leg::Ride { pattern: p1, trip: t1, from: best.2, to: to1 });
	}
	if first == 0 && last + 1 == j.legs.len() {
		j.legs = legs;
	}
}

pub async fn plan(registry: &Registry, from: &str, to: &str, time: Option<i64>, provider_ids: &[String], limit: usize) -> Value {
	plan_with(registry, from, to, time, provider_ids, limit, &PlanOptions::default()).await
}

pub async fn plan_with(registry: &Registry, from: &str, to: &str, time: Option<i64>, provider_ids: &[String], limit: usize, o: &PlanOptions) -> Value {
	let mut providers: Vec<Arc<Provider>> = vec![];
	let mut feeds = vec![];
	for p in registry.select(provider_ids, None) {
		if let Ok(f) = p.ensure().await {
			providers.push(p);
			feeds.push(f);
		}
	}
	if providers.is_empty() {
		return json!({ "Journeys": [], "Error": "no-providers" });
	}
	let t = time.unwrap_or_else(now);
	let net = {
		let (p, f) = (providers.clone(), feeds.clone());
		crate::rt::blocking(move || get_network(p, f, t)).await.unwrap()
	};
	let (Some(a), Some(b)) = (on_foot(parse_place(from, &net, o), &o.from_walk, &net, o), on_foot(parse_place(to, &net, o), &o.to_walk, &net, o)) else { return json!({ "Journeys": [], "Error": "bad-place" }) };
	let allowed = (!o.modes.is_empty()).then(|| {
		net.patterns
			.iter()
			.map(|p| {
				p.trips.first().is_none_or(|run| {
					let mode = net.providers[run.feed].line_of(&net.feeds[run.feed], run.ti).mode;
					o.modes.iter().any(|m| m == mode)
				})
			})
			.collect::<Vec<bool>>()
	});
	let ropt = Options { max_rounds: o.max_transfers.min(4) + 1, min_transfer: o.min_transfer.clamp(0, 900), walk_factor: o.walk_factor, max_walk_sec: walk_sec(o.max_walk), allowed, foot: changes_on_foot(&net, o) };
	if a.points.is_empty() || b.points.is_empty() {
		return json!({ "Journeys": [], "Error": "no-stops-nearby" });
	}
	let direct = distance(a.lat, a.lon, b.lat, b.lon);
	if direct < 300.0 {
		return json!({ "Journeys": [], "Near": true, "Providers": providers.iter().map(|p| p.id().to_string()).collect::<Vec<_>>(), "WalkOnly": { "Distance": (direct * 1.3).round() as i64, "Duration": (walk_sec(direct * 1.3) as f64 * o.walk_factor).round() as i64 } });
	}
	let access: Vec<(u32, i32)> = a.points.iter().map(|p| (p.0, p.1)).collect();
	let egress: Vec<(u32, i32)> = b.points.iter().map(|p| (p.0, p.1)).collect();
	let found = {
		let net = net.clone();
		let depart0 = (t - net.t0) as i32;
		crate::rt::blocking(move || {
			let mut found: Vec<(String, Journey)> = vec![];
			// Later searches start and end only at stops close by: a slightly later arrival is often worth it
			// when it saves a long walk, and the first search would never show it.
			let close = |list: &[(u32, i32)], meters: f64| -> Vec<(u32, i32)> {
				let near: Vec<(u32, i32)> = list.iter().copied().filter(|x| x.1 <= (walk_sec(meters) as f64 * ropt.walk_factor) as i32).collect();
				if near.is_empty() { list.to_vec() } else { near }
			};
			let wide = (close(&access, 700.0), close(&egress, 700.0));
			let near = (close(&access, 450.0), close(&egress, 450.0));
			let door = (close(&access, 200.0), close(&egress, 200.0));
			let explore = |found: &mut Vec<(String, Journey)>, (access, egress): (&[(u32, i32)], &[(u32, i32)]), o: &Options, passes: usize| {
				let before = found.len();
				let mut depart = depart0;
				for _ in 0..passes {
					if found.len() >= before + limit + 2 {
						break;
					}
					let mut earliest = i32::MAX;
					for mut j in raptor_with(&net, access, egress, depart, o) {
						if j.legs.is_empty() {
							continue;
						}
						tighten(&net, &mut j, o.min_transfer);
						refine(&net, &mut j, access, egress, depart, o);
						let Some(Leg::Ride { pattern, trip, from, .. }) = j.legs.iter().find(|l| matches!(l, Leg::Ride { .. })).cloned() else { continue };
						let dep = net.patterns[pattern].trips[trip].times[from * 2 + 1];
						earliest = earliest.min(dep - j.access.1);
						let key = j.legs.iter().filter_map(|l| if let Leg::Ride { pattern, trip, from, to } = l { Some(format!("{pattern}.{trip}.{from}.{to}")) } else { None }).collect::<Vec<_>>().join("|");
						if !found.iter().any(|(k, _)| *k == key) {
							found.push((key, j));
						}
					}
					if earliest == i32::MAX {
						break;
					}
					depart = earliest + 60;
				}
			};
			explore(&mut found, (&access, &egress), &ropt, 6);
			if wide.0.len() < access.len() || wide.1.len() < egress.len() {
				explore(&mut found, (&wide.0, &wide.1), &ropt, 6);
			}
			if near.0.len() < wide.0.len() || near.1.len() < wide.1.len() {
				explore(&mut found, (&near.0, &near.1), &ropt, 6);
			}
			if door.0.len() < near.0.len() || door.1.len() < near.1.len() {
				explore(&mut found, (&door.0, &door.1), &ropt, 6);
			}
			// Other ways to go: the search again without each line of the soonest trips in turn. Without this,
			// only the quickest combination of lines would ever be offered.
			let route = |pattern: usize| net.patterns[pattern].trips.first().map(|r| (r.feed, net.feeds[r.feed].trip_route[r.ti as usize]));
			let mut soonest: Vec<&Journey> = found.iter().map(|(_, j)| j).collect();
			soonest.sort_by_key(|j| j.arrival);
			let mut lines = vec![];
			for j in soonest {
				for l in &j.legs {
					if let Leg::Ride { pattern, .. } = l {
						let r = route(*pattern);
						if !lines.contains(&r) {
							lines.push(r);
						}
					}
				}
			}
			for line in lines.into_iter().take(5) {
				let allowed = (0..net.patterns.len()).map(|p| route(p) != line && ropt.allowed.as_ref().is_none_or(|a| a[p])).collect();
				explore(&mut found, (&wide.0, &wide.1), &Options { allowed: Some(allowed), ..ropt.clone() }, 3);
			}
			found
		})
		.await
		.unwrap()
	};
	let mut rt_cache: HashMap<String, Option<Arc<crate::core::provider::TuIndex>>> = HashMap::new();
	let mut out: Vec<Value> = vec![];
	for (_, j) in &found {
		if let Some(v) = describe(&net, j, &a, &b, &mut rt_cache).await {
			out.push(v);
		}
	}
	let num = |v: &Value, k: &str| v[k].as_i64().unwrap_or(0);
	out.sort_by(|x, y| num(x, "Departure").cmp(&num(y, "Departure")).then(num(x, "Arrival").cmp(&num(y, "Arrival"))));
	// Somebody who walks most of the way anyway does not need a bus for the rest.
	let some: Vec<Value> = out.iter().filter(|j| num(j, "Walk") <= 600 || (num(j, "Walk") as f64) < direct * 1.3 * 0.7).cloned().collect();
	if !some.is_empty() {
		out = some;
	}
	let ways: Vec<String> = out.iter().map(line_key).collect();
	let trips: Vec<String> = out.iter().map(|j| j["Legs"].as_array().into_iter().flatten().filter_map(|l| l["Trip"].as_str()).collect::<Vec<_>>().join(" ")).collect();
	let worse = |x: usize, y: usize| {
		let (j, o) = (&out[x], &out[y]);
		// The same rides with other stops to get on or change: the one with the least effort stays.
		if trips[x] == trips[y] {
			let effort = |v: &Value| num(v, "Duration") + 2 * num(v, "Walk");
			return (effort(j), x) > (effort(o), y);
		}
		let (dep, arr) = (num(o, "Departure") - num(j, "Departure"), num(j, "Arrival") - num(o, "Arrival"));
		let (walk, changes) = (num(j, "Walk") - num(o, "Walk"), num(j, "Transfers") - num(o, "Transfers"));
		let safe = o["TransferAtRisk"] != true && o["Cancelled"] != true;
		// Much less on foot for little more time. Other lines or fewer changes are worth a short walk.
		if safe && walk >= 300 && arr >= -1200 && dep >= -1200 && !((changes < 0 || ways[x] != ways[y]) && num(j, "Walk") <= 600) {
			return true;
		}
		// Hours of detours or a night at a strange station are no choice when a normal trip is near.
		if safe && arr >= -3600 && num(j, "Duration") > 5400 && num(j, "Duration") > 3 * num(o, "Duration") {
			return true;
		}
		if dep < 0 || arr < 0 || changes < 0 || walk < -100 || !(safe || j["TransferAtRisk"] == true) {
			return false;
		}
		// Other lines are another choice, worth showing even when they take a little longer.
		if ways[x] != ways[y] {
			return dep + arr > 900 || (dep + arr > 480 && changes > 0);
		}
		dep > 0 || arr > 0 || changes > 0 || walk > 0 || x > y
	};
	// The best ones first: a trip is left out only for one that stays.
	let mut order: Vec<usize> = (0..out.len()).collect();
	order.sort_by_key(|&x| (num(&out[x], "Arrival") * 2 - num(&out[x], "Departure") + num(&out[x], "Walk") * 2 + num(&out[x], "Transfers") * 300, x));
	let mut good: Vec<usize> = vec![];
	for x in order {
		if !good.iter().any(|&y| worse(x, y)) {
			good.push(x);
		}
	}
	good.sort_unstable();
	let soonest = good.iter().map(|&x| num(&out[x], "Arrival")).min().unwrap_or(0);
	// A night line hours after the others would hide everything that goes in between.
	if let Some(cut) = (5..good.len()).find(|&i| num(&out[good[i]], "Departure") > num(&out[good[i - 1]], "Departure") + 14400 && num(&out[good[i]], "Arrival") > soonest + 3600) {
		good.truncate(cut);
	}
	// Every way to go gets its place before later departures of the same lines do.
	let mut rank: Vec<(usize, usize)> = good.iter().enumerate().map(|(i, &x)| (good[..i].iter().filter(|&&y| ways[y] == ways[x]).count(), x)).collect();
	rank.sort_by_key(|&(nth, x)| (nth.saturating_sub(1), x));
	rank.truncate(limit);
	rank.sort_by_key(|r| r.1);
	let pareto: Vec<Value> = rank.into_iter().map(|(_, x)| out[x].clone()).collect();
	json!({
		"From": { "Name": a.name, "Lat": a.lat, "Lon": a.lon },
		"To": { "Name": b.name, "Lat": b.lat, "Lon": b.lon },
		"WalkOnly": if direct < o.max_walk.max(4000.0) { json!({ "Distance": (direct * 1.3).round() as i64, "Duration": (walk_sec(direct * 1.3) as f64 * o.walk_factor).round() as i64 }) } else { Value::Null },
		"Journeys": pareto,
		"NotYet": providers.iter().filter_map(|p| p.starts().map(|d| json!({ "Id": p.id(), "From": d }))).collect::<Vec<_>>(),
		"Incomplete": providers.iter().filter(|p| p.incomplete()).map(|p| p.id()).collect::<Vec<_>>(),
		"Providers": providers.iter().map(|p| p.id().to_string()).collect::<Vec<_>>(),
	})
}

fn line_key(j: &Value) -> String {
	j["Legs"].as_array().into_iter().flatten().filter(|l| l["Kind"] == "ride").map(|l| format!("{}|{}", l["Provider"].as_str().unwrap_or(""), l["Line"]["Name"].as_str().unwrap_or(""))).collect::<Vec<_>>().join(" ")
}

async fn describe(net: &Network, j: &Journey, a: &Place, b: &Place, rt_cache: &mut HashMap<String, Option<Arc<crate::core::provider::TuIndex>>>) -> Option<Value> {
	let abs = |rel: i32| rel as i64 + net.t0;
	let mut legs: Vec<Value> = vec![];
	let mut walk = 0.0;
	let first_ride = j.legs.iter().find_map(|l| if let Leg::Ride { pattern, trip, from, .. } = l { Some((*pattern, *trip, *from)) } else { None })?;
	let a_dist = a.points.iter().find(|p| p.0 == j.access.0).map(|p| p.2).unwrap_or(0.0);
	if a_dist > 30.0 {
		let dep = net.patterns[first_ride.0].trips[first_ride.1].times[first_ride.2 * 2 + 1];
		legs.push(json!({ "Kind": "walk", "Distance": (a_dist * 1.3).round() as i64, "Duration": j.access.1, "Start": abs(dep - j.access.1), "End": abs(dep), "From": a.name, "To": net.stop_name(j.access.0) }));
		walk += a_dist * 1.3;
	}
	let mut rides: Vec<(i64, i64, Option<i64>, Option<i64>, &'static str, &'static str)> = vec![];
	for l in &j.legs {
		match *l {
			Leg::Transfer { from, to, dur } => {
				let d = net.stop_distance(from, to);
				if d > 30.0 {
					legs.push(json!({ "Kind": "walk", "Distance": (d * 1.3).round() as i64, "Duration": dur, "Start": rides.last().map(|r| r.1), "End": rides.last().map(|r| r.1 + dur as i64), "From": net.stop_name(from), "To": net.stop_name(to) }));
					walk += d * 1.3;
				}
			}
			Leg::Ride { pattern, trip, from, to } => {
				let run = &net.patterns[pattern].trips[trip];
				let prov = &net.providers[run.feed];
				let f = &net.feeds[run.feed];
				let ts = f.trip_start[run.ti as usize] as usize;
				let (st0, st1) = (ts + from, ts + to);
				let rt = match rt_cache.get(prov.id()) {
					Some(r) => r.clone(),
					None => {
						let r = prov.trip_updates().await;
						rt_cache.insert(prov.id().to_string(), r.clone());
						r
					}
				};
				if (abs(run.times[from * 2 + 1]) - now()).abs() < 7200 {
					prov.refresh_stop_predictions(f, &[f.st_stop[st0]]).await;
				}
				let pb = prov.predict(f, rt.as_deref(), run.ti, run.date, st0, false);
				let pa = prov.predict(f, rt.as_deref(), run.ti, run.date, st1, true);
				// A stop left out at either end is as good as a canceled ride.
				let status = if [pb.status, pa.status].iter().any(|s| *s == "cancelled" || *s == "skipped") {
					"cancelled"
				} else if pb.status == "live" || pa.status == "live" {
					"live"
				} else {
					"scheduled"
				};
				let line = prov.line_of(f, run.ti);
				let mode = line.mode;
				let stop = |st: usize| {
					let s = f.st_stop[st] as usize;
					json!({ "Id": format!("{}:{}", prov.id(), f.stop_ids[s]), "Name": f.stop_names[s], "Platform": non_empty(&f.stop_platform[s]), "Approx": f.guessed(s), "Lat": f.stop_lat[s], "Lon": f.stop_lon[s] })
				};
				let (start, end) = (abs(run.times[from * 2 + 1]), abs(run.times[to * 2]));
				rides.push((start, end, pb.predicted, pa.predicted, status, mode));
				legs.push(json!({
					"Kind": "ride",
					"Provider": prov.id(),
					"Category": prov.def.category,
					"Trip": prov.trip_ref(f, run.ti, run.date),
					"Line": line,
					"Number": non_empty(&f.trip_short[run.ti as usize]),
					"Headsign": prov.headsign(f, run.ti),
					"From": stop(st0),
					"To": stop(st1),
					"Start": start,
					"End": end,
					"Stops": to - from,
					"FromSeq": f.st_seq[st0],
					"ToSeq": f.st_seq[st1],
					"Realtime": { "Departure": pb.predicted, "Arrival": pa.predicted, "Delay": pb.delay.or(pa.delay), "Status": status, "LiveAt": pb.at.or(pa.at).filter(|_| status == "live") },
				}));
			}
		}
	}
	let last_end = rides.last()?.1;
	let e_dist = b.points.iter().find(|p| p.0 == j.egress.0).map(|p| p.2).unwrap_or(0.0);
	if e_dist > 30.0 {
		legs.push(json!({ "Kind": "walk", "Distance": (e_dist * 1.3).round() as i64, "Duration": j.egress.1, "Start": last_end, "End": last_end + j.egress.1 as i64, "From": net.stop_name(j.egress.0), "To": b.name }));
		walk += e_dist * 1.3;
	}
	let mut risk = false;
	for i in 1..rides.len() {
		let arr = rides[i - 1].3.unwrap_or(rides[i - 1].1);
		let dep = rides[i].2.unwrap_or(rides[i].0);
		if dep - arr < 60 {
			risk = true;
		}
	}
	let departure = legs.first().and_then(|l| l["Start"].as_i64()).unwrap_or(rides[0].0);
	let arrival = legs.last().and_then(|l| l["End"].as_i64()).unwrap_or(last_end);
	let mut modes: Vec<&str> = vec![];
	for r in &rides {
		if !modes.contains(&r.5) {
			modes.push(r.5);
		}
	}
	Some(json!({
		"Departure": departure,
		"Arrival": arrival,
		"Duration": arrival - departure,
		"Transfers": rides.len().saturating_sub(1),
		"Walk": walk.round() as i64,
		"Modes": modes,
		"Live": rides.iter().any(|r| r.4 == "live"),
		"Cancelled": rides.iter().any(|r| r.4 == "cancelled"),
		"TransferAtRisk": risk,
		"Legs": legs,
	}))
}
