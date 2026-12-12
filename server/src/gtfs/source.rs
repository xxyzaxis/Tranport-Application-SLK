#[cfg(not(target_arch = "wasm32"))]
use crate::config::config;
use crate::util::time::now_ms;
use serde::{Deserialize, Serialize};
#[cfg(not(target_arch = "wasm32"))]
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "PascalCase")]
pub struct FeedMeta {
	pub url: String,
	#[serde(default)]
	pub etag: Option<String>,
	#[serde(default)]
	pub last_modified: Option<String>,
	pub checked_at: f64,
	pub fetched_at: f64,
	#[serde(default)]
	pub size: u64,
	#[serde(default, skip_serializing_if = "std::ops::Not::not")]
	pub stale: bool,
	#[serde(default, skip_serializing_if = "Vec::is_empty")]
	pub errors: Vec<String>,
}

pub struct Fetched {
	pub bytes: Vec<u8>,
	pub meta: FeedMeta,
	pub from_cache: bool,
}

fn now_s() -> f64 {
	now_ms() as f64 / 1000.0
}

#[cfg(not(target_arch = "wasm32"))]
pub fn http_client() -> &'static reqwest::Client {
	static C: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
	C.get_or_init(|| reqwest::Client::builder().user_agent(config().user_agent.clone()).connect_timeout(std::time::Duration::from_secs(15)).build().expect("http client"))
}

#[cfg(target_arch = "wasm32")]
pub fn http_client() -> &'static reqwest::Client {
	static C: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
	C.get_or_init(reqwest::Client::new)
}

static UPSTREAM: std::sync::OnceLock<Vec<(String, String)>> = std::sync::OnceLock::new();
static DATA: std::sync::OnceLock<(Vec<String>, Vec<String>)> = std::sync::OnceLock::new();

pub fn set_upstream(map: Vec<(String, String)>, data: Vec<String>, fallback: Vec<String>) {
	let _ = UPSTREAM.set(map);
	let _ = DATA.set((data, fallback));
}

pub fn upstream(url: &str) -> String {
	for (from, to) in UPSTREAM.get().map(|v| v.as_slice()).unwrap_or(&[]) {
		if let Some(rest) = url.strip_prefix(from.as_str()) {
			return format!("{to}{rest}");
		}
	}
	url.to_string()
}

#[cfg(target_arch = "wasm32")]
pub async fn fetch_feed(id: &str, urls: &[String], _max_age_sec: u64) -> Result<Fetched, String> {
	let mut errors = Vec::new();
	let file = format!("{id}.zip");
	let (data, fallback) = DATA.get().cloned().unwrap_or_default();
	let candidates: Vec<String> = data.iter().map(|t| t.replace("{file}", &file)).chain(urls.iter().filter(|u| u.starts_with("https://")).cloned()).chain(fallback.iter().map(|t| t.replace("{file}", &file))).collect();
	for url in candidates {
		match http_client().get(&url).send().await {
			Ok(res) if res.status().is_success() => match res.bytes().await {
				Ok(b) if b.len() > 4 && b[0] == 0x50 && b[1] == 0x4b => {
					let t = now_s();
					let m = FeedMeta { url: url.clone(), checked_at: t, fetched_at: t, size: b.len() as u64, ..Default::default() };
					return Ok(Fetched { bytes: b.to_vec(), meta: m, from_cache: false });
				}
				Ok(_) => errors.push(format!("{url}: not a zip")),
				Err(e) => errors.push(format!("{url}: {e}")),
			},
			Ok(res) => errors.push(format!("{url}: HTTP {}", res.status().as_u16())),
			Err(e) => errors.push(format!("{url}: {e}")),
		}
	}
	Err(format!("[source] {id} unavailable: {}", errors.join("; ")))
}

#[cfg(not(target_arch = "wasm32"))]
async fn resolve_nkod(dataset: &str) -> Result<String, String> {
	let body = serde_json::json!({ "language": "sk", "page": 1, "pageSize": 1, "filters": { "id": [dataset] }, "requiredFacets": [] });
	let res = http_client().post("https://data.slovensko.sk/datasets/search").header("content-type", "application/json").body(serde_json::to_vec(&body).map_err(|e| e.to_string())?).timeout(std::time::Duration::from_secs(30)).send().await.map_err(|e| e.to_string())?;
	if !res.status().is_success() {
		return Err(format!("catalog HTTP {}", res.status().as_u16()));
	}
	let v: serde_json::Value = serde_json::from_slice(&res.bytes().await.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
	v["items"][0]["distributions"].as_array().and_then(|d| d.iter().find_map(|x| x["downloadUrl"].as_str())).map(String::from).ok_or_else(|| "catalog has no download".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub async fn fetch_feed(id: &str, urls: &[String], max_age_sec: u64) -> Result<Fetched, String> {
	let dir = &config().data_dir;
	tokio::fs::create_dir_all(dir).await.map_err(|e| e.to_string())?;
	let file: PathBuf = dir.join(format!("{id}.zip"));
	let meta_file = dir.join(format!("{id}.json"));
	let meta: Option<FeedMeta> = tokio::fs::read(&meta_file).await.ok().and_then(|b| serde_json::from_slice(&b).ok());
	let cached = tokio::fs::metadata(&file).await.is_ok();
	if let Some(m) = &meta {
		if cached && now_s() - m.checked_at < max_age_sec as f64 {
			return Ok(Fetched { bytes: tokio::fs::read(&file).await.map_err(|e| e.to_string())?, meta: m.clone(), from_cache: true });
		}
	}
	let mut errors = Vec::new();
	for raw in urls {
		if let Some(base) = raw.strip_prefix(crate::mybus::PREFIX) {
			match crate::mybus::build_gtfs(base).await {
				Ok(bytes) => {
					let t = now_s();
					let m = FeedMeta { url: base.to_string(), checked_at: t, fetched_at: t, size: bytes.len() as u64, ..Default::default() };
					let tmp = dir.join(format!("{id}.zip.part"));
					if tokio::fs::write(&tmp, &bytes).await.is_ok() {
						let _ = tokio::fs::rename(&tmp, &file).await;
					}
					let _ = tokio::fs::write(&meta_file, serde_json::to_vec(&m).unwrap_or_default()).await;
					return Ok(Fetched { bytes, meta: m, from_cache: false });
				}
				Err(e) => {
					errors.push(format!("{base}: {e}"));
					continue;
				}
			}
		}
		let resolved;
		let url = if let Some(dataset) = raw.strip_prefix("nkod:") {
			match resolve_nkod(dataset).await {
				Ok(u) => {
					resolved = u;
					&resolved
				}
				Err(e) => {
					errors.push(format!("{raw}: {e}"));
					continue;
				}
			}
		} else {
			raw
		};
		if !url.starts_with("http://") && !url.starts_with("https://") {
			match tokio::fs::read(url).await {
				Ok(bytes) => {
					let t = now_s();
					let m = FeedMeta { url: url.clone(), checked_at: t, fetched_at: t, size: bytes.len() as u64, ..Default::default() };
					return Ok(Fetched { bytes, meta: m, from_cache: false });
				}
				Err(e) => {
					errors.push(format!("{url}: {e}"));
					continue;
				}
			}
		}
		let mut req = http_client().get(url).timeout(std::time::Duration::from_secs(120));
		if let (Some(m), true) = (&meta, cached) {
			if &m.url == url {
				if let Some(e) = &m.etag {
					req = req.header("if-none-match", e);
				}
				if let Some(l) = &m.last_modified {
					req = req.header("if-modified-since", l);
				}
			}
		}
		let started = now_ms();
		let res = match req.send().await {
			Ok(r) => r,
			Err(e) => {
				crate::rt::note(url, 0, started, Some(e.to_string()));
				errors.push(format!("{url}: {e}"));
				continue;
			}
		};
		crate::rt::note(url, res.status().as_u16(), started, None);
		if res.status().as_u16() == 304 {
			if let Some(mut m) = meta.clone() {
				m.checked_at = now_s();
				let _ = tokio::fs::write(&meta_file, serde_json::to_vec(&m).unwrap_or_default()).await;
				return Ok(Fetched { bytes: tokio::fs::read(&file).await.map_err(|e| e.to_string())?, meta: m, from_cache: true });
			}
		}
		if !res.status().is_success() {
			errors.push(format!("{url}: HTTP {}", res.status().as_u16()));
			continue;
		}
		let etag = res.headers().get("etag").and_then(|v| v.to_str().ok()).map(String::from);
		let lm = res.headers().get("last-modified").and_then(|v| v.to_str().ok()).map(String::from);
		let bytes = match res.bytes().await {
			Ok(b) => b.to_vec(),
			Err(e) => {
				errors.push(format!("{url}: {e}"));
				continue;
			}
		};
		if bytes.len() < 4 || bytes[0] != 0x50 || bytes[1] != 0x4b {
			errors.push(format!("{url}: not a zip"));
			continue;
		}
		let t = now_s();
		let m = FeedMeta { url: url.clone(), etag, last_modified: lm, checked_at: t, fetched_at: t, size: bytes.len() as u64, ..Default::default() };
		let tmp = dir.join(format!("{id}.zip.part"));
		if tokio::fs::write(&tmp, &bytes).await.is_ok() {
			let _ = tokio::fs::rename(&tmp, &file).await;
		}
		let _ = tokio::fs::write(&meta_file, serde_json::to_vec(&m).unwrap_or_default()).await;
		return Ok(Fetched { bytes, meta: m, from_cache: false });
	}
	if cached {
		let mut m = meta.unwrap_or_default();
		m.stale = true;
		m.errors = errors;
		return Ok(Fetched { bytes: tokio::fs::read(&file).await.map_err(|e| e.to_string())?, meta: m, from_cache: true });
	}
	Err(format!("[source] {id} unavailable: {}", errors.join("; ")))
}
