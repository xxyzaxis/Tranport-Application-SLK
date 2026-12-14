mod common;

use common::*;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use transit::core::provider::{Provider, ProviderDef, RtUrls};
use transit::util::time::{now, service_day_start, set_clock_offset, DEFAULT_TZ};

#[derive(Clone, Default)]
struct Upstream {
	next: Option<String>,
	age: u32,
	hits: u32,
}

async fn mybus_server(state: Arc<Mutex<Upstream>>) -> String {
	let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
	let port = l.local_addr().unwrap().port();
	tokio::spawn(async move {
		loop {
			let Ok((mut s, _)) = l.accept().await else { break };
			let state = state.clone();
			tokio::spawn(async move {
				let mut buf = [0u8; 4096];
				let n = s.read(&mut buf).await.unwrap_or(0);
				let req = String::from_utf8_lossy(&buf[..n]).to_string();
				let path = req.split_whitespace().nth(1).unwrap_or("").to_string();
				let (status, body, age) = {
					let mut st = state.lock().unwrap();
					if path.starts_with("/Home/GetNextDepartues") {
						st.hits += 1;
						match &st.next {
							Some(x) => (200, x.clone(), st.age),
							None => (503, String::new(), 0),
						}
					} else if path.starts_with("/Home/GetRouteList") {
						(200, "[]".to_string(), 0)
					} else {
						(404, String::new(), 0)
					}
				};
				let resp = format!("HTTP/1.1 {status} X\r\ncontent-type: text/xml\r\nage: {age}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
				let _ = s.write_all(resp.as_bytes()).await;
				let _ = s.shutdown().await;
			});
		}
	});
	format!("mybus:http://127.0.0.1:{port}")
}

fn make(id: &str, path: &std::path::Path, rt: &str) -> Arc<Provider> {
	Provider::new(ProviderDef {
		id: id.into(),
		name: "Test".into(),
		short: "Test".into(),
		category: "city",
		color: "#123456".into(),
		static_urls: vec![path.to_string_lossy().into_owned()],
		rt: RtUrls { trip_updates: Some(rt.into()), trip_updates_refresh: Some(10), ..Default::default() },
		rt_by_start: true,
		..Default::default()
	})
}

fn next_xml(trip: &str, vehicle: &str, secs: i64) -> String {
	format!(r#"<Departures time="07:55" i="A" xmlns=""><N /><D i="1" di="2" n="{vehicle}" t="28800" r="1" d="G A M M A" dd="T" p="R" kn="" vr="{secs}" m="2" v="" vn="" iks="{trip}" ip="A" /></Departures>"#)
}

#[tokio::test]
async fn stop_predictions_drive_every_departure() {
	let dir = init_config("mybus");
	let (_, path) = build_feed(&dir);
	let base = service_day_start(DAY, DEFAULT_TZ);
	let from = base + 7 * 3600 + 55 * 60;
	set_clock_offset(from - (transit::util::time::now_ms() / 1000) as i64);
	let state = Arc::new(Mutex::new(Upstream::default()));
	let url = mybus_server(state.clone()).await;

	state.lock().unwrap().next = Some(next_xml("B1", "265", 7 * 60 + 13));
	let p = make("mb1", &path, &url);
	let a = p.departures("A", now(), 30, 3 * 3600, false).await.unwrap();
	let b1 = a.items.iter().find(|d| d.trip == format!("B1@{DAY}")).unwrap();
	assert_eq!(b1.status, "live");
	let predicted = b1.predicted.unwrap();
	assert!((predicted - (now() + 433)).abs() <= 2, "predicted {predicted}, now {}", now());
	assert_eq!(b1.delay, Some(predicted - (base + 8 * 3600)));
	assert!(b1.live_at.is_some());
	let b2 = a.items.iter().find(|d| d.trip == format!("B2@{DAY}")).unwrap();
	assert_eq!(b2.status, "scheduled");

	let again = p.departures("A", now(), 30, 3 * 3600, false).await.unwrap();
	assert_eq!(state.lock().unwrap().hits, 1, "a second request within 10 s reuses the prediction");
	assert_eq!(again.items.iter().find(|d| d.trip == format!("B1@{DAY}")).unwrap().predicted, Some(predicted));

	let trip = p.trip(&format!("B1@{DAY}")).await.unwrap().unwrap();
	let at_a = trip.stops.iter().find(|s| s.stop.id.ends_with(":A")).unwrap();
	assert_eq!(at_a.pred_dep, Some(predicted), "trip details use the same prediction");

	*state.lock().unwrap() = Upstream { next: Some(next_xml("B1", "0", 300)), ..Default::default() };
	let p = make("mb2", &path, &url);
	let a = p.departures("A", now(), 30, 3 * 3600, false).await.unwrap();
	assert_eq!(a.items.iter().find(|d| d.trip == format!("B1@{DAY}")).unwrap().status, "scheduled", "no vehicle means no live prediction");

	*state.lock().unwrap() = Upstream { next: Some(next_xml("B1", "265", 400)), age: 20, ..Default::default() };
	let p = make("mb3", &path, &url);
	let a = p.departures("A", now(), 30, 3 * 3600, false).await.unwrap();
	let got = a.items.iter().find(|d| d.trip == format!("B1@{DAY}")).unwrap().predicted.unwrap();
	assert!((got - (now() + 380)).abs() <= 2, "a cached answer is corrected by its age");

	state.lock().unwrap().next = None;
	set_clock_offset(from + 100 - (transit::util::time::now_ms() / 1000) as i64);
	let a = p.departures("A", now(), 30, 3 * 3600, false).await.unwrap();
	let b1 = a.items.iter().find(|d| d.trip == format!("B1@{DAY}")).unwrap();
	assert_eq!(b1.status, "scheduled", "an expired prediction is not shown as live");
	assert_eq!(b1.predicted, None);
	assert!(b1.live_at.is_none());
}
