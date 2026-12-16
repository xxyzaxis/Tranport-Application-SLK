use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

static DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn init(data_dir: &Path) {
	let _ = DIR.set(data_dir.join("widgets"));
}

fn dir() -> Option<&'static PathBuf> {
	DIR.get()
}

fn read(name: &str) -> Option<Value> {
	serde_json::from_slice(&std::fs::read(dir()?.join(name)).ok()?).ok()
}

fn write(name: &str, value: &Value) -> Result<(), String> {
	let d = dir().ok_or("widgets")?;
	std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
	let tmp = d.join(format!("{name}.tmp"));
	std::fs::write(&tmp, serde_json::to_vec(value).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
	std::fs::rename(&tmp, d.join(name)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn widget_list() -> Value {
	let list = read("registry.json").and_then(|v| v.as_array().cloned()).unwrap_or_default();
	Value::Array(
		list.into_iter()
			.filter_map(|w| {
				let id = w["Id"].as_i64()?;
				let config = read(&format!("{id}.json")).map(|f| f["Config"].clone()).unwrap_or(Value::Null);
				Some(json!({ "Id": id, "Kind": w["Kind"], "Config": config }))
			})
			.collect(),
	)
}

#[tauri::command]
pub fn widget_save(id: i64, config: Value, data: Value, days: Option<Value>) -> Result<(), String> {
	if let (Some(Value::Object(list)), Some(d)) = (&days, dir()) {
		let own = format!("{id}.day-");
		for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
			if e.file_name().to_string_lossy().starts_with(&own) {
				let _ = std::fs::remove_file(e.path());
			}
		}
		for (day, v) in list.iter().filter(|(k, _)| k.len() == 8 && k.bytes().all(|b| b.is_ascii_digit())) {
			write(&format!("{own}{day}.json"), v)?;
		}
	}
	let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
	write(&format!("{id}.json"), &json!({ "Config": config, "Data": data, "SavedAt": now }))
}

#[tauri::command]
pub fn widget_pending() -> Value {
	let Some(d) = dir() else { return Value::Null };
	let path = d.join("pending.json");
	let v = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
	let _ = std::fs::remove_file(path);
	v
}

#[tauri::command]
pub fn widget_refresh() {
	#[cfg(target_os = "android")]
	android::refresh();
}

#[cfg(target_os = "android")]
mod android {
	use jni::objects::{JClass, JObject, JValue};

	pub fn refresh() {
		let ctx = ndk_context::android_context();
		let Ok(vm) = (unsafe { jni::JavaVM::from_raw(ctx.vm().cast()) }) else { return };
		let Ok(mut env) = vm.attach_current_thread() else { return };
		let context = unsafe { JObject::from_raw(ctx.context().cast()) };
		let run = |env: &mut jni::JNIEnv| -> jni::errors::Result<()> {
			let loader = env.call_method(&context, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?.l()?;
			let name = env.new_string("sk.spoje.transit.SpojeWidgets")?;
			let cls = env.call_method(&loader, "loadClass", "(Ljava/lang/String;)Ljava/lang/Class;", &[JValue::Object(&name)])?.l()?;
			env.call_static_method(JClass::from(cls), "refreshAll", "(Landroid/content/Context;)V", &[JValue::Object(&context)])?;
			Ok(())
		};
		if run(&mut *env).is_err() {
			let _ = env.exception_clear();
		}
	}
}
