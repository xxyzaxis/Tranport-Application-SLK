use std::path::PathBuf;
use std::sync::OnceLock;

#[derive(Debug, Clone)]
pub struct Config {
	pub port: u16,
	pub host: String,
	pub data_dir: PathBuf,
	pub web_dir: PathBuf,
	pub user_agent: String,
	pub static_refresh_sec: u64,
	pub provider_idle_sec: u64,
	pub realtime_idle_sec: u64,
	pub clock_offset_sec: i64,
	pub vapid_subject: String,
	pub map_style_light: String,
	pub map_style_dark: String,
}

static CONFIG: OnceLock<Config> = OnceLock::new();

fn env_or(name: &str, fallback: &str) -> String {
	std::env::var(name).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| fallback.to_string())
}

fn env_num<T: std::str::FromStr>(name: &str, fallback: T) -> T {
	std::env::var(name).ok().and_then(|v| v.trim().parse().ok()).unwrap_or(fallback)
}

fn root() -> PathBuf {
	let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
	for dir in cwd.ancestors() {
		if dir.join("web").join("index.html").exists() {
			return dir.to_path_buf();
		}
	}
	if let Ok(exe) = std::env::current_exe() {
		for dir in exe.ancestors() {
			if dir.join("web").join("index.html").exists() {
				return dir.to_path_buf();
			}
		}
	}
	cwd
}

impl Config {
	pub fn from_env() -> Config {
		let root = root();
		Config {
			port: env_num("PORT", 8080),
			host: env_or("HOST", "0.0.0.0"),
			data_dir: std::env::var("DATA_DIR").ok().filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| root.join("data")),
			web_dir: std::env::var("WEB_DIR").ok().filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| root.join("web")),
			user_agent: env_or("USER_AGENT", "slovak-transit/2.0 (+self-hosted)"),
			static_refresh_sec: env_num("STATIC_REFRESH_SEC", 6 * 3600),
			provider_idle_sec: env_num("PROVIDER_IDLE_SEC", 1800),
			realtime_idle_sec: env_num("REALTIME_IDLE_SEC", 90),
			clock_offset_sec: env_num("CLOCK_OFFSET_SEC", 0),
			vapid_subject: env_or("VAPID_SUBJECT", "mailto:admin@localhost"),
			map_style_light: env_or("MAP_STYLE_LIGHT", "https://tiles.openfreemap.org/styles/positron"),
			map_style_dark: env_or("MAP_STYLE_DARK", "https://tiles.openfreemap.org/styles/dark"),
		}
	}
}

pub fn config() -> &'static Config {
	CONFIG.get_or_init(Config::from_env)
}

pub fn set_config(c: Config) {
	let _ = CONFIG.set(c);
}
