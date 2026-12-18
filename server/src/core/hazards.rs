use serde_json::Value;
use std::sync::Mutex;

/// A traffic event (closure, accident, works…) as lines on the map, in latitude and longitude.
pub struct Hazard {
	pub title: String,
	pub lines: Vec<Vec<(f64, f64)>>,
}

static HAZARDS: Mutex<(u64, Vec<Hazard>)> = Mutex::new((0, Vec::new()));

/// Replaces the known traffic events with the ones the app received: {"Events":[{Title, Type, Points, Lines, Areas}]},
/// coordinates as [longitude, latitude].
pub fn set_hazards(json: &str) {
	let v: Value = serde_json::from_str(json).unwrap_or(Value::Null);
	let pt = |p: &Value| Some((p.get(1)?.as_f64()?, p.get(0)?.as_f64()?));
	let mut list = vec![];
	for e in v["Events"].as_array().into_iter().flatten() {
		let mut lines: Vec<Vec<(f64, f64)>> = vec![];
		for p in e["Points"].as_array().into_iter().flatten().filter_map(pt) {
			lines.push(vec![p]);
		}
		for key in ["Lines", "Areas"] {
			for l in e[key].as_array().into_iter().flatten() {
				let line: Vec<(f64, f64)> = l.as_array().into_iter().flatten().filter_map(pt).collect();
				if !line.is_empty() {
					lines.push(line);
				}
			}
		}
		if lines.is_empty() {
			continue;
		}
		let title = e["Title"].as_str().filter(|s| !s.is_empty()).or_else(|| e["Type"].as_str()).unwrap_or("").to_string();
		list.push(Hazard { title, lines });
	}
	let mut g = HAZARDS.lock().unwrap();
	g.0 += 1;
	g.1 = list;
}

pub fn revision() -> u64 {
	HAZARDS.lock().unwrap().0
}

const NEAR: f64 = 60.0;

fn meters(a: (f64, f64), b: (f64, f64)) -> (f64, f64) {
	let k = (a.0.to_radians()).cos();
	((b.1 - a.1) * 111_320.0 * k, (b.0 - a.0) * 111_320.0)
}

fn to_segment(p: (f64, f64), a: (f64, f64), b: (f64, f64)) -> f64 {
	let (ax, ay) = meters(p, a);
	let (bx, by) = meters(p, b);
	let (dx, dy) = (bx - ax, by - ay);
	let len = dx * dx + dy * dy;
	let t = if len > 0.0 { (-(ax * dx + ay * dy) / len).clamp(0.0, 1.0) } else { 0.0 };
	(ax + t * dx).hypot(ay + t * dy)
}

fn segments(line: &[(f64, f64)]) -> Vec<((f64, f64), (f64, f64))> {
	if line.len() == 1 {
		return vec![(line[0], line[0])];
	}
	line.windows(2).map(|w| (w[0], w[1])).collect()
}

/// The first traffic event within 60 m of a way (latitude, longitude points), if any.
pub fn on_way(way: &[[f64; 2]]) -> Option<String> {
	let g = HAZARDS.lock().unwrap();
	if g.1.is_empty() || way.is_empty() {
		return None;
	}
	let way: Vec<(f64, f64)> = way.iter().map(|p| (p[0], p[1])).collect();
	let path = segments(&way);
	for h in &g.1 {
		for line in &h.lines {
			let close = line.iter().any(|&p| path.iter().any(|&(a, b)| to_segment(p, a, b) <= NEAR)) || segments(line).iter().any(|&(a, b)| way.iter().any(|&p| to_segment(p, a, b) <= NEAR));
			if close {
				return Some(h.title.clone());
			}
		}
	}
	None
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn finds_events_anywhere_on_the_way() {
		set_hazards(r#"{"Events":[{"Title":"Closed bridge","Points":[[18.7500,49.2300]],"Lines":[],"Areas":[]}]}"#);
		let way = [[49.2200, 18.7400], [49.2300, 18.7495], [49.2400, 18.7600]];
		assert_eq!(on_way(&way).as_deref(), Some("Closed bridge"), "the event lies by the middle of the way, past where someone waits");
		assert_eq!(on_way(&[[49.20, 18.70], [49.21, 18.71]]), None);
		set_hazards(r#"{"Events":[{"Title":"Works","Points":[],"Lines":[[[18.7395,49.2210],[18.7405,49.2210]]],"Areas":[]}]}"#);
		assert_eq!(on_way(&way).as_deref(), Some("Works"), "a line of works crossing the way");
		set_hazards(r#"{"Events":[]}"#);
		assert_eq!(on_way(&way), None);
	}
}
