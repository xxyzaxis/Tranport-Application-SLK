use std::sync::Arc;
use transit::api::{error_body, handle, parse_query};
use transit::core::registry::Registry;
use transit::gtfs::source::set_upstream;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Engine {
	registry: Arc<Registry>,
}

#[wasm_bindgen]
impl Engine {
	#[wasm_bindgen(constructor)]
	pub fn new(proxy: String, data: Vec<String>, fallback: Vec<String>) -> Engine {
		let proxy = proxy.trim_end_matches('/').to_string();
		set_upstream(vec![("https://jbb.ghsq.de/".into(), format!("{proxy}/jbb/")), ("https://www.mybus.dpmz.sk".into(), format!("{proxy}/mybus")), ("https://opendata.zilina.sk/".into(), format!("{proxy}/zilina/"))], data, fallback);
		Engine { registry: Arc::new(Registry::new()) }
	}

	pub fn get(&self, url: String) -> js_sys::Promise {
		let registry = self.registry.clone();
		wasm_bindgen_futures::future_to_promise(async move {
			let (path, qs) = url.split_once('?').unwrap_or((url.as_str(), ""));
			let (status, body, cache) = match handle(&registry, path, &parse_query(qs)).await {
				Ok(r) => (200u16, r.body, r.cache.unwrap_or("no-store")),
				Err(e) => (e.status, error_body(&e), "no-store"),
			};
			let out = js_sys::Array::new();
			out.push(&JsValue::from(status));
			out.push(&JsValue::from(String::from_utf8_lossy(&body).into_owned()));
			out.push(&JsValue::from(cache));
			Ok(out.into())
		})
	}

	pub fn set_clock(&self, offset_sec: f64) {
		transit::util::time::set_clock_offset(offset_sec.round() as i64);
	}

	pub fn push_vehicles(&self, xml: String, age: f64) -> bool {
		self.registry.providers.iter().filter(|p| p.push_vehicles(&xml, age.max(0.0) as u64)).count() > 0
	}

	/// Stops an administrator moved or renamed: [{"Stop":"dpmz:123","Lat":49.2,"Lon":18.7,"Name":"…"}].
	pub fn set_stop_fixes(&self, json: String) {
		let list: Vec<serde_json::Value> = serde_json::from_str(&json).unwrap_or_default();
		let fixes = list
			.iter()
			.filter_map(|v| {
				let (provider, stop) = v["Stop"].as_str()?.split_once(':')?;
				let ok = |x: Option<f64>, lo: f64, hi: f64| x.filter(|x| (lo..hi).contains(x));
				let (lat, lon) = (ok(v["Lat"].as_f64(), 40.0, 60.0), ok(v["Lon"].as_f64(), 5.0, 35.0));
				let fix = transit::gtfs::feed::StopFix { lat: lat.and(lon).and(lat), lon: lat.and(lon), name: v["Name"].as_str().map(|s| s.trim().chars().take(80).collect()).filter(|s: &String| !s.is_empty()) };
				(fix.lat.is_some() || fix.name.is_some()).then(|| (provider.to_string(), stop.to_string(), fix))
			})
			.collect();
		for id in transit::gtfs::feed::set_stop_fixes(fixes) {
			if let Some(p) = self.registry.get(&id) {
				p.refix();
			}
		}
	}

	/// Traffic events the app received, to mark trips that pass one: {"Events":[…]}.
	pub fn set_traffic(&self, json: String) {
		transit::core::hazards::set_hazards(&json);
	}

	pub fn sweep(&self) {
		self.registry.sweep();
	}
}
