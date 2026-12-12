#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use futures_util::StreamExt;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::ipc::Channel;
use tokio::io::AsyncWriteExt;

#[cfg(embedded)]
const APP: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/app.exe"));
#[cfg(not(embedded))]
const APP: &[u8] = &[];
const ICONS: [(&str, &[u8], &[u8]); 4] = [
	("light", include_bytes!("../icons/light.ico"), include_bytes!("../icons/light.png")),
	("dark", include_bytes!("../icons/dark.ico"), include_bytes!("../icons/dark.png")),
	("blue", include_bytes!("../icons/blue.ico"), include_bytes!("../icons/blue.png")),
	("indigo", include_bytes!("../icons/indigo.ico"), include_bytes!("../icons/indigo.png")),
];
const UNINSTALL_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Spoje";

#[derive(Clone, Serialize)]
#[serde(tag = "Stage")]
enum Progress {
	Download {
		#[serde(rename = "Done")]
		done: u64,
		#[serde(rename = "Total")]
		total: Option<u64>,
	},
	Install,
	Finished,
}

#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
struct Status {
	installed: bool,
	version: String,
}

fn install_dir() -> PathBuf {
	PathBuf::from(std::env::var("LOCALAPPDATA").unwrap_or_else(|_| ".".into())).join("Programs").join("Spoje")
}

fn quiet(cmd: &mut Command) -> &mut Command {
	#[cfg(windows)]
	{
		use std::os::windows::process::CommandExt;
		cmd.creation_flags(0x0800_0000);
	}
	cmd
}

fn ps_quote(p: &Path) -> String {
	format!("'{}'", p.to_string_lossy().replace('\'', "''"))
}

fn special_folder(name: &str) -> Option<PathBuf> {
	let out = quiet(Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &format!("[Environment]::GetFolderPath('{name}')")])).output().ok()?;
	let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
	(!s.is_empty()).then(|| PathBuf::from(s))
}

fn shortcut_paths() -> Vec<PathBuf> {
	let mut v = vec![];
	if let Some(p) = special_folder("Programs") {
		v.push(p.join("Spoje.lnk"));
	}
	if let Some(d) = special_folder("Desktop") {
		v.push(d.join("Spoje.lnk"));
	}
	v
}

fn make_shortcuts(dir: &Path) -> Result<(), String> {
	let exe = dir.join("Spoje.exe");
	let ico = dir.join("icon.ico");
	let mut script = String::new();
	for link in shortcut_paths() {
		script.push_str(&format!("$s=(New-Object -ComObject WScript.Shell).CreateShortcut({});$s.TargetPath={};$s.WorkingDirectory={};$s.IconLocation={};$s.Description='Spoje';$s.Save();", ps_quote(&link), ps_quote(&exe), ps_quote(dir), ps_quote(&ico)));
	}
	let st = quiet(Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &script])).status().map_err(|e| e.to_string())?;
	if st.success() { Ok(()) } else { Err("shortcut".into()) }
}

fn reg(args: &[&str]) {
	let _ = quiet(Command::new("reg").args(args)).status();
}

fn register(dir: &Path, version: &str, size_kb: u64) {
	let dir_s = dir.to_string_lossy().to_string();
	let uninstall = format!("\"{}\" --uninstall", dir.join("uninstall.exe").to_string_lossy());
	let icon = dir.join("icon.ico").to_string_lossy().to_string();
	let size = size_kb.to_string();
	for (name, kind, value) in [
		("DisplayName", "REG_SZ", "Spoje"),
		("DisplayVersion", "REG_SZ", version),
		("Publisher", "REG_SZ", "Spoje"),
		("DisplayIcon", "REG_SZ", icon.as_str()),
		("InstallLocation", "REG_SZ", dir_s.as_str()),
		("UninstallString", "REG_SZ", uninstall.as_str()),
		("NoModify", "REG_DWORD", "1"),
		("NoRepair", "REG_DWORD", "1"),
		("EstimatedSize", "REG_DWORD", size.as_str()),
	] {
		reg(&["add", UNINSTALL_KEY, "/v", name, "/t", kind, "/d", value, "/f"]);
	}
}

async fn fetch(target: &Path, on: &Channel<Progress>) -> Result<(), String> {
	let source = std::env::var("SPOJE_SETUP_SOURCE").ok().filter(|s| !s.is_empty()).unwrap_or_default();
	let mut file = tokio::fs::File::create(target).await.map_err(|e| e.to_string())?;
	let mut done = 0u64;
	let mut last = 0u64;
	if source.is_empty() {
		if APP.is_empty() {
			return Err("this installer does not contain the app".into());
		}
		let total = Some(APP.len() as u64);
		for chunk in APP.chunks(512 * 1024) {
			file.write_all(chunk).await.map_err(|e| e.to_string())?;
			done += chunk.len() as u64;
			let _ = on.send(Progress::Download { done, total });
		}
	} else if source.starts_with("http://") || source.starts_with("https://") {
		let res = reqwest::Client::builder().user_agent("spoje-setup").build().map_err(|e| e.to_string())?.get(&source).send().await.map_err(|e| e.to_string())?;
		if !res.status().is_success() {
			return Err(format!("HTTP {}", res.status().as_u16()));
		}
		let total = res.content_length();
		let _ = on.send(Progress::Download { done: 0, total });
		let mut stream = res.bytes_stream();
		while let Some(chunk) = stream.next().await {
			let chunk = chunk.map_err(|e| e.to_string())?;
			file.write_all(&chunk).await.map_err(|e| e.to_string())?;
			done += chunk.len() as u64;
			if done - last > 96 * 1024 || Some(done) == total {
				last = done;
				let _ = on.send(Progress::Download { done, total });
			}
		}
	} else {
		let bytes = tokio::fs::read(&source).await.map_err(|e| e.to_string())?;
		let total = Some(bytes.len() as u64);
		for chunk in bytes.chunks(256 * 1024) {
			file.write_all(chunk).await.map_err(|e| e.to_string())?;
			done += chunk.len() as u64;
			let _ = on.send(Progress::Download { done, total });
			tokio::time::sleep(std::time::Duration::from_millis(15)).await;
		}
	}
	file.flush().await.map_err(|e| e.to_string())?;
	if done < 100_000 {
		return Err("download too small".into());
	}
	Ok(())
}

#[tauri::command]
async fn install(icon: String, on: Channel<Progress>) -> Result<(), String> {
	let (_, ico, png) = ICONS.iter().find(|(n, _, _)| *n == icon).copied().unwrap_or(ICONS[2]);
	let dir = install_dir();
	tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
	let part = dir.join("Spoje.exe.part");
	if let Err(e) = fetch(&part, &on).await {
		let _ = tokio::fs::remove_file(&part).await;
		return Err(e);
	}
	let _ = on.send(Progress::Install);
	let _ = quiet(Command::new("taskkill").args(["/IM", "Spoje.exe", "/F"])).status();
	tokio::time::sleep(std::time::Duration::from_millis(400)).await;
	let exe = dir.join("Spoje.exe");
	let mut moved = false;
	for _ in 0..10 {
		if tokio::fs::rename(&part, &exe).await.is_ok() || (tokio::fs::copy(&part, &exe).await.is_ok() && tokio::fs::remove_file(&part).await.is_ok()) {
			moved = true;
			break;
		}
		tokio::time::sleep(std::time::Duration::from_millis(300)).await;
	}
	if !moved {
		return Err("Spoje.exe is in use".into());
	}
	tokio::fs::write(dir.join("icon.ico"), ico).await.map_err(|e| e.to_string())?;
	tokio::fs::write(dir.join("icon.png"), png).await.map_err(|e| e.to_string())?;
	if let Ok(me) = std::env::current_exe() {
		let _ = tokio::fs::copy(&me, dir.join("uninstall.exe")).await;
	}
	let size_kb = tokio::fs::metadata(&exe).await.map(|m| m.len() / 1024).unwrap_or(0);
	let d2 = dir.clone();
	tokio::task::spawn_blocking(move || {
		make_shortcuts(&d2)?;
		register(&d2, env!("CARGO_PKG_VERSION"), size_kb);
		Ok::<(), String>(())
	})
	.await
	.map_err(|e| e.to_string())??;
	let _ = on.send(Progress::Finished);
	Ok(())
}

#[tauri::command]
fn status() -> Status {
	Status { installed: install_dir().join("Spoje.exe").exists(), version: env!("CARGO_PKG_VERSION").into() }
}

#[tauri::command]
fn launch(app: tauri::AppHandle) {
	let _ = Command::new(install_dir().join("Spoje.exe")).current_dir(install_dir()).spawn();
	app.exit(0);
}

fn uninstall() {
	let dir = install_dir();
	let _ = quiet(Command::new("taskkill").args(["/IM", "Spoje.exe", "/F"])).status();
	for link in shortcut_paths() {
		let _ = std::fs::remove_file(link);
	}
	reg(&["delete", UNINSTALL_KEY, "/f"]);
	let mut cmd = Command::new("cmd");
	#[cfg(windows)]
	{
		use std::os::windows::process::CommandExt;
		cmd.raw_arg(format!("/c ping -n 3 127.0.0.1 >nul & rmdir /s /q \"{}\"", dir.to_string_lossy()));
	}
	let _ = quiet(&mut cmd).current_dir(std::env::temp_dir()).spawn();
}

fn main() {
	if std::env::args().any(|a| a == "--uninstall") {
		uninstall();
		return;
	}
	tauri::Builder::default()
		.invoke_handler(tauri::generate_handler![install, status, launch])
		.run(tauri::generate_context!())
		.expect("setup failed to start");
}
