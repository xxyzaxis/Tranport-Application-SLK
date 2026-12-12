mod update;

use include_dir::{include_dir, Dir};
use std::collections::HashMap;
use std::sync::Arc;
use tauri::http::{Request, Response};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tower::ServiceExt;
use transit::config::{set_config, Config};
use transit::core::registry::Registry;
use transit::http::routes::AppState;
use transit::http::server::app;
use transit::util::time::set_clock_offset;

static WEB: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/../../web");

fn collect(dir: &'static Dir<'static>, out: &mut HashMap<String, Arc<Vec<u8>>>) {
	for f in dir.files() {
		out.insert(f.path().to_string_lossy().replace('\\', "/"), Arc::new(f.contents().to_vec()));
	}
	for d in dir.dirs() {
		collect(d, out);
	}
}

async fn handle(router: axum::Router, req: Request<Vec<u8>>) -> Response<Vec<u8>> {
	let (parts, body) = req.into_parts();
	let path = parts.uri.path_and_query().map(|p| p.as_str().to_string()).unwrap_or_else(|| "/".into());
	let mut builder = axum::http::Request::builder().method(parts.method.as_str()).uri(path);
	for (k, v) in parts.headers.iter() {
		builder = builder.header(k.as_str(), v.as_bytes());
	}
	let Ok(request) = builder.body(axum::body::Body::from(body)) else {
		return Response::builder().status(400).body(Vec::new()).unwrap();
	};
	let res = match router.oneshot(request).await {
		Ok(r) => r,
		Err(never) => match never {},
	};
	let (parts, body) = res.into_parts();
	let bytes = axum::body::to_bytes(body, 64 * 1024 * 1024).await.map(|b| b.to_vec()).unwrap_or_default();
	let mut out = Response::builder().status(parts.status.as_u16());
	for (k, v) in parts.headers.iter() {
		if k.as_str().eq_ignore_ascii_case("content-length") {
			continue;
		}
		out = out.header(k.as_str(), v.as_bytes());
	}
	out.body(bytes).unwrap_or_else(|_| Response::builder().status(500).body(Vec::new()).unwrap())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
	let router: Arc<std::sync::OnceLock<axum::Router>> = Arc::new(std::sync::OnceLock::new());
	let r2 = router.clone();
	tauri::Builder::default()
		.plugin(tauri_plugin_opener::init())
		.invoke_handler(tauri::generate_handler![update::update_check, update::update_web, update::update_activate, update::update_engine, update::update_restart])
		.register_asynchronous_uri_scheme_protocol("spoje", move |_ctx, request, responder| {
			let router = r2.clone();
			tauri::async_runtime::spawn(async move {
				let res = match router.get() {
					Some(r) => handle(r.clone(), request).await,
					None => Response::builder().status(503).body(b"starting".to_vec()).unwrap(),
				};
				responder.respond(res);
			});
		})
		.setup(move |app| {
			let data_dir = app.path().app_data_dir()?;
			std::fs::create_dir_all(&data_dir)?;
			let mut files = HashMap::new();
			collect(&WEB, &mut files);
			update::init(files, &data_dir);
			let mut cfg = Config::from_env();
			cfg.data_dir = data_dir;
			cfg.web_dir = std::path::PathBuf::from("embedded");
			set_config(cfg);
			set_clock_offset(0);
			let registry = Arc::new(Registry::new());
			let sweeper = registry.clone();
			tauri::async_runtime::spawn(async move {
				let mut iv = tokio::time::interval(std::time::Duration::from_secs(60));
				loop {
					iv.tick().await;
					sweeper.sweep();
				}
			});
			let _ = router.set(app_router(registry));
			let url = if cfg!(any(windows, target_os = "android")) { "http://spoje.localhost/" } else { "spoje://localhost/" };
			let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::CustomProtocol(url.parse().expect("url")));
			#[cfg(desktop)]
			let builder = builder.title("Spoje").inner_size(1280.0, 820.0).min_inner_size(380.0, 600.0).center();
			#[cfg(desktop)]
			let builder = match std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("icon.png"))).filter(|p| p.exists()).and_then(|p| tauri::image::Image::from_path(p).ok()) {
				Some(img) => builder.icon(img)?,
				None => builder,
			};
			builder.build()?;
			Ok(())
		})
		.run(tauri::generate_context!())
		.expect("error while running Spoje");
}

fn app_router(registry: Arc<Registry>) -> axum::Router {
	app(AppState { registry, push: None })
}
