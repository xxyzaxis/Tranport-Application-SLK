use std::path::Path;

fn watch(dir: &Path) {
	println!("cargo:rerun-if-changed={}", dir.display());
	if let Ok(entries) = std::fs::read_dir(dir) {
		for e in entries.flatten() {
			let p = e.path();
			if p.is_dir() {
				watch(&p);
			} else {
				println!("cargo:rerun-if-changed={}", p.display());
			}
		}
	}
}

fn main() {
	let bundle = Path::new("bundle");
	let _ = std::fs::create_dir_all(bundle);
	watch(bundle);
	tauri_build::build()
}
