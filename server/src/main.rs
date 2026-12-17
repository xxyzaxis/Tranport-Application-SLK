use std::sync::Arc;
use transit::config::config;
use transit::core::registry::Registry;
use transit::http::routes::AppState;
use transit::http::server::serve;
use transit::push::PushService;
use transit::util::time::set_clock_offset;

#[tokio::main]
async fn main() {
	let cfg = config();
	set_clock_offset(cfg.clock_offset_sec);
	let registry = Arc::new(Registry::new());
	if std::env::args().any(|a| a == "--prefetch") {
		// Operators named after --prefetch, or all of them.
		let only: Vec<String> = std::env::args().skip_while(|a| a != "--prefetch").skip(1).collect();
		let mut failed = 0;
		for p in registry.providers.iter().filter(|p| p.has_static() && (only.is_empty() || only.iter().any(|o| o == p.id()))) {
			match p.ensure().await {
				Ok(_) => println!("[prefetch] {} ok", p.id()),
				Err(e) => {
					failed += 1;
					eprintln!("[prefetch] {}: {e}", p.id());
				}
			}
		}
		std::process::exit(if failed == registry.providers.iter().filter(|p| p.has_static()).count() { 1 } else { 0 });
	}
	let push = match PushService::init(registry.clone()).await {
		Ok(p) => Some(p),
		Err(e) => {
			eprintln!("[main] push disabled: {e}");
			None
		}
	};
	let sweeper = registry.clone();
	tokio::spawn(async move {
		let mut iv = tokio::time::interval(std::time::Duration::from_secs(60));
		loop {
			iv.tick().await;
			sweeper.sweep();
		}
	});
	for id in std::env::var("PRELOAD").unwrap_or_default().split(',').map(str::trim).filter(|s| !s.is_empty()) {
		if let Some(p) = registry.get(id) {
			let id = id.to_string();
			tokio::spawn(async move {
				if let Err(e) = p.ensure().await {
					eprintln!("[main] preload {id}: {e}");
				}
			});
		}
	}
	let (listener, app) = match serve(AppState { registry, push }, &cfg.host, cfg.port).await {
		Ok(v) => v,
		Err(e) => {
			eprintln!("[main] cannot listen on {}:{}: {e}", cfg.host, cfg.port);
			std::process::exit(1);
		}
	};
	println!("[main] listening on http://{}:{}", cfg.host, listener.local_addr().map(|a| a.port()).unwrap_or(cfg.port));
	let shutdown = async {
		let _ = tokio::signal::ctrl_c().await;
	};
	if let Err(e) = axum::serve(listener, app).with_graceful_shutdown(shutdown).await {
		eprintln!("[main] server error: {e}");
	}
}
