use super::server::{etag_of, send};
use crate::api::{error_body, fail, handle, reply, ApiError, Reply};
use crate::config::config;
use crate::core::registry::Registry;
use crate::push::PushService;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, Uri};
use axum::response::Response;
use axum::routing::{get, post};
use axum::Router;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Clone)]
pub struct AppState {
	pub registry: Arc<Registry>,
	pub push: Option<Arc<PushService>>,
}

fn finish(headers: &HeaderMap, r: Result<Reply, ApiError>) -> Response {
	match r {
		Ok(r) => {
			let cache = r.cache.unwrap_or("no-store");
			let etag = if cache.contains("max-age") { Some(etag_of(&r.body)) } else { None };
			send(headers, StatusCode::OK, r.body, "application/json; charset=utf-8", cache, etag, None, false)
		}
		Err(e) => {
			if e.status >= 500 {
				eprintln!("[server] {} {}", e.code, e.message);
			}
			let status = StatusCode::from_u16(e.status).unwrap_or(StatusCode::BAD_REQUEST);
			send(headers, status, error_body(&e), "application/json; charset=utf-8", "no-store", None, None, false)
		}
	}
}

async fn api(State(s): State<AppState>, uri: Uri, Query(q): Query<HashMap<String, String>>, h: HeaderMap) -> Response {
	finish(&h, handle(&s.registry, uri.path(), &q).await)
}

fn release_asset(name: &str) -> Option<&'static str> {
	if name == "Spoje-Setup.exe" || name == "Spoje-x64.exe" {
		return Some("application/vnd.microsoft.portable-executable");
	}
	let variant = name.strip_prefix("Spoje-android-")?.strip_suffix(".apk")?;
	["light", "dark", "blue", "indigo"].contains(&variant).then_some("application/vnd.android.package-archive")
}

fn plain(status: u16, msg: &str) -> Response {
	Response::builder().status(status).header("content-type", "text/plain; charset=utf-8").body(axum::body::Body::from(msg.to_string())).unwrap()
}

async fn download(Path(file): Path<String>) -> Response {
	static GATE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
	let Some(mime) = release_asset(&file) else { return plain(404, "unknown file") };
	let dir = config().data_dir.join("releases");
	let path = dir.join(&file);
	let fresh = |p: &std::path::Path| std::fs::metadata(p).ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).is_some_and(|age| age.as_secs() < 6 * 3600);
	if !fresh(&path) {
		let _g = GATE.lock().await;
		if !fresh(&path) {
			let repo = std::env::var("RELEASE_REPO").ok().filter(|v| !v.is_empty()).unwrap_or_else(|| "xxyzaxis/Tranport-Application-SLK".into());
			let url = format!("https://github.com/{repo}/releases/latest/download/{file}");
			match crate::gtfs::source::http_client().get(&url).timeout(std::time::Duration::from_secs(300)).send().await {
				Ok(res) if res.status().is_success() => {
					if let Ok(bytes) = res.bytes().await {
						let _ = tokio::fs::create_dir_all(&dir).await;
						let part = dir.join(format!("{file}.part"));
						if tokio::fs::write(&part, &bytes).await.is_ok() {
							let _ = tokio::fs::rename(&part, &path).await;
						}
					}
				}
				Ok(res) if res.status().as_u16() == 404 && !path.exists() => return plain(404, "not published"),
				_ => {}
			}
		}
	}
	match tokio::fs::read(&path).await {
		Ok(bytes) => Response::builder()
			.header("content-type", mime)
			.header("content-length", bytes.len())
			.header("content-disposition", format!("attachment; filename=\"{file}\""))
			.header("cache-control", "no-store")
			.body(axum::body::Body::from(bytes))
			.unwrap(),
		Err(_) => plain(502, "download unavailable"),
	}
}

async fn push_key(State(s): State<AppState>, h: HeaderMap) -> Response {
	finish(&h, reply(&json!({ "Key": s.push.as_ref().map(|p| p.public_key()) })))
}

async fn push_subscribe(State(s): State<AppState>, h: HeaderMap, body: axum::body::Bytes) -> Response {
	let r = async {
		let push = s.push.as_ref().ok_or_else(|| fail(503, "push-disabled"))?;
		let v: Value = serde_json::from_slice(&body).map_err(|_| fail(400, "bad-body"))?;
		let res = push.upsert(&v["Subscription"], &v["Watches"], v["Lang"].as_str()).await.map_err(|e| ApiError { status: 400, code: "bad-subscription".into(), message: e })?;
		reply(&res)
	}
	.await;
	finish(&h, r)
}

async fn push_unsubscribe(State(s): State<AppState>, h: HeaderMap, body: axum::body::Bytes) -> Response {
	let r = async {
		let push = s.push.as_ref().ok_or_else(|| fail(503, "push-disabled"))?;
		let v: Value = serde_json::from_slice(&body).map_err(|_| fail(400, "bad-body"))?;
		push.remove(v["Endpoint"].as_str().unwrap_or("")).await;
		reply(&json!({ "Ok": true }))
	}
	.await;
	finish(&h, r)
}

pub fn api_router(state: AppState) -> Router {
	Router::new()
		.route("/download/:file", get(download))
		.route("/api/push/key", get(push_key))
		.route("/api/push/subscribe", post(push_subscribe))
		.route("/api/push/unsubscribe", post(push_unsubscribe))
		.route("/api/*rest", get(api))
		.with_state(state)
}
