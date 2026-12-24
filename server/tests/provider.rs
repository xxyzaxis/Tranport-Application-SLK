mod common;

use common::*;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use transit::core::provider::{Provider, ProviderDef, RtUrls};
use transit::core::registry::Registry;
use transit::planner::plan::plan;
use transit::util::time::{service_day_start, set_clock_offset, DEFAULT_TZ};

async fn rt_server(body: Arc<Mutex<Option<Vec<u8>>>>) -> String {
	let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
	let port = l.local_addr().unwrap().port();
	tokio::spawn(async move {
		loop {
			let Ok((mut s, _)) = l.accept().await else { break };
			let body = body.clone();
			tokio::spawn(async move {
				let mut buf = [0u8; 4096];
				let _ = s.read(&mut buf).await;
				let b = body.lock().unwrap().clone();
				let resp = match b {
					Some(b) => {
						let mut r = format!("HTTP/1.1 200 OK\r\ncontent-type: application/x-protobuf\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", b.len()).into_bytes();
						r.extend(b);
						r
					}
					None => b"HTTP/1.1 503 Service Unavailable\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_vec(),
				};
				let _ = s.write_all(&resp).await;
				let _ = s.shutdown().await;
			});
		}
	});
	format!("http://127.0.0.1:{port}/tu")
}

fn make(id: &str, path: &std::path::Path, rt: Option<&str>) -> Arc<Provider> {
	Provider::new(ProviderDef {
		id: id.into(),
		name: "Test".into(),
		short: "Test".into(),
		category: "city",
		color: "#123456".into(),
		static_urls: vec![path.to_string_lossy().into_owned()],
		rt: RtUrls { trip_updates: rt.map(String::from), ..Default::default() },
		..Default::default()
	})
}

#[tokio::test]
async fn provider_realtime_and_planner() {
	let dir = init_config("provider");
	let (_, path) = build_feed(&dir);
	let base = service_day_start(DAY, DEFAULT_TZ);
	let from = base + 7 * 3600 + 55 * 60;
	set_clock_offset(from - (transit::util::time::now_ms() / 1000) as i64);
	let body = Arc::new(Mutex::new(None));
	let url = rt_server(body.clone()).await;

	let plain = make("plain", &path, None);
	let r = plain.departures("A", from, 30, 3 * 3600, false).await.unwrap();
	assert_eq!(r.items.len(), 2);
	assert!(r.items.iter().all(|d| d.status == "scheduled" && d.predicted.is_none() && d.delay.is_none()));
	assert!(r.realtime.is_none());
	assert!(!plain.capabilities().realtime_departures);

	*body.lock().unwrap() = Some(entities(&[trip_update_feed(base + 28000, "B1", DAY, &[StopDelay { seq: 1, delay: 120 }], false, None), trip_update_feed(base + 28000, "B2", DAY, &[], true, None)]));
	let p = make("rt1", &path, Some(&url));
	let a = p.departures("A", from, 30, 3 * 3600, false).await.unwrap();
	let b1 = a.items.iter().find(|d| d.trip == format!("B1@{DAY}")).unwrap();
	assert_eq!(b1.status, "live");
	assert_eq!(b1.delay, Some(120));
	assert_eq!(b1.predicted, Some(base + 8 * 3600 + 120));
	let b2 = a.items.iter().find(|d| d.trip == format!("B2@{DAY}")).unwrap();
	assert_eq!(b2.status, "cancelled");
	let c = p.departures("B", from, 30, 3 * 3600, true).await.unwrap();
	assert_eq!(c.items.iter().find(|d| d.trip == format!("B1@{DAY}")).unwrap().delay, Some(120));

	*body.lock().unwrap() = Some(trip_update_feed(base, "B1", DAY + 1, &[StopDelay { seq: 1, delay: 300 }], false, None));
	let p = make("rt2", &path, Some(&url));
	let a = p.departures("A", from, 30, 3 * 3600, false).await.unwrap();
	assert_eq!(a.items.iter().find(|d| d.trip == format!("B1@{DAY}")).unwrap().status, "scheduled");

	*body.lock().unwrap() = None;
	let p = make("rt3", &path, Some(&url));
	let a = p.departures("A", from, 30, 3 * 3600, false).await.unwrap();
	assert!(a.items.iter().all(|d| d.status == "scheduled" && d.predicted.is_none()));
	assert!(p.status().realtime["TripUpdates"].error.is_some());

	let registry = Registry::with(vec![plain.clone()]);
	let r = plan(&registry, "plain:A", "plain:D", Some(base + 7 * 3600 + 50 * 60), &["plain".to_string()], 5).await;
	let journeys = r["Journeys"].as_array().unwrap();
	assert!(!journeys.is_empty(), "{r}");
	let j = &journeys[0];
	let rides: Vec<&str> = j["Legs"].as_array().unwrap().iter().filter(|l| l["Kind"] == "ride").map(|l| l["Line"]["Name"].as_str().unwrap()).collect();
	assert_eq!(rides, vec!["1", "Os 100"]);
	assert_eq!(j["Transfers"], 1);
	assert_eq!(j["Arrival"].as_i64().unwrap(), base + 8 * 3600 + 50 * 60);

	for j in journeys {
		let legs = j["Legs"].as_array().unwrap();
		assert_eq!(j["Arrival"], legs.last().unwrap()["End"], "the last walk counts: {j}");
		let walked: i64 = legs.iter().filter(|l| l["Kind"] == "walk").map(|l| l["Distance"].as_i64().unwrap()).sum();
		assert_eq!(j["Walk"].as_i64().unwrap(), walked);
	}

	use transit::planner::plan::{plan_with, PlanOptions};
	let at = Some(base + 7 * 3600 + 50 * 60);
	let ids = ["plain".to_string()];
	let direct_only = plan_with(&registry, "plain:A", "plain:D", at, &ids, 5, &PlanOptions { max_transfers: 0, ..Default::default() }).await;
	assert!(direct_only["Journeys"].as_array().unwrap().is_empty(), "no transfers allowed: {direct_only}");
	let buses_only = plan_with(&registry, "plain:A", "plain:D", at, &ids, 5, &PlanOptions { modes: vec!["bus".into()], ..Default::default() }).await;
	assert!(buses_only["Journeys"].as_array().unwrap().is_empty(), "trains excluded: {buses_only}");
	let slow = plan_with(&registry, "plain:A", "plain:C", at, &ids, 5, &PlanOptions { walk_factor: 1.5, ..Default::default() }).await;
	assert!(!slow["Journeys"].as_array().unwrap().is_empty());
}
