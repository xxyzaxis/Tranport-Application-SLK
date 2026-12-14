use crate::config::config;
use crate::core::registry::Registry;
use crate::gtfs::source::http_client;
use crate::util::time::{now, zoned_hms, DEFAULT_TZ};
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes128Gcm, Nonce};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hkdf::Hkdf;
use p256::ecdsa::signature::Signer;
use p256::ecdsa::{Signature, SigningKey, VerifyingKey};
use p256::elliptic_curve::sec1::ToEncodedPoint;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VapidKeys {
	public_key: String,
	private_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "PascalCase")]
pub struct Watch {
	pub id: String,
	#[serde(rename = "Type")]
	pub kind: String,
	#[serde(default)]
	pub provider: Option<String>,
	#[serde(default)]
	pub trip: Option<String>,
	#[serde(default)]
	pub seq: Option<i64>,
	#[serde(default)]
	pub stop_id: Option<String>,
	#[serde(default)]
	pub providers: Option<Vec<String>>,
	pub lead_min: i64,
	pub threshold_min: i64,
	#[serde(default)]
	pub label: String,
	#[serde(default)]
	pub expires: Option<i64>,
	#[serde(skip)]
	pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Sub {
	id: String,
	subscription: Value,
	watches: Vec<Watch>,
	#[serde(default)]
	sent: HashMap<String, i64>,
	#[serde(default)]
	lang: String,
	#[serde(default)]
	prefs: Value,
}

fn clean_prefs(p: &Value) -> Value {
	let minute = |k: &str| p[k].as_i64().filter(|v| (0..1440).contains(v));
	json!({
		"Silent": p["Silent"].as_bool().unwrap_or(false),
		"Vibrate": p["Vibrate"].as_bool().unwrap_or(true),
		"Urgent": p["Urgent"].as_bool().unwrap_or(false),
		"QuietFrom": minute("QuietFrom"),
		"QuietTo": minute("QuietTo"),
	})
}

/// Push messages go only to the browsers' own push services, never to an address a client makes up
/// (which could point the server at machines on its own network).
pub fn push_endpoint_allowed(endpoint: &str) -> bool {
	let Some(rest) = endpoint.strip_prefix("https://") else { return false };
	let host = rest.split(['/', '?', '#']).next().unwrap_or("").to_ascii_lowercase();
	if host.contains(':') || host.contains('@') {
		return false;
	}
	["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].contains(&host.as_str())
		|| host.ends_with(".push.apple.com")
		|| host.ends_with(".notify.windows.com")
		|| host.ends_with(".push.services.mozilla.com")
}

pub fn in_quiet_hours(prefs: &Value, minute_of_day: i64) -> bool {
	let (Some(from), Some(to)) = (prefs["QuietFrom"].as_i64(), prefs["QuietTo"].as_i64()) else { return false };
	if from == to {
		return false;
	}
	if from < to { minute_of_day >= from && minute_of_day < to } else { minute_of_day >= from || minute_of_day < to }
}

struct Msg {
	title: String,
	body: String,
	tag: String,
	url: String,
}

pub struct PushService {
	registry: Arc<Registry>,
	key: SigningKey,
	public: String,
	subs: Mutex<HashMap<String, Sub>>,
}

fn b64d(s: &str) -> Option<Vec<u8>> {
	let clean: String = s.trim().trim_end_matches('=').chars().map(|c| match c {
		'+' => '-',
		'/' => '_',
		c => c,
	}).collect();
	URL_SAFE_NO_PAD.decode(clean).ok()
}

fn sub_id(endpoint: &str) -> String {
	let e = URL_SAFE_NO_PAD.encode(endpoint.as_bytes());
	e[e.len().saturating_sub(40)..].to_string()
}

fn hm(t: i64) -> String {
	let (h, m) = zoned_hms(t, DEFAULT_TZ);
	format!("{h:02}:{m:02}")
}

fn encrypt(p256dh: &str, auth: &str, payload: &[u8]) -> Result<Vec<u8>, String> {
	let ua_pub_bytes = b64d(p256dh).ok_or("bad p256dh")?;
	let auth = b64d(auth).ok_or("bad auth")?;
	let ua_pub = p256::PublicKey::from_sec1_bytes(&ua_pub_bytes).map_err(|_| "bad p256dh key")?;
	let secret = p256::ecdh::EphemeralSecret::random(&mut OsRng);
	let as_pub = secret.public_key().to_encoded_point(false);
	let shared = secret.diffie_hellman(&ua_pub);
	let mut key_info = b"WebPush: info\0".to_vec();
	key_info.extend_from_slice(&ua_pub_bytes);
	key_info.extend_from_slice(as_pub.as_bytes());
	let mut ikm = [0u8; 32];
	Hkdf::<Sha256>::new(Some(&auth), &shared.raw_secret_bytes()[..]).expand(&key_info, &mut ikm).map_err(|_| "hkdf")?;
	let mut salt = [0u8; 16];
	OsRng.fill_bytes(&mut salt);
	let hk = Hkdf::<Sha256>::new(Some(&salt), &ikm);
	let mut cek = [0u8; 16];
	let mut nonce = [0u8; 12];
	hk.expand(b"Content-Encoding: aes128gcm\0", &mut cek).map_err(|_| "hkdf")?;
	hk.expand(b"Content-Encoding: nonce\0", &mut nonce).map_err(|_| "hkdf")?;
	let mut plain = payload.to_vec();
	plain.push(2);
	let ct = Aes128Gcm::new_from_slice(&cek).map_err(|_| "aes")?.encrypt(&Nonce::from(nonce), plain.as_ref()).map_err(|_| "aes")?;
	let mut body = Vec::with_capacity(86 + ct.len());
	body.extend_from_slice(&salt);
	body.extend_from_slice(&4096u32.to_be_bytes());
	body.push(65);
	body.extend_from_slice(as_pub.as_bytes());
	body.extend_from_slice(&ct);
	Ok(body)
}

impl PushService {
	pub async fn init(registry: Arc<Registry>) -> Result<Arc<PushService>, String> {
		let dir = &config().data_dir;
		tokio::fs::create_dir_all(dir).await.map_err(|e| e.to_string())?;
		let key_file = dir.join("vapid.json");
		let existing: Option<VapidKeys> = tokio::fs::read(&key_file).await.ok().and_then(|b| serde_json::from_slice(&b).ok());
		let key = match existing.and_then(|k| b64d(&k.private_key)).and_then(|b| SigningKey::from_slice(&b).ok()) {
			Some(k) => k,
			None => {
				let k = SigningKey::random(&mut OsRng);
				let keys = VapidKeys { public_key: URL_SAFE_NO_PAD.encode(VerifyingKey::from(&k).to_encoded_point(false).as_bytes()), private_key: URL_SAFE_NO_PAD.encode(k.to_bytes()) };
				tokio::fs::write(&key_file, serde_json::to_vec(&keys).unwrap()).await.map_err(|e| e.to_string())?;
				k
			}
		};
		let public = URL_SAFE_NO_PAD.encode(VerifyingKey::from(&key).to_encoded_point(false).as_bytes());
		let subs: Vec<Sub> = tokio::fs::read(dir.join("push.json")).await.ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
		let svc = Arc::new(PushService { registry, key, public, subs: Mutex::new(subs.into_iter().map(|s| (s.id.clone(), s)).collect()) });
		let me = svc.clone();
		tokio::spawn(async move {
			let mut iv = tokio::time::interval(std::time::Duration::from_secs(60));
			iv.tick().await;
			loop {
				iv.tick().await;
				me.tick().await;
			}
		});
		Ok(svc)
	}

	pub fn public_key(&self) -> String {
		self.public.clone()
	}

	async fn save(&self, subs: &HashMap<String, Sub>) {
		let list: Vec<&Sub> = subs.values().collect();
		let _ = tokio::fs::write(config().data_dir.join("push.json"), serde_json::to_vec(&list).unwrap_or_default()).await;
	}

	pub async fn upsert(&self, subscription: &Value, watches: &Value, lang: Option<&str>, prefs: &Value) -> Result<Value, String> {
		let endpoint = subscription["endpoint"].as_str().ok_or("[PushService] invalid subscription")?;
		if !push_endpoint_allowed(endpoint) {
			return Err("[PushService] unsupported push service".into());
		}
		let id = sub_id(endpoint);
		let mut clean = vec![];
		for w in watches.as_array().cloned().unwrap_or_default().into_iter().take(50) {
			let kind = w["Type"].as_str().unwrap_or("").to_string();
			if !["departure", "stop", "disruptions"].contains(&kind.as_str()) {
				continue;
			}
			let mut rnd = [0u8; 9];
			OsRng.fill_bytes(&mut rnd);
			clean.push(Watch {
				id: w["Id"].as_str().map(String::from).unwrap_or_else(|| URL_SAFE_NO_PAD.encode(rnd)),
				kind,
				provider: w["Provider"].as_str().map(String::from),
				trip: w["Trip"].as_str().map(String::from),
				seq: w["Seq"].as_i64(),
				stop_id: w["StopId"].as_str().map(String::from),
				providers: w["Providers"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()),
				lead_min: w["LeadMin"].as_f64().map(|v| v as i64).filter(|v| *v > 0).unwrap_or(5).clamp(0, 60),
				threshold_min: w["ThresholdMin"].as_f64().map(|v| v as i64).filter(|v| *v > 0).unwrap_or(5).clamp(1, 120),
				label: w["Label"].as_str().unwrap_or("").chars().take(120).collect(),
				expires: w["Expires"].as_i64(),
				done: false,
			});
		}
		let n = clean.len();
		let mut subs = self.subs.lock().await;
		// A ceiling on stored subscriptions, so nobody can fill the server's disk with them.
		if !subs.contains_key(&id) && subs.len() >= 20_000 {
			return Err("[PushService] too many subscriptions".into());
		}
		let sent = subs.get(&id).map(|s| s.sent.clone()).unwrap_or_default();
		subs.insert(id.clone(), Sub { id: id.clone(), subscription: subscription.clone(), watches: clean, sent, lang: if lang == Some("en") { "en".into() } else { "sk".into() }, prefs: clean_prefs(prefs) });
		self.save(&subs).await;
		Ok(json!({ "Id": id, "Watches": n }))
	}

	pub async fn remove(&self, endpoint: &str) {
		let mut subs = self.subs.lock().await;
		subs.remove(&sub_id(endpoint));
		self.save(&subs).await;
	}

	fn vapid_header(&self, endpoint: &str) -> Option<String> {
		let url = reqwest::Url::parse(endpoint).ok()?;
		let aud = format!("{}://{}", url.scheme(), url.host_str()?);
		let header = URL_SAFE_NO_PAD.encode(br#"{"typ":"JWT","alg":"ES256"}"#);
		let claims = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&json!({ "aud": aud, "exp": now() + 12 * 3600, "sub": config().vapid_subject })).ok()?);
		let input = format!("{header}.{claims}");
		let sig: Signature = self.key.sign(input.as_bytes());
		Some(format!("vapid t={input}.{}, k={}", URL_SAFE_NO_PAD.encode(sig.to_bytes()), self.public))
	}

	async fn send(&self, sub: &Value, m: &Msg, prefs: &Value) -> Result<(), u16> {
		let endpoint = sub["endpoint"].as_str().ok_or(0u16)?;
		let urgent = prefs["Urgent"].as_bool().unwrap_or(false);
		let payload = serde_json::to_vec(&json!({ "title": m.title, "body": m.body, "tag": m.tag, "url": m.url, "silent": prefs["Silent"].as_bool().unwrap_or(false), "vibrate": prefs["Vibrate"].as_bool().unwrap_or(true), "urgent": urgent })).map_err(|_| 0u16)?;
		let body = encrypt(sub["keys"]["p256dh"].as_str().unwrap_or(""), sub["keys"]["auth"].as_str().unwrap_or(""), &payload).map_err(|_| 0u16)?;
		let auth = self.vapid_header(endpoint).ok_or(0u16)?;
		let res = http_client()
			.post(endpoint)
			.header("TTL", "600")
			.header("Urgency", if urgent { "high" } else { "normal" })
			.header("Content-Encoding", "aes128gcm")
			.header("Content-Type", "application/octet-stream")
			.header("Authorization", auth)
			.body(body)
			.timeout(std::time::Duration::from_secs(15))
			.send()
			.await
			.map_err(|_| 0u16)?;
		if res.status().is_success() { Ok(()) } else { Err(res.status().as_u16()) }
	}

	async fn tick(&self) {
		let t = now();
		let mut snapshot: Vec<Sub> = {
			let subs = self.subs.lock().await;
			if !subs.values().any(|s| !s.watches.is_empty()) {
				return;
			}
			subs.values().cloned().collect()
		};
		let mut dirty = false;
		let mut gone = vec![];
		for sub in &mut snapshot {
			let mut keep = vec![];
			for mut w in std::mem::take(&mut sub.watches) {
				if w.expires.is_some_and(|e| e < t) {
					dirty = true;
					continue;
				}
				let msgs = self.evaluate(&mut w, &mut sub.sent, t, &sub.lang).await;
				let (h, mi) = crate::util::time::zoned_hms(t, crate::util::time::DEFAULT_TZ);
				let quiet = in_quiet_hours(&sub.prefs, (h * 60 + mi) as i64);
				for m in msgs {
					dirty = true;
					if quiet {
						continue;
					}
					if let Err(code) = self.send(&sub.subscription, &m, &sub.prefs).await {
						if code == 404 || code == 410 {
							gone.push(sub.id.clone());
						}
					}
				}
				if w.done {
					dirty = true;
				} else {
					keep.push(w);
				}
			}
			sub.watches = keep;
			sub.sent.retain(|_, v| *v >= t - 86400 || *v < 1_000_000);
		}
		if dirty {
			let mut subs = self.subs.lock().await;
			for s in snapshot {
				if gone.contains(&s.id) {
					subs.remove(&s.id);
				} else if subs.contains_key(&s.id) {
					subs.insert(s.id.clone(), s);
				}
			}
			self.save(&subs).await;
		}
	}

	async fn evaluate(&self, w: &mut Watch, sent: &mut HashMap<String, i64>, t: i64, lang: &str) -> Vec<Msg> {
		let en = lang == "en";
		let (l_cancel, l_delay, l_dep, l_in) = if en { ("Cancelled", "Delay", "departs", "in") } else { ("Zrušený spoj", "Meškanie", "odchod", "o") };
		let mut out = vec![];
		match w.kind.as_str() {
			"departure" => {
				let (Some(pid), Some(tr)) = (w.provider.clone(), w.trip.clone()) else {
					w.done = true;
					return out;
				};
				let Some(p) = self.registry.get(&pid) else {
					w.done = true;
					return out;
				};
				let Ok(Some(trip)) = p.trip(&tr).await else {
					w.done = true;
					return out;
				};
				let Some(stop) = trip.stops.iter().find(|s| Some(s.seq as i64) == w.seq).or(trip.stops.first()) else {
					w.done = true;
					return out;
				};
				let dep = stop.pred_dep.unwrap_or(stop.dep);
				let url = format!("/#trip/{pid}/{}", urlencode(&tr));
				let title = format!("{} → {}", trip.line.name, trip.headsign);
				if dep < t - 120 {
					w.done = true;
					return out;
				}
				if stop.status == "cancelled" && !sent.contains_key(&format!("{}:c", w.id)) {
					sent.insert(format!("{}:c", w.id), t);
					out.push(Msg { title, body: format!("{l_cancel} · {} {}", stop.stop.name, hm(stop.dep)), tag: w.id.clone(), url });
					w.done = true;
					return out;
				}
				let delay_min = stop.delay.map(|d| (d as f64 / 60.0).round() as i64).unwrap_or(0);
				let last = sent.get(&format!("{}:d", w.id)).copied().unwrap_or(0);
				if (delay_min - last).abs() >= w.threshold_min && delay_min >= w.threshold_min {
					sent.insert(format!("{}:d", w.id), delay_min);
					out.push(Msg { title: title.clone(), body: format!("{l_delay} {delay_min} min · {l_dep} {} ({})", hm(dep), stop.stop.name), tag: w.id.clone(), url: url.clone() });
				}
				if dep - t <= w.lead_min * 60 && dep >= t - 30 && !sent.contains_key(&format!("{}:l", w.id)) {
					sent.insert(format!("{}:l", w.id), t);
					let mins = ((dep - t) as f64 / 60.0).round().max(0.0) as i64;
					let extra = stop.delay.filter(|d| *d != 0).map(|d| format!(" · +{} min", (d as f64 / 60.0).round() as i64)).unwrap_or_default();
					out.push(Msg { title, body: format!("{} · {l_dep} {l_in} {mins} min ({}){extra}", stop.stop.name, hm(dep)), tag: w.id.clone(), url });
				}
			}
			"stop" => {
				let Some(stop_id) = w.stop_id.clone() else { return out };
				let Some((pid, sid)) = stop_id.split_once(':') else { return out };
				let Some(p) = self.registry.get(pid) else { return out };
				if p.rt_tu.is_none() {
					return out;
				}
				let Ok(res) = p.departures(sid, t, 30, 1800, false).await else { return out };
				let name = res.stop.as_ref().map(|s| s.name.clone()).unwrap_or_default();
				for d in res.items {
					if d.status == "cancelled" && !sent.contains_key(&format!("{}:c", d.id)) {
						sent.insert(format!("{}:c", d.id), t);
						out.push(Msg { title: name.clone(), body: format!("{l_cancel}: {} → {} {}", d.line.name, d.headsign, hm(d.scheduled)), tag: d.id.clone(), url: format!("/#stop/{stop_id}") });
					} else if d.delay.is_some_and(|x| x >= w.threshold_min * 60) && !sent.contains_key(&format!("{}:d", d.id)) {
						sent.insert(format!("{}:d", d.id), t);
						out.push(Msg { title: name.clone(), body: format!("{} → {} · +{} min ({})", d.line.name, d.headsign, (d.delay.unwrap() as f64 / 60.0).round() as i64, hm(d.scheduled)), tag: d.id.clone(), url: format!("/#stop/{stop_id}") });
					}
				}
			}
			"disruptions" => {
				for p in self.registry.select(&w.providers.clone().unwrap_or_default(), None) {
					if p.rt_alerts.is_none() {
						continue;
					}
					for a in p.alerts().await {
						let id = a["Id"].as_str().unwrap_or("").to_string();
						if id.is_empty() || sent.contains_key(&id) {
							continue;
						}
						sent.insert(id.clone(), t);
						let header = a["Header"].as_str().unwrap_or("");
						out.push(Msg { title: if header.is_empty() { p.def.short.clone() } else { header.to_string() }, body: a["Description"].as_str().unwrap_or("").chars().take(180).collect(), tag: id, url: "/#disruptions".into() });
					}
				}
			}
			_ => {}
		}
		out.truncate(3);
		out
	}
}

fn urlencode(s: &str) -> String {
	let mut out = String::with_capacity(s.len());
	for b in s.bytes() {
		if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
			out.push(b as char);
		} else {
			out.push_str(&format!("%{b:02X}"));
		}
	}
	out
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn only_real_push_services() {
		assert!(push_endpoint_allowed("https://fcm.googleapis.com/fcm/send/abc"));
		assert!(push_endpoint_allowed("https://web.push.apple.com/QWE"));
		assert!(push_endpoint_allowed("https://wns2-db5p.notify.windows.com/w/?token=x"));
		assert!(!push_endpoint_allowed("http://fcm.googleapis.com/x"));
		assert!(!push_endpoint_allowed("https://127.0.0.1/x"));
		assert!(!push_endpoint_allowed("https://fcm.googleapis.com.evil.example/x"));
		assert!(!push_endpoint_allowed("https://fcm.googleapis.com:8080/x"));
		assert!(!push_endpoint_allowed("https://user@fcm.googleapis.com/x"));
	}

	#[test]
	fn quiet_hours_wrap_midnight() {
		let p = clean_prefs(&json!({ "QuietFrom": 22 * 60, "QuietTo": 7 * 60 }));
		assert!(in_quiet_hours(&p, 23 * 60));
		assert!(in_quiet_hours(&p, 6 * 60 + 59));
		assert!(!in_quiet_hours(&p, 7 * 60));
		assert!(!in_quiet_hours(&p, 12 * 60));
		let day = clean_prefs(&json!({ "QuietFrom": 13 * 60, "QuietTo": 14 * 60 }));
		assert!(in_quiet_hours(&day, 13 * 60 + 30));
		assert!(!in_quiet_hours(&clean_prefs(&json!({})), 0));
	}

	#[test]
	fn encrypted_body_layout() {
		let ua = p256::SecretKey::random(&mut OsRng);
		let ua_pub = URL_SAFE_NO_PAD.encode(ua.public_key().to_encoded_point(false).as_bytes());
		let auth = URL_SAFE_NO_PAD.encode([7u8; 16]);
		let body = encrypt(&ua_pub, &auth, b"hello").unwrap();
		assert_eq!(&body[16..20], &4096u32.to_be_bytes());
		assert_eq!(body[20], 65);
		assert_eq!(body.len(), 16 + 4 + 1 + 65 + 5 + 1 + 16);
	}
}
