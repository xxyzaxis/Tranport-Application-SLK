use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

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

fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
	if let Ok(entries) = std::fs::read_dir(dir) {
		for e in entries.flatten() {
			let p = e.path();
			if p.is_dir() {
				rust_files(&p, out);
			} else if p.extension().is_some_and(|x| x == "rs") {
				out.push(p);
			}
		}
	}
}

fn engine_fingerprint(root: &Path) -> String {
	let mut files = vec![];
	for d in ["server/src", "app/src-tauri/src"] {
		rust_files(&root.join(d), &mut files);
	}
	let mut rel: Vec<(String, PathBuf)> = files.into_iter().map(|p| (p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/"), p)).collect();
	rel.sort_by(|a, b| a.0.cmp(&b.0));
	let mut h = Sha256::new();
	for (name, p) in rel {
		let text = std::fs::read_to_string(&p).unwrap_or_default().replace('\r', "");
		h.update(format!("{name}\n{text}\n").as_bytes());
	}
	h.finalize().iter().take(8).map(|b| format!("{b:02x}")).collect()
}

fn main() {
	let root = Path::new("../..");
	watch(&root.join("web"));
	watch(&root.join("server/src"));
	watch(&root.join("app/src-tauri/src"));
	println!("cargo:rustc-env=SPOJE_ENGINE={}", engine_fingerprint(root));
	tauri_build::build()
}
