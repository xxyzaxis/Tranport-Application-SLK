use chrono::{Datelike, NaiveDate, Offset, TimeZone, Timelike};
use chrono_tz::Tz;
use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Mutex;
use std::sync::OnceLock;

pub const DEFAULT_TZ: Tz = chrono_tz::Europe::Bratislava;

static OFFSET: AtomicI64 = AtomicI64::new(0);

pub fn set_clock_offset(sec: i64) {
	OFFSET.store(sec, Ordering::Relaxed);
}

pub fn now() -> i64 {
	let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
	t + OFFSET.load(Ordering::Relaxed)
}

pub fn now_ms() -> u64 {
	std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn parse_tz(name: &str) -> Tz {
	name.parse().unwrap_or(DEFAULT_TZ)
}

pub fn date_key(epoch: i64, tz: Tz) -> u32 {
	let dt = tz.timestamp_opt(epoch, 0).single().unwrap_or_else(|| tz.timestamp_opt(0, 0).unwrap());
	dt.year() as u32 * 10000 + dt.month() * 100 + dt.day()
}

pub fn zoned_hms(epoch: i64, tz: Tz) -> (u32, u32) {
	let dt = tz.timestamp_opt(epoch, 0).single().unwrap_or_else(|| tz.timestamp_opt(0, 0).unwrap());
	(dt.hour(), dt.minute())
}

fn split(key: u32) -> Option<NaiveDate> {
	NaiveDate::from_ymd_opt((key / 10000) as i32, (key % 10000) / 100, key % 100)
}

fn join(d: NaiveDate) -> u32 {
	d.year() as u32 * 10000 + d.month() * 100 + d.day()
}

pub fn add_days(key: u32, days: i64) -> u32 {
	match split(key) {
		Some(d) => join(d + chrono::Duration::days(days)),
		None => key,
	}
}

pub fn weekday(key: u32) -> u32 {
	split(key).map(|d| d.weekday().num_days_from_monday()).unwrap_or(0)
}

fn day_starts() -> &'static Mutex<HashMap<(Tz, u32), i64>> {
	static M: OnceLock<Mutex<HashMap<(Tz, u32), i64>>> = OnceLock::new();
	M.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn service_day_start(key: u32, tz: Tz) -> i64 {
	if let Some(v) = day_starts().lock().unwrap().get(&(tz, key)) {
		return *v;
	}
	let d = split(key).unwrap_or_else(|| NaiveDate::from_ymd_opt(1970, 1, 1).unwrap());
	let noon = d.and_hms_opt(12, 0, 0).unwrap().and_utc().timestamp();
	let offset = tz.offset_from_utc_datetime(&chrono::DateTime::from_timestamp(noon, 0).unwrap().naive_utc()).fix().local_minus_utc() as i64;
	let value = noon - offset - 12 * 3600;
	let mut m = day_starts().lock().unwrap();
	if m.len() > 2000 {
		m.clear();
	}
	m.insert((tz, key), value);
	value
}

pub fn parse_gtfs_time(s: &str) -> i32 {
	let s = s.trim();
	if s.is_empty() {
		return -1;
	}
	let mut parts = s.split(':');
	let h: i32 = match parts.next().and_then(|x| x.trim().parse().ok()) {
		Some(v) => v,
		None => return -1,
	};
	let m: i32 = match parts.next().and_then(|x| x.trim().parse().ok()) {
		Some(v) => v,
		None => return -1,
	};
	let sec: i32 = parts.next().and_then(|x| x.trim().parse().ok()).unwrap_or(0);
	h * 3600 + m * 60 + sec
}
