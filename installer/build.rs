fn main() {
	println!("cargo:rerun-if-env-changed=SPOJE_APP_EXE");
	println!("cargo::rustc-check-cfg=cfg(embedded)");
	if let Ok(path) = std::env::var("SPOJE_APP_EXE") {
		if !path.is_empty() {
			println!("cargo:rerun-if-changed={path}");
			let out = std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("app.exe");
			std::fs::copy(&path, &out).expect("SPOJE_APP_EXE not found");
			println!("cargo:rustc-cfg=embedded");
		}
	}
	tauri_build::build()
}
