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
}

impl Default for PlanOptions {
	fn default() -> Self {
		PlanOptions { max_transfers: 4, max_walk: 1500.0, walk_factor: 1.0, min_transfer: 60, modes: vec![] }
	}
}

fn is_coord(spec: &str) -> Option<(f64, f64)> {
	let (a, b) = spec.split_once(',')?;
	Some((a.trim().parse().ok()?, b.trim().parse().ok()?))
}

fn parse_place(spec: &str, net: &Network, o: &PlanOptions) -> Option<Place> {
	let walk = |d: f64| (walk_sec(d) as f64 * o.walk_factor).round() as i32;
	if let Some((la, lo)) = is_coord(spec) {
		let near = net.near(la, lo, o.max_walk);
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
			pts.push(if d > 150.0 { (g, walk(d), d) } else { (g, 0, 0.0) });
		}
	}
	for (g, d) in net.near(la, lo, o.max_walk).into_iter().take(60) {
		if !pts.iter().any(|p| p.0 == g) {
			pts.push((g, walk(d) + 60, d));
		}
	}
	Some(Place { lat: la, lon: lo, name: Some(f.stop_names[r.si as usize].clone()), points: pts })
}

fn tighten(net: &Network, j: &mut Journey) {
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
				deadline = Some(p.trips[*trip].times[*from * 2 + 1] - if prev_is_ride { 60 } else { 0 });
			}
		}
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
	let (Some(a), Some(b)) = (parse_place(from, &net, o), parse_place(to, &net, o)) else { return json!({ "Journeys": [], "Error": "bad-place" }) };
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
	let ropt = Options { max_rounds: o.max_transfers.min(4) + 1, min_transfer: o.min_transfer.clamp(0, 900), walk_factor: o.walk_factor, max_walk_sec: walk_sec(o.max_walk), allowed };
	if a.points.is_empty() || b.points.is_empty() {
		return json!({ "Journeys": [], "Error": "no-stops-nearby" });
	}
	let direct = distance(a.lat, a.lon, b.lat, b.lon);
	let access: Vec<(u32, i32)> = a.points.iter().map(|p| (p.0, p.1)).collect();
	let egress: Vec<(u32, i32)> = b.points.iter().map(|p| (p.0, p.1)).collect();
	let found = {
		let net = net.clone();
		let depart0 = (t - net.t0) as i32;
		crate::rt::blocking(move || {
			let mut found: Vec<(String, Journey)> = vec![];
			let mut depart = depart0;
			for _ in 0..4 {
				if found.len() >= limit + 2 {
					break;
				}
				let js = raptor_with(&net, &access, &egress, depart, &ropt);
				if js.is_empty() {
					break;
				}
				let mut earliest = i32::MAX;
				for mut j in js {
					if j.legs.is_empty() {
						continue;
					}
					tighten(&net, &mut j);
					let Some(Leg::Ride { pattern, trip, from, .. }) = j.legs.iter().find(|l| matches!(l, Leg::Ride { .. })).cloned() else { continue };
					let dep = net.patterns[pattern].trips[trip].times[from * 2 + 1];
					earliest = earliest.min(dep - j.access.1);
					let key = j.legs.iter().filter_map(|l| if let Leg::Ride { pattern, trip, .. } = l { Some(format!("{pattern}.{trip}")) } else { None }).collect::<Vec<_>>().join("|");
					if !found.iter().any(|(k, _)| *k == key) {
						found.push((key, j));
					}
				}
				if earliest == i32::MAX {
					break;
				}
				depart = earliest + 60;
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
	let pareto: Vec<Value> = out
		.iter()
		.enumerate()
		.filter(|(i, j)| {
			!out.iter().enumerate().any(|(k, o)| {
				k != *i
					&& num(o, "Departure") >= num(j, "Departure")
					&& num(o, "Arrival") <= num(j, "Arrival")
					&& num(o, "Transfers") <= num(j, "Transfers")
					&& (num(o, "Departure") > num(j, "Departure") || num(o, "Arrival") < num(j, "Arrival") || num(o, "Transfers") < num(j, "Transfers"))
			})
		})
		.map(|(_, j)| j.clone())
		.take(limit)
		.collect();
	json!({
		"From": { "Name": a.name, "Lat": a.lat, "Lon": a.lon },
		"To": { "Name": b.name, "Lat": b.lat, "Lon": b.lon },
		"WalkOnly": if direct < o.max_walk.max(500.0) { json!({ "Distance": (direct * 1.3).round() as i64, "Duration": (walk_sec(direct * 1.3) as f64 * o.walk_factor).round() as i64 }) } else { Value::Null },
		"Journeys": pareto,
		"Providers": providers.iter().map(|p| p.id().to_string()).collect::<Vec<_>>(),
	})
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
					legs.push(json!({ "Kind": "walk", "Distance": (d * 1.3).round() as i64, "Duration": dur, "From": net.stop_name(from), "To": net.stop_name(to) }));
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
				let status = if pb.status == "cancelled" || pb.status == "skipped" {
					pb.status
				} else if pb.status == "live" || pa.status == "live" {
					"live"
				} else {
					"scheduled"
				};
				let line = prov.line_of(f, run.ti);
				let mode = line.mode;
				let stop = |st: usize| {
					let s = f.st_stop[st] as usize;
					json!({ "Id": format!("{}:{}", prov.id(), f.stop_ids[s]), "Name": f.stop_names[s], "Platform": non_empty(&f.stop_platform[s]), "Lat": f.stop_lat[s], "Lon": f.stop_lon[s] })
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
