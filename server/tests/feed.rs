mod common;

use common::*;
use transit::gtfs::feed::GtfsFeed;
use transit::realtime::gtfsrt::{decode_feed, index_trip_updates};
use transit::util::time::{date_key, parse_gtfs_time, service_day_start, DEFAULT_TZ};

#[test]
fn gtfs_time_and_service_day() {
	assert_eq!(parse_gtfs_time("25:10:30"), 25 * 3600 + 630);
	let s = service_day_start(DAY, DEFAULT_TZ);
	assert_eq!(date_key(s + 12 * 3600, DEFAULT_TZ), DAY);
	assert_eq!(chrono::DateTime::from_timestamp(s + 12 * 3600, 0).unwrap().to_rfc3339(), "2026-12-14T11:00:00+00:00");
	let dst = service_day_start(20260329, DEFAULT_TZ);
	assert_eq!(chrono::DateTime::from_timestamp(dst + 12 * 3600, 0).unwrap().to_rfc3339(), "2026-03-29T10:00:00+00:00");
}

#[test]
fn feed_parses_stops_calendar_departures() {
	let dir = temp_dir("feed");
	let (bytes, _) = build_feed(&dir);
	let f = GtfsFeed::parse(&bytes, "t").unwrap();
	assert_eq!(f.stop_names[f.stop_idx["C"] as usize], "Gamma, Station");
	assert!(f.has_service_on(DAY));
	assert!(!f.has_service_on(20261225));
	assert_eq!(f.route_type[f.route_idx["R1"] as usize], 3);
	let base = service_day_start(DAY, f.tz);
	let deps = f.departures(&[f.stop_idx["A"]], base + 7 * 3600, 3 * 3600, 10, 1800, false);
	let ids: Vec<&str> = deps.iter().map(|d| f.trip_ids[d.trip as usize].as_str()).collect();
	assert_eq!(ids, vec!["B1", "B2"]);
	let none = f.departures(&[f.stop_idx["A"]], service_day_start(20261225, f.tz) + 7 * 3600, 3 * 3600, 10, 1800, false);
	assert!(none.is_empty());
}

#[test]
fn gtfs_rt_decode_and_index() {
	let buf = trip_update_feed(1797000000, "B1", DAY, &[StopDelay { seq: 2, delay: -45 }], false, Some("bus-7"));
	let feed = decode_feed(&buf);
	assert_eq!(feed.timestamp, 1797000000);
	assert_eq!(feed.trip_updates.len(), 1);
	let tu = &feed.trip_updates[0];
	assert_eq!(tu.trip.trip_id.as_deref(), Some("B1"));
	assert_eq!(tu.stops[0].dep.as_ref().unwrap().delay, Some(-45));
	assert_eq!(tu.vehicle.as_ref().unwrap().id.as_deref(), Some("bus-7"));
	assert!(!index_trip_updates(&feed).is_empty());
}

fn zip_feed(stops: &str, stop_times: &str) -> Vec<u8> {
	use std::io::Write;
	let files = [
		("agency.txt", "agency_id,agency_name,agency_url,agency_timezone\na,Test,https://example.org,Europe/Bratislava\n".to_string()),
		("stops.txt", stops.to_string()),
		("routes.txt", "route_id,agency_id,route_short_name,route_long_name,route_type\nR,a,1,,3\n".to_string()),
		("calendar.txt", "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nS,1,1,1,1,1,1,1,20260101,20271231\n".to_string()),
		("trips.txt", "route_id,service_id,trip_id\nR,S,T1\nR,S,T2\n".to_string()),
		("stop_times.txt", stop_times.to_string()),
	];
	let mut buf = std::io::Cursor::new(Vec::new());
	{
		let mut z = zip::ZipWriter::new(&mut buf);
		let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default();
		for (name, body) in files {
			z.start_file(name, opts).unwrap();
			z.write_all(body.as_bytes()).unwrap();
		}
		z.finish().unwrap();
	}
	buf.into_inner()
}

#[test]
fn stops_without_a_position_are_placed() {
	// X has no position (-1,-1, off Africa) between two located stops; "Košice,,AS" has none and
	// only a town name; "Zvolen,,stred" is published 150 km away from its route.
	let stops = "stop_id,stop_name,stop_lat,stop_lon\nA,\"Zvolen,,AS\",48.5700,19.1300\nX,\"Zvolen,,most\",-1.0,-1.0\nB,\"Zvolen,,nemocnica\",48.5900,19.1500\nW,\"Zvolen,,stred\",48.1500,17.1100\nK,\"Košice,,AS\",-1.0,-1.0\n";
	let times = "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,A,1\nT1,08:05:00,08:05:00,X,2\nT1,08:10:00,08:10:00,B,3\nT1,08:12:00,08:12:00,W,4\nT2,09:00:00,09:00:00,K,1\nT2,09:02:00,09:02:00,K,2\n";
	let f = GtfsFeed::parse(&zip_feed(stops, times), "t").unwrap();
	let at = |id: &str| { let i = f.stop_idx[id] as usize; (f.stop_lat[i], f.stop_lon[i]) };
	let (la, lo) = at("X");
	assert!((la - 48.58).abs() < 0.002 && (lo - 19.14).abs() < 0.002, "between its neighbours: {la},{lo}");
	let (la, lo) = at("K");
	assert!((la - 48.72).abs() < 0.05 && (lo - 21.25).abs() < 0.05, "in Košice: {la},{lo}");
	let (la, lo) = at("W");
	assert!((la - 48.58).abs() < 0.1 && (lo - 19.13).abs() < 0.1, "moved back to Zvolen: {la},{lo}");
	assert!((0..f.stop_ids.len()).all(|i| f.located(i)));
}
