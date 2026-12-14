use std::collections::VecDeque;
use std::future::Future;
use std::sync::Mutex;
use std::time::Duration;

static NOTES: Mutex<VecDeque<serde_json::Value>> = Mutex::new(VecDeque::new());

pub fn note(url: &str, status: u16, started_ms: u64, error: Option<String>) {
	let at = epoch_ms();
	// Shown in the app's debug view: never include query strings, which can hold API keys.
	let url = url.split(['?', '#']).next().unwrap_or(url);
	let mut n = NOTES.lock().unwrap();
	n.push_back(serde_json::json!({ "At": at, "Url": url, "Status": status, "Ms": at.saturating_sub(started_ms), "Errors": error.map(|e| vec![e]).unwrap_or_default() }));
	while n.len() > 300 {
		n.pop_front();
	}
}

pub fn notes(since: u64) -> Vec<serde_json::Value> {
	NOTES.lock().unwrap().iter().filter(|v| v["At"].as_u64().unwrap_or(0) > since).cloned().collect()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn spawn<F: Future<Output = ()> + Send + 'static>(f: F) {
	tokio::spawn(f);
}

#[cfg(target_arch = "wasm32")]
pub fn spawn<F: Future<Output = ()> + 'static>(f: F) {
	wasm_bindgen_futures::spawn_local(f);
}

#[cfg(not(target_arch = "wasm32"))]
pub async fn blocking<T: Send + 'static, F: FnOnce() -> T + Send + 'static>(f: F) -> Result<T, String> {
	tokio::task::spawn_blocking(f).await.map_err(|e| e.to_string())
}

#[cfg(target_arch = "wasm32")]
pub async fn blocking<T: Send + 'static, F: FnOnce() -> T + Send + 'static>(f: F) -> Result<T, String> {
	Ok(f())
}

#[cfg(not(target_arch = "wasm32"))]
pub async fn sleep(d: Duration) {
	tokio::time::sleep(d).await
}

#[cfg(target_arch = "wasm32")]
pub async fn sleep(d: Duration) {
	gloo_timers::future::sleep(d).await
}

#[cfg(not(target_arch = "wasm32"))]
pub async fn timeout<T>(d: Duration, f: impl Future<Output = T>) -> Option<T> {
	tokio::time::timeout(d, f).await.ok()
}

#[cfg(target_arch = "wasm32")]
pub async fn timeout<T>(d: Duration, f: impl Future<Output = T>) -> Option<T> {
	use futures::future::{select, Either};
	let f = std::pin::pin!(f);
	let s = std::pin::pin!(sleep(d));
	match select(f, s).await {
		Either::Left((v, _)) => Some(v),
		Either::Right(_) => None,
	}
}

#[cfg(not(target_arch = "wasm32"))]
pub fn epoch_ms() -> u64 {
	std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[cfg(target_arch = "wasm32")]
pub fn epoch_ms() -> u64 {
	js_sys::Date::now() as u64
}
