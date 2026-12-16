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
	let ico_path = store_icon(dir, ico, png, ICON_SET);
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

const ICON_SET: &str = "5";

#[link(name = "user32")]
extern "system" {
	fn LoadImageW(inst: isize, name: *const u16, kind: u32, w: i32, h: i32, flags: u32) -> isize;
	fn SendMessageW(hwnd: isize, msg: u32, w: usize, l: isize) -> isize;
}

#[link(name = "shell32")]
extern "system" {
	fn SHChangeNotify(event: i32, flags: u32, a: *const u8, b: *const u8);
}

// Windows remembers an icon by its file name, so every new icon gets a new one.
fn store_icon(dir: &Path, ico: &[u8], png: &[u8], set: &str) -> PathBuf {
	let hash = ico.iter().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ *b as u64).wrapping_mul(0x0000_0100_0000_01b3));
	let path = dir.join(format!("icon-{hash:016x}.ico"));
	if let Ok(list) = std::fs::read_dir(dir) {
		for e in list.flatten() {
			let name = e.file_name().to_string_lossy().to_lowercase();
			if name.starts_with("icon") && name.ends_with(".ico") && e.path() != path {
				let _ = std::fs::remove_file(e.path());
			}
		}
	}
	let _ = std::fs::write(&path, ico);
	let _ = std::fs::write(dir.join("icon.png"), png);
	let _ = std::fs::write(dir.join("icon.set"), set);
	path
}

fn use_icon(path: &Path) {
	let mut script = String::new();
	for link in shortcuts().iter().filter(|l| l.exists()) {
		script.push_str(&format!("$s=(New-Object -ComObject WScript.Shell).CreateShortcut({});$s.IconLocation={};$s.Save();", ps_quote(link), ps_quote(path)));
	}
	let _ = quiet(Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &script])).status();
	reg(&["add", UNINSTALL_KEY, "/v", "DisplayIcon", "/t", "REG_SZ", "/d", &path.to_string_lossy(), "/f"]);
	unsafe { SHChangeNotify(0x0800_0000, 0, std::ptr::null(), std::ptr::null()) };
}

// A 256 px PNG is a valid entry of an ICO file.
fn ico_of(png: &[u8]) -> Vec<u8> {
	let mut ico = vec![0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 32, 0];
	ico.extend((png.len() as u32).to_le_bytes());
	ico.extend(22u32.to_le_bytes());
	ico.extend(png);
	ico
}

fn refresh_icon(dir: &Path) {
	let set = std::fs::read_to_string(dir.join("icon.set")).unwrap_or_default();
	if set == ICON_SET || set == "color5" {
		return;
	}
	let mine = if set == "color" { std::fs::read(dir.join("icon.png")).ok() } else { None };
	let path = match mine {
		Some(png) => store_icon(dir, &ico_of(&png), &png, "color5"),
		None => {
			let (ico, png) = if dark_theme() { (DARK_ICO, DARK_PNG) } else { (LIGHT_ICO, LIGHT_PNG) };
			store_icon(dir, ico, png, ICON_SET)
		}
	};
	std::thread::spawn(move || use_icon(&path));
}

// The app color changed: the window, the taskbar and the installed app's shortcuts get a matching icon.
pub fn color_icon(png: &[u8], hwnd: isize, save: bool) {
	let dir = install_dir();
	let installed = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)).is_some_and(|p| same(&p, &dir));
	let ico = ico_of(png);
	let path = if installed { store_icon(&dir, &ico, png, "color5") } else { std::env::temp_dir().join("spoje-icon.ico") };
	if !installed {
		let _ = std::fs::write(&path, &ico);
	}
	let wide: Vec<u16> = path.to_string_lossy().encode_utf16().chain([0]).collect();
	unsafe {
		let big = LoadImageW(0, wide.as_ptr(), 1, 256, 256, 0x10);
		if big != 0 {
			SendMessageW(hwnd, 0x80, 1, big);
		}
	}
	if installed && save {
		std::thread::spawn(move || use_icon(&path));
	}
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
