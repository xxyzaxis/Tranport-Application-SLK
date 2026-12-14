use super::pb::Reader;
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Debug, Clone, Default)]
pub struct TripDesc {
	pub trip_id: Option<String>,
	pub start_time: Option<String>,
	pub start_date: Option<String>,
	pub relationship: Option<u64>,
	pub route_id: Option<String>,
	pub direction_id: Option<u64>,
}

#[derive(Debug, Clone, Default)]
pub struct VehicleDesc {
	pub id: Option<String>,
	pub label: Option<String>,
	pub plate: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct StopEvent {
	pub delay: Option<i64>,
	pub time: Option<i64>,
}

#[derive(Debug, Clone, Default)]
pub struct StopTimeUpdate {
	pub seq: Option<i64>,
	pub stop_id: Option<String>,
	pub arr: Option<StopEvent>,
	pub dep: Option<StopEvent>,
	pub relationship: Option<u64>,
}

#[derive(Debug, Clone, Default)]
pub struct TripUpdate {
	pub id: String,
	pub trip: TripDesc,
	pub vehicle: Option<VehicleDesc>,
	pub stops: Vec<StopTimeUpdate>,
	pub timestamp: Option<u64>,
	pub delay: Option<i64>,
}

#[derive(Debug, Clone, Default)]
pub struct VehiclePosition {
	pub id: String,
	pub trip: Option<TripDesc>,
	pub vehicle: Option<VehicleDesc>,
	pub lat: Option<f64>,
	pub lon: Option<f64>,
	pub bearing: Option<f64>,
	pub speed: Option<f64>,
	pub seq: Option<i64>,
	pub status: Option<u64>,
	pub timestamp: Option<u64>,
	pub stop_id: Option<String>,
	pub features: Vec<&'static str>,
	pub continues_as: Option<String>,
	pub moving: Option<bool>,
	pub progress: Option<[f64; 2]>,
}

#[derive(Debug, Clone, Default)]
pub struct Translated {
	pub text: String,
	pub lang: String,
}

#[derive(Debug, Clone, Default)]
pub struct Period {
	pub start: Option<u64>,
	pub end: Option<u64>,
}

#[derive(Debug, Clone, Default)]
pub struct Informed {
	pub agency_id: Option<String>,
	pub route_id: Option<String>,
	pub route_type: Option<u64>,
	pub trip: Option<TripDesc>,
	pub stop_id: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct Alert {
	pub id: String,
	pub periods: Vec<Period>,
	pub entities: Vec<Informed>,
	pub cause: Option<u64>,
	pub effect: Option<u64>,
	pub url: Vec<Translated>,
	pub header: Vec<Translated>,
	pub description: Vec<Translated>,
}

#[derive(Debug, Clone, Default)]
pub struct FeedMessage {
	pub timestamp: u64,
	pub trip_updates: Vec<TripUpdate>,
	pub vehicles: Vec<VehiclePosition>,
	pub alerts: Vec<Alert>,
}

fn translated(mut r: Reader) -> Vec<Translated> {
	let mut out = Vec::new();
	while let Some((f, w)) = r.next_field() {
		if f == 1 && w == 2 {
			let Some(mut s) = r.sub() else { break };
			let mut t = Translated::default();
			while let Some((g, x)) = s.next_field() {
				match (g, x) {
					(1, 2) => t.text = s.string().unwrap_or_default(),
					(2, 2) => t.lang = s.string().unwrap_or_default(),
					_ => {
						if s.skip(x).is_none() {
							break;
						}
					}
				}
			}
			out.push(t);
		} else if r.skip(w).is_none() {
			break;
		}
	}
	out
}

fn trip_desc(mut r: Reader) -> TripDesc {
	let mut t = TripDesc::default();
	while let Some((f, w)) = r.next_field() {
		match (f, w) {
			(1, 2) => t.trip_id = r.string(),
			(2, 2) => t.start_time = r.string(),
			(3, 2) => t.start_date = r.string(),
			(4, 0) => t.relationship = r.varint(),
			(5, 2) => t.route_id = r.string(),
			(6, 0) => t.direction_id = r.varint(),
			_ => {
				if r.skip(w).is_none() {
					break;
				}
			}
		}
	}
	t
}

fn vehicle_desc(mut r: Reader) -> VehicleDesc {
	let mut v = VehicleDesc::default();
	while let Some((f, w)) = r.next_field() {
		match (f, w) {
			(1, 2) => v.id = r.string(),
			(2, 2) => v.label = r.string(),
			(3, 2) => v.plate = r.string(),
			_ => {
				if r.skip(w).is_none() {
					break;
				}
			}
		}
	}
	v
}

fn stop_event(mut r: Reader) -> StopEvent {
	let mut e = StopEvent::default();
	while let Some((f, w)) = r.next_field() {
		match (f, w) {
			(1, 0) => e.delay = r.int32(),
			(2, 0) => e.time = r.int(),
			_ => {
				if r.skip(w).is_none() {
					break;
				}
			}
		}
	}
	e
}

fn trip_update(mut r: Reader, id: &str) -> TripUpdate {
	let mut tu = TripUpdate { id: id.to_string(), ..Default::default() };
	while let Some((f, w)) = r.next_field() {
		match (f, w) {
			(1, 2) => {
				if let Some(s) = r.sub() {
					tu.trip = trip_desc(s);
				}
			}
			(3, 2) => tu.vehicle = r.sub().map(vehicle_desc),
			(4, 0) => tu.timestamp = r.varint(),
			(5, 0) => tu.delay = r.int32(),
			(2, 2) => {
				let Some(mut s) = r.sub() else { break };
				let mut u = StopTimeUpdate::default();
				while let Some((g, x)) = s.next_field() {
					match (g, x) {
						(1, 0) => u.seq = s.varint().map(|v| v as i64),
						(2, 2) => u.arr = s.sub().map(stop_event),
						(3, 2) => u.dep = s.sub().map(stop_event),
						(4, 2) => u.stop_id = s.string(),
						(5, 0) => u.relationship = s.varint(),
						_ => {
							if s.skip(x).is_none() {
								break;
							}
						}
					}
				}
				tu.stops.push(u);
			}
			_ => {
				if r.skip(w).is_none() {
					break;
				}
			}
		}
	}
	tu
}

fn vehicle(mut r: Reader, id: &str) -> VehiclePosition {
	let mut v = VehiclePosition { id: id.to_string(), ..Default::default() };
	while let Some((f, w)) = r.next_field() {
		match (f, w) {
			(1, 2) => v.trip = r.sub().map(trip_desc),
			(8, 2) => v.vehicle = r.sub().map(vehicle_desc),
			(2, 2) => {
				let Some(mut p) = r.sub() else { break };
				while let Some((g, x)) = p.next_field() {
					match (g, x) {
						(1, 5) => v.lat = p.float().map(|x| x as f64),
						(2, 5) => v.lon = p.float().map(|x| x as f64),
						(3, 5) => v.bearing = p.float().map(|x| x as f64),
						(5, 5) => v.speed = p.float().map(|x| x as f64),
						_ => {
							if p.skip(x).is_none() {
								break;
							}
						}
					}
				}
			}
			(3, 0) => v.seq = r.varint().map(|x| x as i64),
			(4, 0) => v.status = r.varint(),
			(5, 0) => v.timestamp = r.varint(),
			(7, 2) => v.stop_id = r.string(),
			_ => {
				if r.skip(w).is_none() {
					break;
				}
			}
		}
	}
	v
}

fn alert(mut r: Reader, id: &str) -> Alert {
	let mut a = Alert { id: id.to_string(), ..Default::default() };
	while let Some((f, w)) = r.next_field() {
		match (f, w) {
			(1, 2) => {
				let Some(mut p) = r.sub() else { break };
				let mut per = Period::default();
				while let Some((g, x)) = p.next_field() {
					match (g, x) {
						(1, 0) => per.start = p.varint(),
						(2, 0) => per.end = p.varint(),
						_ => {
							if p.skip(x).is_none() {
								break;
							}
						}
					}
				}
				a.periods.push(per);
			}
			(5, 2) => {
				let Some(mut e) = r.sub() else { break };
				let mut ent = Informed::default();
				while let Some((g, x)) = e.next_field() {
					match (g, x) {
						(1, 2) => ent.agency_id = e.string(),
						(2, 2) => ent.route_id = e.string(),
						(3, 0) => ent.route_type = e.varint(),
						(4, 2) => ent.trip = e.sub().map(trip_desc),
						(5, 2) => ent.stop_id = e.string(),
						_ => {
							if e.skip(x).is_none() {
								break;
							}
						}
					}
				}
				a.entities.push(ent);
			}
			(6, 0) => a.cause = r.varint(),
			(7, 0) => a.effect = r.varint(),
			(8, 2) => a.url = r.sub().map(translated).unwrap_or_default(),
			(10, 2) => a.header = r.sub().map(translated).unwrap_or_default(),
			(11, 2) => a.description = r.sub().map(translated).unwrap_or_default(),
			_ => {
				if r.skip(w).is_none() {
					break;
				}
			}
		}
	}
	a
}

pub fn decode_feed(buf: &[u8]) -> FeedMessage {
	let mut feed = FeedMessage::default();
	let mut r = Reader::new(buf);
	while let Some((f, w)) = r.next_field() {
		if f == 1 && w == 2 {
			let Some(mut h) = r.sub() else { break };
			while let Some((g, x)) = h.next_field() {
				if g == 3 && x == 0 {
					feed.timestamp = h.varint().unwrap_or(0);
				} else if h.skip(x).is_none() {
					break;
				}
			}
		} else if f == 2 && w == 2 {
			let Some(mut e) = r.sub() else { break };
			let mut id = String::new();
			let mut deleted = false;
			let (mut tus, mut vps, mut als) = (vec![], vec![], vec![]);
			while let Some((g, x)) = e.next_field() {
				match (g, x) {
					(1, 2) => id = e.string().unwrap_or_default(),
					(2, 0) => deleted = e.varint() == Some(1),
					(3, 2) => {
						if let Some(s) = e.sub() {
							tus.push(s);
						}
					}
					(4, 2) => {
						if let Some(s) = e.sub() {
							vps.push(s);
						}
					}
					(5, 2) => {
						if let Some(s) = e.sub() {
							als.push(s);
						}
					}
					_ => {
						if e.skip(x).is_none() {
							break;
						}
					}
				}
			}
			if deleted {
				continue;
			}
			feed.trip_updates.extend(tus.into_iter().map(|s| trip_update(s, &id)));
			feed.vehicles.extend(vps.into_iter().map(|s| vehicle(s, &id)));
			feed.alerts.extend(als.into_iter().map(|s| alert(s, &id)));
		} else if r.skip(w).is_none() {
			break;
		}
	}
	feed
}

pub fn index_trip_updates(feed: &FeedMessage) -> HashMap<String, Arc<TripUpdate>> {
	let mut map = HashMap::new();
	for tu in &feed.trip_updates {
		let Some(tid) = &tu.trip.trip_id else { continue };
		let mut t = tu.clone();
		t.stops.sort_by_key(|s| s.seq.unwrap_or(0));
		let t = Arc::new(t);
		if let Some(d) = &tu.trip.start_date {
			map.insert(format!("{tid}@{d}"), t.clone());
		}
		map.entry(tid.clone()).or_insert(t);
	}
	map
}

pub fn index_vehicles(feed: &FeedMessage) -> HashMap<String, usize> {
	let mut map = HashMap::new();
	for (i, v) in feed.vehicles.iter().enumerate() {
		let Some(tid) = v.trip.as_ref().and_then(|t| t.trip_id.as_ref()) else { continue };
		if let Some(d) = v.trip.as_ref().and_then(|t| t.start_date.as_ref()) {
			map.insert(format!("{tid}@{d}"), i);
		}
		map.entry(tid.clone()).or_insert(i);
	}
	map
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::realtime::pb::Writer;

	#[test]
	fn skips_unknown_length_fields() {
		let header = Writer::new().str(1, "2.0").int(3, 1797000000);
		let buf = Writer::new().msg(1, header).finish();
		assert_eq!(decode_feed(&buf).timestamp, 1797000000);
	}

	#[test]
	fn decodes_vehicle() {
		let vp = Writer::new().msg(1, Writer::new().str(1, "T1")).msg(2, Writer::new().float(1, 49.25).float(2, 18.8).float(3, 90.0)).int(5, 1797000000).msg(8, Writer::new().str(1, "loco").str(2, "362"));
		let buf = Writer::new().msg(1, Writer::new().str(1, "2.0").int(3, 1)).msg(2, Writer::new().str(1, "v").msg(4, vp)).finish();
		let f = decode_feed(&buf);
		let v = &f.vehicles[0];
		assert_eq!(v.trip.as_ref().unwrap().trip_id.as_deref(), Some("T1"));
		assert!((v.lat.unwrap() - 49.25).abs() < 1e-4);
		assert_eq!(v.vehicle.as_ref().unwrap().label.as_deref(), Some("362"));
	}
}
