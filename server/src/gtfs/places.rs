//! Positions of Slovak towns and villages, to place a stop that an operator publishes without
//! coordinates at least in the right municipality. Operators shorten names ("B.Bystrica",
//! "Nové Mesto n.V."), so a word that ends with a dot matches any word it starts.

use crate::util::text::normalize;
use std::sync::OnceLock;

const DATA: &str = include_str!("places_sk.tsv");

struct Place {
	words: Vec<String>,
	lat: f64,
	lon: f64,
}

fn places() -> &'static [Place] {
	static P: OnceLock<Vec<Place>> = OnceLock::new();
	P.get_or_init(|| {
		DATA.lines()
			.filter(|l| !l.starts_with('#'))
			.filter_map(|l| {
				let mut it = l.split('\t');
				let (name, lat, lon) = (it.next()?, it.next()?.parse().ok()?, it.next()?.parse().ok()?);
				Some(Place { words: normalize(name).split(' ').filter(|w| !w.is_empty()).map(String::from).collect(), lat, lon })
			})
			.collect()
	})
}

/// The words of a name, each with whether it was shortened ("n." for "nad").
fn words(name: &str) -> Vec<(String, bool)> {
	let spaced = name.replace('.', ". ");
	spaced
		.split(|c: char| c.is_whitespace() || c == '-')
		.filter_map(|raw| {
			let w = normalize(raw);
			(!w.is_empty() && !w.contains(' ')).then(|| (w, raw.ends_with('.')))
		})
		.collect()
}

fn matches(want: &[(String, bool)], place: &Place) -> bool {
	want.len() == place.words.len() && want.iter().zip(&place.words).all(|((w, short), p)| if *short { p.starts_with(w.as_str()) } else { p == w })
}

/// The municipality a stop name starts with ("Town,Part,Stop", or the whole name), placed nearest
/// to `near` when several municipalities share the name.
pub fn locate(stop_name: &str, near: Option<(f64, f64)>) -> Option<(f64, f64)> {
	let town = stop_name.split(',').next()?.trim();
	let want = words(town);
	if want.is_empty() {
		return None;
	}
	let found: Vec<&Place> = places().iter().filter(|p| matches(&want, p)).collect();
	let dist = |p: &Place, (la, lo): (f64, f64)| (p.lat - la).powi(2) + ((p.lon - lo) * la.to_radians().cos()).powi(2);
	match (found.len(), near) {
		(0, _) => None,
		(1, _) => Some((found[0].lat, found[0].lon)),
		(_, Some(c)) => found.iter().min_by(|a, b| dist(a, c).total_cmp(&dist(b, c))).map(|p| (p.lat, p.lon)),
		_ => None,
	}
}

#[cfg(test)]
mod tests {
	use super::locate;

	#[test]
	fn shortened_names() {
		let bb = locate("B.Bystrica,Nám.H.Vajanského", None).unwrap();
		assert!((bb.0 - 48.735).abs() < 0.05 && (bb.1 - 19.145).abs() < 0.05);
		let nm = locate("Nové Mesto n.V.,,Hájovky", None).unwrap();
		assert!((nm.0 - 48.78).abs() < 0.05);
		assert!(locate("Košice,,AS", None).is_some());
		assert!(locate("Žiar n.Hronom,AS", None).is_some());
		assert!(locate("Nowhere At All,,x", None).is_none());
	}
}
