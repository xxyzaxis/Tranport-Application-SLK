use super::gtfsrt::{decode_feed, FeedMessage};
use crate::config::config;
use crate::gtfs::source::http_client;
use crate::util::time::now_ms;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::sync::Mutex as AsyncMutex;

#[derive(Default)]
struct State {
	data: Option<Arc<FeedMessage>>,
	fetched_at: u64,
	last_demand: u64,
	last_error: Option<String>,
	failed_at: u64,
}

pub struct RealtimeSource {
	pub url: String,
	pub refresh_sec: u64,
	headers: HashMap<String, String>,
	state: Mutex<State>,
	gate: AsyncMutex<()>,
}

#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct RtStatus {
	pub ok: bool,
	pub fetched_at: Option<u64>,
	pub feed_timestamp: Option<u64>,
	pub error: Option<String>,
	pub active: bool,
}

impl RealtimeSource {
	pub fn new(url: String, refresh_sec: u64, headers: HashMap<String, String>) -> RealtimeSource {
		RealtimeSource { url, refresh_sec, headers, state: Mutex::new(State::default()), gate: AsyncMutex::new(()) }
	}

	pub fn has_data(&self) -> bool {
		self.state.lock().unwrap().data.is_some()
	}

	pub fn fetched_at(&self) -> u64 {
		self.state.lock().unwrap().fetched_at
	}

	fn age_ms(&self) -> (Option<Arc<FeedMessage>>, u64) {
		let mut s = self.state.lock().unwrap();
		s.last_demand = now_ms();
		(s.data.clone(), now_ms().saturating_sub(s.fetched_at))
	}

	pub async fn get(self: &Arc<Self>) -> Option<Arc<FeedMessage>> {
		let (data, age) = self.age_ms();
		let fresh = self.refresh_sec * 1000;
		if data.is_some() && age < fresh {
			return data;
		}
		if data.is_some() && age < fresh * 4 {
			if self.gate.try_lock().is_ok() {
				let me = self.clone();
				crate::rt::spawn(async move {
					me.refresh().await;
				});
			}
			return data;
		}
		// A source that just failed is not waited for again: a plan asks several times, and the timetable is there.
		let quiet = now_ms().saturating_sub(self.state.lock().unwrap().failed_at) < 20_000;
		let out = if quiet {
			data
		} else {
			match crate::rt::timeout(std::time::Duration::from_secs(6), self.refresh()).await {
				Some(r) => r.or(data),
				None => {
					self.state.lock().unwrap().failed_at = now_ms();
					data
				}
			}
		};
		out.filter(|_| now_ms().saturating_sub(self.fetched_at()) <= self.max_age_ms())
	}

	/// Live data that was pushed here instead of asked for. Returns whether anyone looked at this source lately.
	pub fn accept(&self, feed: FeedMessage) -> bool {
		let mut s = self.state.lock().unwrap();
		if s.data.as_ref().map(|d| d.timestamp <= feed.timestamp).unwrap_or(true) {
			s.data = Some(Arc::new(feed));
			s.fetched_at = now_ms().max(s.fetched_at + 1);
			s.failed_at = 0;
			s.last_error = None;
		}
		now_ms().saturating_sub(s.last_demand) < 45_000
	}

	pub fn max_age_ms(&self) -> u64 {
		(self.refresh_sec * 6).max(60) * 1000
	}

	pub async fn recent(self: &Arc<Self>, wait_ms: u64) -> Option<Arc<FeedMessage>> {
		let (data, age) = self.age_ms();
		if data.is_none() || age < self.refresh_sec * 1000 {
			return self.peek();
		}
		let before = self.fetched_at();
		if self.gate.try_lock().is_ok() {
			let me = self.clone();
			crate::rt::spawn(async move {
				me.refresh().await;
			});
		}
		let deadline = now_ms() + wait_ms;
		while now_ms() < deadline {
			crate::rt::sleep(std::time::Duration::from_millis(150)).await;
			if self.fetched_at() != before {
				return self.state.lock().unwrap().data.clone();
			}
		}
		if age < self.refresh_sec * 4000 && age <= self.max_age_ms() { data } else { None }
	}

	pub fn peek(self: &Arc<Self>) -> Option<Arc<FeedMessage>> {
		let (data, age) = self.age_ms();
		if (data.is_none() || age >= self.refresh_sec * 1000) && self.gate.try_lock().is_ok() {
			let me = self.clone();
			crate::rt::spawn(async move {
				me.refresh().await;
			});
		}
		if data.is_some() && age < self.refresh_sec * 4000 { data } else { None }
	}

	pub async fn refresh(&self) -> Option<Arc<FeedMessage>> {
		let started = now_ms();
		let _g = self.gate.lock().await;
		{
			let s = self.state.lock().unwrap();
			if s.fetched_at >= started && s.data.is_some() {
				return s.data.clone();
			}
		}
		let mut req = http_client().get(crate::gtfs::source::upstream(self.url.strip_prefix(crate::mybus::PREFIX).unwrap_or(&self.url))).header("accept", "application/x-protobuf").timeout(std::time::Duration::from_secs(10));
		for (k, v) in &self.headers {
			req = req.header(k.as_str(), v.as_str());
		}
		let result: Result<FeedMessage, String> = async {
			if let Some(base) = self.url.strip_prefix(crate::mybus::PREFIX) {
				return match base.strip_suffix("#alerts") {
					Some(b) => crate::mybus::alerts(b).await,
					None => crate::mybus::live(base).await,
				};
			}
			let started = now_ms();
			let res = req.send().await.map_err(|e| {
				crate::rt::note(&self.url, 0, started, Some(e.to_string()));
				e.to_string()
			})?;
			crate::rt::note(&self.url, res.status().as_u16(), started, None);
			if !res.status().is_success() {
				return Err(format!("HTTP {}", res.status().as_u16()));
			}
			let b = res.bytes().await.map_err(|e| e.to_string())?;
			Ok(decode_feed(&b))
		}
		.await;
		let mut s = self.state.lock().unwrap();
		match result {
			Ok(feed) => {
				let pushed = self.url.starts_with(crate::mybus::PREFIX) && s.fetched_at >= started && s.data.as_ref().map(|d| d.timestamp > feed.timestamp).unwrap_or(false);
				if pushed {
					return s.data.clone();
				}
				s.data = Some(Arc::new(feed));
				s.fetched_at = now_ms();
				s.failed_at = 0;
				s.last_error = None;
			}
			Err(e) => {
				s.failed_at = now_ms();
				s.last_error = Some(e);
			}
		}
		s.data.clone()
	}

	pub fn status(&self) -> RtStatus {
		let s = self.state.lock().unwrap();
		RtStatus {
			ok: s.data.is_some() && s.last_error.is_none(),
			fetched_at: if s.fetched_at > 0 { Some(s.fetched_at / 1000) } else { None },
			feed_timestamp: s.data.as_ref().map(|d| d.timestamp),
			error: s.last_error.clone(),
			active: now_ms().saturating_sub(s.last_demand) < config().realtime_idle_sec * 1000,
		}
	}

	pub fn release(&self) {
		let mut s = self.state.lock().unwrap();
		let idle = now_ms().saturating_sub(s.last_demand) > config().realtime_idle_sec * 1000;
		if idle && now_ms().saturating_sub(s.fetched_at) > 600_000 {
			s.data = None;
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn pushed_data_never_goes_back() {
		let src = RealtimeSource::new("mybus:x".into(), 8, HashMap::new());
		let feed = |timestamp| FeedMessage { timestamp, ..Default::default() };
		assert!(!src.accept(feed(100)), "nobody asked for it yet");
		src.accept(feed(90));
		assert_eq!(src.state.lock().unwrap().data.as_ref().unwrap().timestamp, 100);
		src.age_ms();
		assert!(src.accept(feed(108)));
		assert_eq!(src.state.lock().unwrap().data.as_ref().unwrap().timestamp, 108);
	}

	#[tokio::test]
	async fn old_feed_is_not_served_after_a_failed_refresh() {
		let src = Arc::new(RealtimeSource::new("http://127.0.0.1:9/unreachable".into(), 10, HashMap::new()));
		{
			let mut s = src.state.lock().unwrap();
			s.data = Some(Arc::new(FeedMessage::default()));
			s.fetched_at = now_ms() - 30_000;
		}
		assert!(src.get().await.is_some(), "30 s old data is still usable while a refresh runs");
		src.state.lock().unwrap().fetched_at = now_ms() - 3_600_000;
		assert!(src.get().await.is_none(), "hour-old data must not be presented as live");
		assert!(src.recent(10).await.is_none());
		assert!(src.peek().is_none());
	}
}
