mod common;

use common::*;
use serde_json::Value;
use std::sync::Arc;
use transit::core::registry::Registry;
use transit::http::routes::AppState;
use transit::http::server::app;
use transit::util::time::{service_day_start, set_clock_offset, DEFAULT_TZ};

async fn get(root: &str, path: &str) -> (u16, Value) {
	let r = reqwest::get(format!("{root}{path}")).await.unwrap();
	let status = r.status().as_u16();
	let bytes = r.bytes().await.unwrap_or_default();
	(status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[tokio::test]
async fn api_end_to_end() {
	let dir = init_config("api");
	let (_, path) = build_feed(&dir);
	std::env::set_var("DPMZ_GTFS_URL", path.to_string_lossy().to_string());
	for k in ["DPMZ_RT_TRIP_UPDATES", "DPMZ_RT_VEHICLE_POSITIONS", "DPMZ_RT_ALERTS"] {
		std::env::set_var(k, "off");
	}
	let base = service_day_start(DAY, DEFAULT_TZ);
	set_clock_offset(base + 7 * 3600 + 55 * 60 - (transit::util::time::now_ms() / 1000) as i64);
	let registry = Arc::new(Registry::new());
	let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
	let root = format!("http://{}", listener.local_addr().unwrap());
	let router = app(AppState { registry: registry.clone(), push: None });
	tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });

	let (status, body) = get(&root, "/api/catalog").await;
	assert_eq!(status, 200);
	assert!(body["Cities"].as_array().unwrap().iter().any(|c| c["Id"] == "zilina"));
	let providers = body["Providers"].as_array().unwrap();
	let dpmz = providers.iter().find(|p| p["Id"] == "dpmz").unwrap();
	assert_eq!(dpmz["Capabilities"]["Schedule"], true);
	assert_eq!(dpmz["Capabilities"]["VehiclePositions"], false);
	let dpmk = providers.iter().find(|p| p["Id"] == "dpmk").unwrap();
	assert_eq!(dpmk["Capabilities"]["Schedule"], false);
	let city = |id: &str| -> Vec<String> {
		let mut v: Vec<String> = body["Cities"].as_array().unwrap().iter().find(|c| c["Id"] == id).unwrap()["Suggested"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
		v.sort();
		v
	};
	assert_eq!(city("zilina"), vec!["dpmz", "sad-zilina-as", "zssk"]);
	let ke = city("kosice");
	assert!(!ke.contains(&"slovak-lines-express-as".to_string()) && ke.contains(&"eurobus-as".to_string()));

	let (status, body) = get(&root, "/api/stops/search?q=Alpha").await;
	assert_eq!(status, 200);
	assert_eq!(body["Places"].as_array().map(|a| a.len()).unwrap_or(0), 0);
	let loaded: Vec<&str> = registry.providers.iter().filter(|p| p.feed().is_some() || p.is_loading()).map(|p| p.id()).collect();
	assert!(loaded.iter().all(|id| *id == "dpmz"), "{loaded:?}");

	let (status, body) = get(&root, "/api/departures?stops=dpmz:A").await;
	assert_eq!(status, 200);
	let items = body["Items"].as_array().unwrap();
	assert_eq!(items.len(), 2);
	assert!(items.iter().all(|d| d["Status"] == "scheduled"));

	let (_, body) = get(&root, "/api/plan?from=dpmz:A&to=dpmz:D&providers=dpmz").await;
	assert!(!body["Journeys"].as_array().unwrap().is_empty(), "{body}");
	assert_eq!(body["Journeys"][0]["Transfers"], 1);

	let (_, body) = get(&root, "/api/vehicles?providers=dpmz&bbox=49.2,18.7,49.31,18.95&estimated=1").await;
	assert!(body["Vehicles"].as_array().unwrap().iter().all(|v| v["Kind"] != "live"));

	let (_, body) = get(&root, "/api/stops/search?q=gamma&providers=dpmz").await;
	assert_eq!(body["Places"][0]["Name"], "Gamma, Station");

	let (status, _) = get(&root, "/api/trips/dpmz/B1%40".to_string().as_str()).await;
	assert_eq!(status, 404);
	let (status, body) = get(&root, &format!("/api/trips/dpmz/B1%40{DAY}")).await;
	assert_eq!(status, 200);
	assert_eq!(body["Stops"].as_array().unwrap().len(), 3);

	assert_eq!(get(&root, "/api/departures").await.0, 400);
	assert_eq!(get(&root, "/api/nope").await.0, 404);
}
