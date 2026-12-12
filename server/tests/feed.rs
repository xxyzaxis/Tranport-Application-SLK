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
