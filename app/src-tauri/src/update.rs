use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::ipc::Channel;
use transit::gtfs::source::http_client;
use transit::http::server::set_embedded_web;

const SITE: &str = "https://slovaktransit.xyz/";

fn site() -> String {
	std::env::var("SPOJE_UPDATE_SITE").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| SITE.to_string())
}
const RELEASES: &str = "https://github.com/xxyzaxis/Tranport-Application-SLK/releases/download";
pub const ENGINE: &str = env!("SPOJE_ENGINE");
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

pub type Files = HashMap<String, Arc<Vec<u8>>>;

const RETIRE_SW: &str = "self.addEventListener('install', () => self.skipWaiting());\nself.addEventListener('activate', (e) => e.waitUntil((async () => {\n\tfor (const k of await caches.keys()) await caches.delete(k);\n\tawait self.registration.unregister();\n\tfor (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url);\n})()));\n";

fn finish(mut files: Files) -> Files {
	files.insert("sw.js".into(), Arc::new(RETIRE_SW.as_bytes().to_vec()));
	files
}

struct State {
	overlay: PathBuf,
	current: Files,
	version: String,
	staged: Option<(Files, String)>,
}

static STATE: OnceLock<Mutex<State>> = OnceLock::new();

fn sha(bytes: &[u8]) -> String {
	Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

fn newer(a: &str, b: &str) -> bool {
	let p = |v: &str| v.trim_start_matches('v').split('.').map(|x| x.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
	p(a) > p(b)
}

fn apply_overlay(base: &Files, overlay: &Path) -> Option<(Files, String)> {
	let m: Value = serde_json::from_slice(&std::fs::read(overlay.join("manifest.json")).ok()?).ok()?;
	if m["Engine"].as_str() != Some(ENGINE) {
		return None;
	}
	let version = m["Version"].as_str()?.to_string();
	if !newer(&version, VERSION) && version != VERSION {
		return None;
	}
	let mut files = base.clone();
	for (rel, hash) in m["Files"].as_object()? {
		let Ok(bytes) = std::fs::read(overlay.join("files").join(rel)) else { continue };
		if Some(sha(&bytes).as_str()) == hash.as_str() {
			files.insert(rel.clone(), Arc::new(bytes));
		}
	}
	Some((files, version))
}

pub fn init(embedded: Files, data_dir: &Path) {
	let overlay = data_dir.join("web-update");
	let (files, version) = apply_overlay(&embedded, &overlay).unwrap_or_else(|| (embedded, VERSION.to_string()));
	let files = finish(files);
	set_embedded_web(files.clone());
	if let Ok(exe) = std::env::current_exe() {
		let _ = std::fs::remove_file(exe.with_extension("old"));
	}
	let _ = STATE.set(Mutex::new(State { overlay, current: files, version, staged: None }));
}

fn state() -> &'static Mutex<State> {
	STATE.get().expect("updater not started")
}

async fn manifest() -> Result<Value, String> {
	let res = http_client().get(format!("{}app/manifest.json", site())).timeout(std::time::Duration::from_secs(20)).send().await.map_err(|e| e.to_string())?;
	if !res.status().is_success() {
		return Err(format!("HTTP {}", res.status().as_u16()));
	}
	serde_json::from_slice(&res.bytes().await.map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn changed(m: &Value) -> Vec<(String, String)> {
	let s = state().lock().unwrap();
	let Some(files) = m["Files"].as_object() else { return vec![] };
	files
		.iter()
		.filter(|(rel, _)| rel.as_str() != "sw.js")
		.filter_map(|(rel, h)| {
			let h = h.as_str()?;
			let same = s.current.get(rel).is_some_and(|b| sha(b) == h);
			(!same).then(|| (rel.clone(), h.to_string()))
		})
		.collect()
}

#[tauri::command]
pub async fn update_check() -> Result<Value, String> {
	let m = manifest().await?;
	let version = m["Version"].as_str().unwrap_or_default().to_string();
	let current = state().lock().unwrap().version.clone();
	let engine = m["Engine"].as_str() != Some(ENGINE);
	let files = if engine { vec![] } else { changed(&m) };
	Ok(json!({
		"Version": version,
		"Current": current,
		"Installed": VERSION,
		"Notes": m["Notes"],
		"Newer": newer(&version, &current),
		"Changed": files.len(),
		"NeedsEngine": engine && newer(&version, VERSION),
		"Platform": if cfg!(target_os = "android") { "android" } else if cfg!(windows) { "windows" } else { "other" },
	}))
}

#[tauri::command]
pub async fn update_web(on: Channel<Value>) -> Result<Value, String> {
	let m = manifest().await?;
	if m["Engine"].as_str() != Some(ENGINE) {
		return Err("engine".into());
	}
	let version = m["Version"].as_str().unwrap_or_default().to_string();
	let todo = changed(&m);
	let overlay = state().lock().unwrap().overlay.clone();
	let sources = m["Sources"].as_object().cloned().unwrap_or_default();
	let total = todo.len();
	let mut fresh: Files = HashMap::new();
	for (i, (rel, hash)) in todo.iter().enumerate() {
		let src = sources.get(rel).and_then(|v| v.as_str()).unwrap_or(rel);
		let res = http_client().get(format!("{}{src}", site())).timeout(std::time::Duration::from_secs(60)).send().await.map_err(|e| e.to_string())?;
		if !res.status().is_success() {
			return Err(format!("{rel}: HTTP {}", res.status().as_u16()));
		}
		let bytes = res.bytes().await.map_err(|e| e.to_string())?.to_vec();
		if &sha(&bytes) != hash {
			return Err(format!("{rel}: checksum"));
		}
		let path = overlay.join("files").join(rel);
		if let Some(dir) = path.parent() {
			tokio::fs::create_dir_all(dir).await.map_err(|e| e.to_string())?;
		}
		tokio::fs::write(&path, &bytes).await.map_err(|e| e.to_string())?;
		fresh.insert(rel.clone(), Arc::new(bytes));
		let _ = on.send(json!({ "Done": i + 1, "Total": total }));
	}
	tokio::fs::create_dir_all(&overlay).await.map_err(|e| e.to_string())?;
	tokio::fs::write(overlay.join("manifest.json"), serde_json::to_vec(&json!({ "Version": version, "Engine": ENGINE, "Files": m["Files"] })).unwrap()).await.map_err(|e| e.to_string())?;
	let mut s = state().lock().unwrap();
	let mut files = s.current.clone();
	files.extend(fresh);
	s.staged = Some((finish(files), version.clone()));
	Ok(json!({ "Changed": total, "Version": version }))
}

#[tauri::command]
pub fn update_activate() -> bool {
	let mut s = state().lock().unwrap();
	let Some((files, version)) = s.staged.take() else { return false };
	set_embedded_web(files.clone());
	s.current = files;
	s.version = version;
	true
}

#[tauri::command]
pub async fn update_engine(version: String, on: Channel<Value>) -> Result<(), String> {
	if !cfg!(windows) {
		return Err("platform".into());
	}
	let exe = std::env::current_exe().map_err(|e| e.to_string())?;
	let url = format!("{RELEASES}/v{}/Spoje-App-x64.exe", version.trim_start_matches('v'));
	let mut res = http_client().get(&url).timeout(std::time::Duration::from_secs(600)).send().await.map_err(|e| e.to_string())?;
	if !res.status().is_success() {
		return Err(if res.status().as_u16() == 404 { "not-published".into() } else { format!("HTTP {}", res.status().as_u16()) });
	}
	let total = res.content_length();
	let mut data = Vec::with_capacity(total.unwrap_or(0) as usize);
	while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
		data.extend_from_slice(&chunk);
		let _ = on.send(json!({ "Done": data.len(), "Total": total }));
	}
	if data.len() < 1_000_000 || !data.starts_with(b"MZ") {
		return Err("bad download".into());
	}
	tokio::fs::write(exe.with_extension("new"), &data).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_restart(app: tauri::AppHandle) -> Result<(), String> {
	let exe = std::env::current_exe().map_err(|e| e.to_string())?;
	let new = exe.with_extension("new");
	if new.exists() {
		let old = exe.with_extension("old");
		let _ = std::fs::remove_file(&old);
		std::fs::rename(&exe, &old).map_err(|e| e.to_string())?;
		if let Err(e) = std::fs::rename(&new, &exe) {
			let _ = std::fs::rename(&old, &exe);
			return Err(e.to_string());
		}
	}
	std::process::Command::new(&exe).current_dir(exe.parent().unwrap_or(Path::new("."))).spawn().map_err(|e| e.to_string())?;
	app.exit(0);
	Ok(())
}
