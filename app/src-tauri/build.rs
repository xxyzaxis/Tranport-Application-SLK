fn watch(dir: &std::path::Path) {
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
	watch(std::path::Path::new("../../web"));
	tauri_build::build()
}
