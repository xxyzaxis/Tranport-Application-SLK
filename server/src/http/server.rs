use super::routes::{api_router, AppState};
use crate::config::config;
use axum::body::Body;
use axum::extract::Request;
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;
use flate2::write::GzEncoder;
use flate2::Compression;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::SystemTime;

pub fn gzip(buf: &[u8], level: u32) -> Vec<u8> {
	let mut e = GzEncoder::new(Vec::with_capacity(buf.len() / 3), Compression::new(level));
	let _ = e.write_all(buf);
	e.finish().unwrap_or_default()
}

pub fn etag_of(buf: &[u8]) -> String {
	let h = Sha256::digest(buf);
	let mut s = String::with_capacity(24);
	s.push('"');
	for b in &h[..10] {
		s.push_str(&format!("{b:02x}"));
	}
	s.push('"');
	s
}

pub fn send(headers: &HeaderMap, status: StatusCode, body: Vec<u8>, content_type: &str, cache: &str, etag: Option<String>, pre_gz: Option<Arc<Vec<u8>>>, head: bool) -> Response {
	if let Some(e) = &etag {
		if headers.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) == Some(e.as_str()) {
			let mut r = StatusCode::NOT_MODIFIED.into_response();
			r.headers_mut().insert(header::ETAG, HeaderValue::from_str(e).unwrap());
			r.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_str(cache).unwrap_or(HeaderValue::from_static("no-cache")));
			return r;
		}
	}
	let accepts_gzip = headers.get(header::ACCEPT_ENCODING).and_then(|v| v.to_str().ok()).map(|v| v.contains("gzip")).unwrap_or(false);
	let compressible = !content_type.starts_with("image/png") && !content_type.starts_with("font/") && !content_type.starts_with("image/x-icon");
	let (bytes, gz) = if body.len() > 1024 && accepts_gzip && compressible {
		(pre_gz.map(|g| g.as_ref().clone()).unwrap_or_else(|| gzip(&body, 5)), true)
	} else {
		(body, false)
	};
	let len = bytes.len();
	let mut r = Response::new(if head { Body::empty() } else { Body::from(bytes) });
	*r.status_mut() = status;
	let h = r.headers_mut();
	h.insert(header::CONTENT_TYPE, HeaderValue::from_str(content_type).unwrap());
	h.insert(header::CACHE_CONTROL, HeaderValue::from_str(cache).unwrap_or(HeaderValue::from_static("no-store")));
	h.insert(header::CONTENT_LENGTH, HeaderValue::from(len));
	h.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
	if let Some(e) = etag {
		h.insert(header::ETAG, HeaderValue::from_str(&e).unwrap());
	}
	if gz {
		h.insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
		h.insert(header::VARY, HeaderValue::from_static("accept-encoding"));
	}
	r
}

struct FileEntry {
	mtime: SystemTime,
	body: Vec<u8>,
	gz: Arc<Vec<u8>>,
	etag: String,
}

fn file_cache() -> &'static Mutex<HashMap<PathBuf, Arc<FileEntry>>> {
	static C: OnceLock<Mutex<HashMap<PathBuf, Arc<FileEntry>>>> = OnceLock::new();
	C.get_or_init(|| Mutex::new(HashMap::new()))
}

fn content_type(p: &Path) -> &'static str {
	match p.extension().and_then(|e| e.to_str()).unwrap_or("") {
		"html" => "text/html; charset=utf-8",
		"js" | "mjs" => "text/javascript; charset=utf-8",
		"css" => "text/css; charset=utf-8",
		"json" => "application/json",
		"webmanifest" => "application/manifest+json",
		"svg" => "image/svg+xml",
		"png" => "image/png",
		"ico" => "image/x-icon",
		"woff2" => "font/woff2",
		_ => "application/octet-stream",
	}
}

fn json_error(headers: &HeaderMap, status: StatusCode, code: &str) -> Response {
	send(headers, status, serde_json::to_vec(&serde_json::json!({ "Error": code })).unwrap(), "application/json; charset=utf-8", "no-store", None, None, false)
}

static EMBEDDED: std::sync::RwLock<Option<Arc<HashMap<String, Arc<Vec<u8>>>>>> = std::sync::RwLock::new(None);

pub fn set_embedded_web(files: HashMap<String, Arc<Vec<u8>>>) {
	*EMBEDDED.write().unwrap() = Some(Arc::new(files));
	file_cache().lock().unwrap().retain(|k, _| !k.starts_with("embedded"));
}

fn embedded() -> Option<Arc<HashMap<String, Arc<Vec<u8>>>>> {
	EMBEDDED.read().unwrap().clone()
}

fn embedded_entry(rel: &str) -> Option<(String, Arc<FileEntry>)> {
	let files = embedded()?;
	let dir_index = format!("{}/index.html", rel.trim_end_matches('/'));
	let key = if files.contains_key(rel) && !rel.is_empty() { rel.to_string() } else if !rel.is_empty() && files.contains_key(&dir_index) { dir_index } else { "index.html".to_string() };
	let path = PathBuf::from(format!("embedded/{key}"));
	if let Some(e) = file_cache().lock().unwrap().get(&path).cloned() {
		return Some((key, e));
	}
	let body = files.get(&key)?.as_ref().clone();
	let e = Arc::new(FileEntry { mtime: SystemTime::UNIX_EPOCH, etag: etag_of(&body), gz: Arc::new(gzip(&body, 9)), body });
	file_cache().lock().unwrap().insert(path, e.clone());
	Some((key, e))
}

async fn serve_static(req: Request) -> Response {
	let headers = req.headers().clone();
	let head = req.method() == Method::HEAD;
	if req.method() != Method::GET && !head {
		return json_error(&headers, StatusCode::METHOD_NOT_ALLOWED, "method");
	}
	let path = req.uri().path().to_string();
	if path.starts_with("/api/") {
		return json_error(&headers, StatusCode::NOT_FOUND, "not-found");
	}
	let decoded = percent_decode(path.trim_start_matches('/'));
	let rel = Path::new(&decoded);
	if rel.components().any(|c| !matches!(c, Component::Normal(_))) {
		return json_error(&headers, StatusCode::NOT_FOUND, "not-found");
	}
	if embedded().is_some() {
		let Some((key, entry)) = embedded_entry(&decoded) else { return json_error(&headers, StatusCode::NOT_FOUND, "not-found") };
		let cache = if key.starts_with("vendor/") { "public, max-age=31536000, immutable" } else { "no-cache" };
		return send(&headers, StatusCode::OK, entry.body.clone(), content_type(Path::new(&key)), cache, Some(entry.etag.clone()), Some(entry.gz.clone()), head);
	}
	let root = &config().web_dir;
	let mut file = if decoded.is_empty() { root.join("index.html") } else { root.join(rel) };
	let mut meta = tokio::fs::metadata(&file).await.ok();
	if meta.as_ref().is_some_and(|m| m.is_dir()) && tokio::fs::metadata(file.join("index.html")).await.is_ok() {
		file = file.join("index.html");
		meta = tokio::fs::metadata(&file).await.ok();
	}
	if meta.as_ref().map(|m| m.is_dir()).unwrap_or(true) {
		file = root.join("index.html");
		meta = tokio::fs::metadata(&file).await.ok();
	}
	let Some(meta) = meta else { return json_error(&headers, StatusCode::NOT_FOUND, "not-found") };
	let mtime = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
	let cached = file_cache().lock().unwrap().get(&file).cloned().filter(|e| e.mtime == mtime);
	let entry = match cached {
		Some(e) => e,
		None => {
			let Ok(body) = tokio::fs::read(&file).await else { return json_error(&headers, StatusCode::NOT_FOUND, "not-found") };
			let gz = Arc::new(gzip(&body, 9));
			let e = Arc::new(FileEntry { mtime, etag: etag_of(&body), body, gz });
			file_cache().lock().unwrap().insert(file.clone(), e.clone());
			e
		}
	};
	let cache = if decoded.starts_with("vendor/") { "public, max-age=31536000, immutable" } else { "no-cache" };
	send(&headers, StatusCode::OK, entry.body.clone(), content_type(&file), cache, Some(entry.etag.clone()), Some(entry.gz.clone()), head)
}

fn percent_decode(s: &str) -> String {
	let b = s.as_bytes();
	let mut out = Vec::with_capacity(b.len());
	let mut i = 0;
	while i < b.len() {
		if b[i] == b'%' && i + 2 < b.len() {
			if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
				out.push(v);
				i += 3;
				continue;
			}
		}
		out.push(b[i]);
		i += 1;
	}
	String::from_utf8_lossy(&out).into_owned()
}

pub fn app(state: AppState) -> Router {
	api_router(state).fallback(serve_static)
}

pub async fn serve(state: AppState, host: &str, port: u16) -> std::io::Result<(tokio::net::TcpListener, Router)> {
	let listener = tokio::net::TcpListener::bind((host, port)).await?;
	Ok((listener, app(state)))
}
