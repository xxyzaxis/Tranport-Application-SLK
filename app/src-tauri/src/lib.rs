#[cfg(windows)]
mod install;
mod update;
mod widgets;

use include_dir::{include_dir, Dir};
use std::sync::Arc;
use tauri::http::{Request, Response};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

static BUNDLE: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/bundle");

const RETIRE_SW: &str = "self.addEventListener('install', () => self.skipWaiting());\nself.addEventListener('activate', (e) => e.waitUntil((async () => {\n\tfor (const k of await caches.keys()) await caches.delete(k);\n\tawait self.registration.unregister();\n})()));\n";

const FIRST_RUN: &str = r#"<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Spoje</title><style>html,body{height:100%;margin:0;font:15px system-ui,sans-serif;background:#f4f5f7;color:#14161b}@media(prefers-color-scheme:dark){html,body{background:#000;color:#f2f2f5}}body{display:grid;place-items:center}main{display:grid;gap:14px;justify-items:center;width:220px}h1{margin:0;font-size:22px}.bar{width:100%;height:6px;border-radius:3px;background:rgba(127,127,127,.25);overflow:hidden}.bar i{display:block;height:100%;width:0;background:#1769e8;transition:width .2s}button{display:none;font:inherit;padding:8px 18px;border-radius:10px;border:0;background:#1769e8;color:#fff;cursor:pointer}</style></head><body><main><h1>Spoje</h1><div class="bar"><i id="f"></i></div><span id="p"></span><button id="r" type="button">&#x21bb;</button></main><script>const core=window.__TAURI__.core;async function go(){document.getElementById('r').style.display='none';const ch=new core.Channel();ch.onmessage=(m)=>{const p=m.Total?Math.round(m.Done/m.Total*100):0;document.getElementById('f').style.width=p+'%';document.getElementById('p').textContent=p+' %';};try{await core.invoke('update_web',{on:ch});location.reload();}catch(e){document.getElementById('p').textContent=String(e);document.getElementById('r').style.display='block';}}document.getElementById('r').onclick=go;go();</script></body></html>"#;

#[cfg(windows)]
static BAR_READY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

// The page draws the title bar on Windows. Until it says so the system's own one is used, and it
// comes back when a page never does, so the window can always be moved and closed.
#[tauri::command]
fn win_bar(window: tauri::WebviewWindow, action: String) -> bool {
	#[cfg(windows)]
	match action.as_str() {
		"on" => {
			BAR_READY.store(true, std::sync::atomic::Ordering::Relaxed);
			if window.is_decorated().unwrap_or(false) {
				let _ = window.set_decorations(false);
			}
			if let Ok(dir) = window.app_handle().path().app_data_dir() {
				let _ = std::fs::write(dir.join("titlebar"), "1");
			}
		}
		"drag" => {
			let _ = window.start_dragging();
		}
		"min" => {
			let _ = window.minimize();
		}
		"max" => {
			let _ = if window.is_maximized().unwrap_or(false) { window.unmaximize() } else { window.maximize() };
		}
		"close" => {
			let _ = window.close();
		}
		_ => {}
	}
	#[cfg(windows)]
	return window.is_maximized().unwrap_or(false);
	#[cfg(not(windows))]
	{
		let _ = (window, action);
		false
	}
}

#[tauri::command]
fn app_icon(window: tauri::WebviewWindow, png: Vec<u8>, save: bool) -> Result<(), String> {
	#[cfg(desktop)]
	window.set_icon(tauri::image::Image::from_bytes(&png).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
	#[cfg(windows)]
	if png.starts_with(b"\x89PNG") {
		let hwnd = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
		install::color_icon(&png, hwnd, save);
	}
	let _ = (window, png, save);
	Ok(())
}

fn collect(dir: &'static Dir<'static>, out: &mut update::Files) {
	for f in dir.files() {
		out.insert(f.path().to_string_lossy().replace('\\', "/"), Arc::new(f.contents().to_vec()));
	}
	for d in dir.dirs() {
		collect(d, out);
	}
}

fn mime(rel: &str) -> &'static str {
	match rel.rsplit('.').next().unwrap_or("") {
		"html" => "text/html; charset=utf-8",
		"js" | "mjs" => "text/javascript; charset=utf-8",
		"css" => "text/css; charset=utf-8",
		"json" => "application/json",
		"webmanifest" => "application/manifest+json",
		"wasm" => "application/wasm",
		"svg" => "image/svg+xml",
		"png" => "image/png",
		"ico" => "image/x-icon",
		"woff2" => "font/woff2",
		"txt" | "md" => "text/plain; charset=utf-8",
		_ => "application/octet-stream",
	}
}

fn reply(status: u16, kind: &str, body: Vec<u8>) -> Response<Vec<u8>> {
	Response::builder().status(status).header("content-type", kind).header("cache-control", "no-cache").body(body).unwrap()
}

async fn proxy(req: Request<Vec<u8>>, path: &str) -> Response<Vec<u8>> {
	let url = format!("{}{}", update::site().trim_end_matches('/'), path);
	let method = reqwest::Method::from_bytes(req.method().as_str().as_bytes()).unwrap_or(reqwest::Method::GET);
	let mut r = update::client().request(method, &url).timeout(std::time::Duration::from_secs(60));
	for name in ["content-type", "accept", "x-key", "x-claim"] {
		if let Some(v) = req.headers().get(name) {
			r = r.header(name, v.as_bytes());
		}
	}
	if !req.body().is_empty() {
		r = r.body(req.body().clone());
	}
	match r.send().await {
		Ok(res) => {
			let status = res.status().as_u16();
			let kind = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("application/octet-stream").to_string();
			let cache = res.headers().get("cache-control").and_then(|v| v.to_str().ok()).unwrap_or("no-cache").to_string();
			let age = res.headers().get("age").and_then(|v| v.to_str().ok()).unwrap_or("0").to_string();
			let body = res.bytes().await.map(|b| b.to_vec()).unwrap_or_default();
			Response::builder().status(status).header("content-type", kind).header("cache-control", cache).header("age", age).body(body).unwrap()
		}
		Err(e) => reply(502, "text/plain", e.to_string().into_bytes()),
	}
}

async fn handle(req: Request<Vec<u8>>) -> Response<Vec<u8>> {
	let path = req.uri().path_and_query().map(|p| p.as_str().to_string()).unwrap_or_else(|| "/".into());
	let clean = req.uri().path().trim_start_matches('/');
	let rel = if clean.is_empty() { "index.html".to_string() } else { percent_decode(clean) };
	if rel == "sw.js" {
		return reply(200, mime("x.js"), RETIRE_SW.as_bytes().to_vec());
	}
	if req.method() == "GET" {
		if let Some(bytes) = update::file(&rel) {
			return reply(200, mime(&rel), bytes.to_vec());
		}
		if rel == "index.html" && !update::ready() {
			return reply(200, mime("x.html"), FIRST_RUN.as_bytes().to_vec());
		}
	}
	proxy(req, &path).await
}

/// Keeps the window inside the usable part of the screen (without the taskbar), whatever the
/// resolution and scaling: on small screens it opens maximized, otherwise at most 1280 × 820 and
/// never larger than 92 % of the usable area, centred in it.
#[cfg(desktop)]
fn fit_to_screen(win: &tauri::WebviewWindow) {
	let Some(m) = win.current_monitor().ok().flatten().or_else(|| win.primary_monitor().ok().flatten()) else { return };
	let area = m.work_area();
	let scale = m.scale_factor().max(0.5);
	let (aw, ah) = (area.size.width as f64, area.size.height as f64);
	if aw <= 0.0 || ah <= 0.0 {
		return;
	}
	if aw / scale < 1100.0 || ah / scale < 720.0 {
		let _ = win.maximize();
		return;
	}
	let w = (1280.0 * scale).min(aw * 0.92);
	let h = (820.0 * scale).min(ah * 0.92);
	let x = area.position.x as f64 + (aw - w) / 2.0;
	let y = area.position.y as f64 + (ah - h) / 2.0;
	let _ = win.set_size(tauri::PhysicalSize::new(w.round() as u32, h.round() as u32));
	let _ = win.set_position(tauri::PhysicalPosition::new(x.round() as i32, y.round() as i32));
}

fn percent_decode(s: &str) -> String {
	let b = s.as_bytes();
	let mut out = Vec::with_capacity(b.len());
	let mut i = 0;
	while i < b.len() {
		if b[i] == b'%' && i + 2 < b.len() {
			if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
				out.push(v);
				i += 3;
				continue;
			}
		}
		out.push(b[i]);
		i += 1;
	}
	String::from_utf8_lossy(&out).into_owned()
}

fn dir_size(dir: &std::path::Path) -> u64 {
	std::fs::read_dir(dir).map(|it| it.flatten().map(|e| match e.metadata() {
		Ok(m) if m.is_dir() => dir_size(&e.path()),
		Ok(m) => m.len(),
		Err(_) => 0,
	}).sum()).unwrap_or(0)
}

// The web view keeps compiled code of every engine version it ever ran, so it only grows: hundreds of
// megabytes after a few months of updates. It is only a cache; above 96 MB it is emptied before the
// window opens and filled again with what is in use now. Folders of older builds of the app go too.
#[cfg(windows)]
fn tidy(app: &tauri::App) {
	let Ok(local) = app.path().app_local_data_dir() else { return };
	let code = local.join("EBWebView").join("Default").join("Code Cache");
	if dir_size(&code) > 96 * 1024 * 1024 {
		let _ = std::fs::remove_dir_all(&code);
	}
	let old = |dir: Option<&std::path::Path>| dir.map(|d| d.join("sk.spoje.app")).filter(|d| d.is_dir()).map(std::fs::remove_dir_all);
	old(local.parent());
	if let Ok(roaming) = app.path().app_data_dir() {
		old(roaming.parent());
	}
	// What the installer's window left behind, once it has not run for an hour.
	if let Some(setup) = local.parent().map(|d| d.join("sk.spoje.setup")) {
		let idle = std::fs::metadata(&setup).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|e| e.as_secs() > 3600);
		if idle {
			let _ = std::fs::remove_dir_all(&setup);
		}
	}
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
	#[cfg(windows)]
	if install::run_first() {
		return;
	}
	tauri::Builder::default()
		.plugin(tauri_plugin_opener::init())
		.invoke_handler(tauri::generate_handler![update::update_check, update::update_web, update::update_activate, update::update_engine, update::update_restart, widgets::widget_list, widgets::widget_save, widgets::widget_pending, widgets::widget_refresh, app_icon, win_bar])
		.register_asynchronous_uri_scheme_protocol("spoje", move |_ctx, request, responder| {
			tauri::async_runtime::spawn(async move {
				responder.respond(handle(request).await);
			});
		})
		.setup(move |app| {
			#[cfg(windows)]
			tidy(app);
			let data_dir = app.path().app_data_dir()?;
			std::fs::create_dir_all(&data_dir)?;
			let mut files = update::Files::new();
			collect(&BUNDLE, &mut files);
			update::init(files, &data_dir);
			widgets::init(&data_dir);
			let url = if cfg!(any(windows, target_os = "android")) { "http://spoje.localhost/" } else { "spoje://localhost/" };
			let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::CustomProtocol(url.parse().expect("url")));
			#[cfg(desktop)]
			let builder = builder.title("Spoje").inner_size(1280.0, 820.0).min_inner_size(360.0, 480.0).center();
			#[cfg(desktop)]
			let builder = match std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("icon.png"))).filter(|p| p.exists()).and_then(|p| tauri::image::Image::from_path(p).ok()) {
				Some(img) => builder.icon(img)?,
				None => builder,
			};
			#[cfg(windows)]
			let own_bar = data_dir.join("titlebar").exists();
			#[cfg(windows)]
			let builder = builder.decorations(!own_bar).shadow(true).initialization_script("window.__SPOJE_BAR__ = true;");
			let _window = builder.build()?;
			#[cfg(windows)]
			if own_bar {
				let w = _window.clone();
				std::thread::spawn(move || {
					std::thread::sleep(std::time::Duration::from_secs(15));
					if !BAR_READY.load(std::sync::atomic::Ordering::Relaxed) {
						let _ = w.set_decorations(true);
					}
				});
			}
			#[cfg(desktop)]
			fit_to_screen(&_window);
			Ok(())
		})
		.run(tauri::generate_context!())
		.expect("error while running Spoje");
}
