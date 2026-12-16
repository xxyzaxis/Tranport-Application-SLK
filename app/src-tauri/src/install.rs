use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

const UNINSTALL_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Spoje";
const LIGHT_ICO: &[u8] = include_bytes!("../../../installer/icons/light.ico");
const LIGHT_PNG: &[u8] = include_bytes!("../../../installer/icons/light.png");
const DARK_ICO: &[u8] = include_bytes!("../../../installer/icons/dark.ico");
const DARK_PNG: &[u8] = include_bytes!("../../../installer/icons/dark.png");

fn quiet(cmd: &mut Command) -> &mut Command {
	cmd.creation_flags(0x0800_0000)
}

fn install_dir() -> PathBuf {
	PathBuf::from(std::env::var("LOCALAPPDATA").unwrap_or_else(|_| ".".into())).join("Programs").join("Spoje")
}

fn same(a: &Path, b: &Path) -> bool {
	a.to_string_lossy().to_lowercase().trim_end_matches('\\') == b.to_string_lossy().to_lowercase().trim_end_matches('\\')
}

fn ps_quote(p: &Path) -> String {
	format!("'{}'", p.to_string_lossy().replace('\'', "''"))
}

fn special_folder(name: &str) -> Option<PathBuf> {
	let out = quiet(Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &format!("[Environment]::GetFolderPath('{name}')")])).output().ok()?;
	let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
	(!s.is_empty()).then(|| PathBuf::from(s))
}

fn shortcuts() -> Vec<PathBuf> {
	["Programs", "Desktop"].iter().filter_map(|n| special_folder(n)).map(|d| d.join("Spoje.lnk")).collect()
}

fn dark_theme() -> bool {
	let out = quiet(Command::new("reg").args(["query", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "/v", "AppsUseLightTheme"])).output();
	out.map(|o| String::from_utf8_lossy(&o.stdout).contains("0x0")).unwrap_or(false)
}

fn reg(args: &[&str]) {
	let _ = quiet(Command::new("reg").args(args)).status();
}

fn stop_installed() {
	let me = std::process::id().to_string();
	let _ = quiet(Command::new("taskkill").args(["/F", "/IM", "Spoje.exe", "/FI", &format!("PID ne {me}")])).status();
}

fn install(from: &Path, dir: &Path) -> Result<PathBuf, String> {
	let dry = std::env::var_os("SPOJE_INSTALL_DRY").is_some();
	std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
	let exe = dir.join("Spoje.exe");
	if !dry {
		stop_installed();
	}
	let mut copied = false;
	for _ in 0..20 {
		if std::fs::copy(from, &exe).is_ok() {
			copied = true;
			break;
		}
		std::thread::sleep(std::time::Duration::from_millis(250));
	}
	if !copied {
		return Err("copy".into());
	}
	let _ = std::fs::remove_file(dir.join("uninstall.exe"));
	let (ico, png) = if dark_theme() { (DARK_ICO, DARK_PNG) } else { (LIGHT_ICO, LIGHT_PNG) };
	store_icon(dir, ico, png, ICON_SET);
	let ico_path = dir.join("icon.ico");
	if dry {
		return Ok(exe);
	}
	let mut script = String::new();
	for link in shortcuts() {
		script.push_str(&format!("$s=(New-Object -ComObject WScript.Shell).CreateShortcut({});$s.TargetPath={};$s.WorkingDirectory={};$s.IconLocation={};$s.Description='Spoje';$s.Save();", ps_quote(&link), ps_quote(&exe), ps_quote(dir), ps_quote(&ico_path)));
	}
	let _ = quiet(Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &script])).status();
	let size = std::fs::metadata(&exe).map(|m| m.len() / 1024).unwrap_or(0).to_string();
	let uninstall = format!("\"{}\" --uninstall", exe.to_string_lossy());
	let icon = ico_path.to_string_lossy().to_string();
	let dir_s = dir.to_string_lossy().to_string();
	for (name, kind, value) in [
		("DisplayName", "REG_SZ", "Spoje"),
		("DisplayVersion", "REG_SZ", env!("CARGO_PKG_VERSION")),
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
	Ok(exe)
}

fn uninstall() {
	let dir = install_dir();
	stop_installed();
	for link in shortcuts() {
		let _ = std::fs::remove_file(link);
	}
	reg(&["delete", UNINSTALL_KEY, "/f"]);
	let mut cmd = Command::new("cmd");
	cmd.raw_arg(format!("/c ping -n 3 127.0.0.1 >nul & rmdir /s /q \"{}\"", dir.to_string_lossy()));
	let _ = quiet(&mut cmd).current_dir(std::env::temp_dir()).spawn();
}

const ICON_SET: &str = "4";

fn store_icon(dir: &Path, ico: &[u8], png: &[u8], set: &str) {
	let _ = std::fs::write(dir.join("icon.ico"), ico);
	let _ = std::fs::write(dir.join("icon.png"), png);
	let _ = std::fs::write(dir.join("icon.set"), set);
}

fn refresh_icon(dir: &Path) {
	if std::fs::read_to_string(dir.join("icon.set")).is_ok_and(|s| s == ICON_SET || s == "color") {
		return;
	}
	let (ico, png) = if dark_theme() { (DARK_ICO, DARK_PNG) } else { (LIGHT_ICO, LIGHT_PNG) };
	store_icon(dir, ico, png, ICON_SET);
	let _ = quiet(Command::new("ie4uinit.exe").arg("-show")).spawn();
}

// Puts a 256 px PNG into an ICO file and uses it for the installed app's shortcuts.
pub fn color_icon(png: &[u8]) {
	let dir = install_dir();
	let here = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf));
	if !here.is_some_and(|p| same(&p, &dir)) {
		return;
	}
	let mut ico = vec![0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 32, 0];
	ico.extend((png.len() as u32).to_le_bytes());
	ico.extend(22u32.to_le_bytes());
	ico.extend(png);
	store_icon(&dir, &ico, png, "color");
	let _ = quiet(Command::new("ie4uinit.exe").arg("-show")).spawn();
}

pub fn run_first() -> bool {
	if std::env::args().any(|a| a == "--uninstall") {
		uninstall();
		return true;
	}
	if std::env::var_os("SPOJE_NO_INSTALL").is_some() || cfg!(debug_assertions) {
		return false;
	}
	let Ok(me) = std::env::current_exe() else { return false };
	let dir = install_dir();
	if me.parent().is_some_and(|p| same(p, &dir)) {
		refresh_icon(&dir);
		return false;
	}
	if me.to_string_lossy().to_lowercase().contains("\\target\\") {
		return false;
	}
	match install(&me, &dir) {
		Ok(exe) => Command::new(&exe).current_dir(&dir).spawn().is_ok(),
		Err(_) => false,
	}
}
