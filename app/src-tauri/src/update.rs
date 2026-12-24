use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::ipc::Channel;

const SITE: &str = "https://slovaktransit.xyz/";
const RELEASES: &str = "https://github.com/xxyzaxis/Tranport-Application-SLK/releases/download";
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

pub type Files = HashMap<String, Arc<Vec<u8>>>;

pub fn site() -> String {
	std::env::var("SPOJE_UPDATE_SITE").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| SITE.to_string())
}

pub fn client() -> &'static reqwest::Client {
	static C: OnceLock<reqwest::Client> = OnceLock::new();
	C.get_or_init(|| reqwest::Client::builder().user_agent(concat!("spoje-app/", env!("CARGO_PKG_VERSION"))).build().expect("http client"))
}

struct State {
	dir: PathBuf,
	embedded: Files,
	current: Files,
	version: String,
}

static STATE: OnceLock<Mutex<State>> = OnceLock::new();

fn sha(bytes: &[u8]) -> String {
	Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

fn newer(a: &str, b: &str) -> bool {
	let p = |v: &str| v.trim_start_matches('v').split('.').map(|x| x.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
	p(a) > p(b)
}

fn version_of(files: &Files) -> String {
	files.get("app/files.json").and_then(|b| serde_json::from_slice::<Value>(b).ok()).and_then(|m| m["Version"].as_str().map(String::from)).unwrap_or_else(|| "0".into())
}

fn assemble(m: &Value, dir: &Path, embedded: &Files) -> Option<Files> {
	let mut out = Files::new();
	for (rel, hash) in m["Files"].as_object()? {
		let hash = hash.as_str()?;
		if let Ok(bytes) = std::fs::read(dir.join("files").join(rel)) {
			if sha(&bytes) == hash {
				out.insert(rel.clone(), Arc::new(bytes));
				continue;
			}
		}
		match embedded.get(rel).filter(|b| sha(b) == hash) {
			Some(b) => {
				out.insert(rel.clone(), b.clone());
			}
			None => return None,
		}
	}
	out.contains_key("index.html").then_some(out)
}

pub fn init(embedded: Files, data_dir: &Path) {
	let dir = data_dir.join("site");
	let _ = std::fs::remove_dir_all(data_dir.join("web-update"));
	if let Ok(exe) = std::env::current_exe() {
		let _ = std::fs::remove_file(exe.with_extension("old"));
	}
	let base = version_of(&embedded);
	let saved = std::fs::read(dir.join("manifest.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
	let (current, version) = match saved {
		Some(m) if !newer(&base, m["Version"].as_str().unwrap_or("0")) => match assemble(&m, &dir, &embedded) {
			Some(f) => (f, m["Version"].as_str().unwrap_or("0").to_string()),
			None => (embedded.clone(), base),
		},
		_ => (embedded.clone(), base),
	};
	let _ = STATE.set(Mutex::new(State { dir, embedded, current, version }));
}

fn state() -> &'static Mutex<State> {
	STATE.get().expect("updater not started")
}

pub fn file(rel: &str) -> Option<Arc<Vec<u8>>> {
	state().lock().unwrap().current.get(rel).cloned()
}

pub fn ready() -> bool {
	state().lock().unwrap().current.contains_key("index.html")
}

async fn manifest() -> Result<Value, String> {
	let res = client().get(format!("{}app/files.json", site())).header("cache-control", "no-cache").timeout(std::time::Duration::from_secs(20)).send().await.map_err(|e| e.to_string())?;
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
	let shell = m["Shell"].as_str().unwrap_or(VERSION).to_string();
	let current = state().lock().unwrap().version.clone();
	let files = changed(&m);
	Ok(json!({
		"Version": version,
		"Current": current,
		"Installed": VERSION,
		"Shell": shell,
		"Notes": m["Notes"],
		"Newer": newer(&version, &current),
		"Changed": files.len(),
		"NeedsEngine": newer(&shell, VERSION),
		"Platform": if cfg!(target_os = "android") { "android" } else if cfg!(windows) { "windows" } else { "other" },
	}))
}

#[tauri::command]
pub async fn update_web(on: Channel<Value>) -> Result<Value, String> {
	let m = manifest().await?;
	let version = m["Version"].as_str().unwrap_or_default().to_string();
	let todo = changed(&m);
	let (dir, embedded) = {
		let s = state().lock().unwrap();
		(s.dir.clone(), s.embedded.clone())
	};
	let total = todo.len();
	let _ = on.send(json!({ "Done": 0, "Total": total }));
	for (i, (rel, hash)) in todo.iter().enumerate() {
		// Everything is collected aside first: a download that breaks off must not touch the version in use.
		let path = dir.join("stage").join(rel);
		let mut have = false;
		for p in [&path, &dir.join("files").join(rel)] {
			have |= tokio::fs::read(p).await.is_ok_and(|b| &sha(&b) == hash);
		}
		if !have && !embedded.get(rel).is_some_and(|b| &sha(b) == hash) {
			let res = client().get(format!("{}{rel}", site())).timeout(std::time::Duration::from_secs(120)).send().await.map_err(|e| e.to_string())?;
			if !res.status().is_success() {
				return Err(format!("{rel}: HTTP {}", res.status().as_u16()));
			}
			let bytes = res.bytes().await.map_err(|e| e.to_string())?.to_vec();
			if &sha(&bytes) != hash {
				return Err(format!("{rel}: checksum"));
			}
			if let Some(parent) = path.parent() {
				tokio::fs::create_dir_all(parent).await.map_err(|e| e.to_string())?;
			}
			tokio::fs::write(&path, &bytes).await.map_err(|e| e.to_string())?;
		}
		let _ = on.send(json!({ "Done": i + 1, "Total": total }));
	}
	for (rel, hash) in &todo {
		let from = dir.join("stage").join(rel);
		if !tokio::fs::read(&from).await.is_ok_and(|b| &sha(&b) == hash) {
			continue;
		}
		let to = dir.join("files").join(rel);
		if let Some(parent) = to.parent() {
			tokio::fs::create_dir_all(parent).await.map_err(|e| e.to_string())?;
		}
		tokio::fs::rename(&from, &to).await.map_err(|e| e.to_string())?;
	}
	let _ = tokio::fs::remove_dir_all(dir.join("stage")).await;
	let files = assemble(&m, &dir, &embedded).ok_or("incomplete")?;
	tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
	tokio::fs::write(dir.join("manifest.json"), serde_json::to_vec(&m).unwrap()).await.map_err(|e| e.to_string())?;
	let mut s = state().lock().unwrap();
	s.current = files;
	s.version = version.clone();
	Ok(json!({ "Changed": total, "Version": version }))
}

#[tauri::command]
pub fn update_activate() -> bool {
	true
}

#[tauri::command]
pub async fn update_engine(version: String, on: Channel<Value>) -> Result<(), String> {
	if !cfg!(windows) {
		return Err("platform".into());
	}
	// Only a plain, newer version number: the version comes from the website, and anything else
	// (like "1/../../other/repo") must never change which file is downloaded and run.
	let version = version.trim_start_matches('v');
	let parts: Vec<&str> = version.split('.').collect();
	if parts.len() != 3 || parts.iter().any(|p| p.is_empty() || p.len() > 4 || !p.bytes().all(|b| b.is_ascii_digit())) {
		return Err("bad version".into());
	}
	if !newer(version, VERSION) {
		return Err("not newer".into());
	}
	let exe = std::env::current_exe().map_err(|e| e.to_string())?;
	let url = format!("{RELEASES}/v{version}/Spoje-App-x64.exe");
	let mut res = client().get(&url).timeout(std::time::Duration::from_secs(600)).send().await.map_err(|e| e.to_string())?;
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
