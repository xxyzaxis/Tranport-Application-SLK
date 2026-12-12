use unicode_normalization::char::is_combining_mark;
use unicode_normalization::UnicodeNormalization;

pub fn normalize(s: &str) -> String {
	let mut out = String::with_capacity(s.len());
	let mut space = false;
	for c in s.nfd() {
		if is_combining_mark(c) {
			continue;
		}
		let lower = c.to_ascii_lowercase();
		if lower.is_ascii_lowercase() || lower.is_ascii_digit() {
			if space && !out.is_empty() {
				out.push(' ');
			}
			space = false;
			out.push(lower);
		} else {
			let mut low = c.to_lowercase();
			if let (Some(l), None) = (low.next(), low.next()) {
				if l.is_ascii_lowercase() {
					if space && !out.is_empty() {
						out.push(' ');
					}
					space = false;
					out.push(l);
					continue;
				}
			}
			space = true;
		}
	}
	out
}

pub fn natural_cmp(a: &str, b: &str) -> std::cmp::Ordering {
	let (na, nb) = (normalize(a), normalize(b));
	let (mut x, mut y) = (na.as_bytes(), nb.as_bytes());
	loop {
		match (x.first(), y.first()) {
			(None, None) => return a.cmp(b),
			(None, _) => return std::cmp::Ordering::Less,
			(_, None) => return std::cmp::Ordering::Greater,
			(Some(c), Some(d)) if c.is_ascii_digit() && d.is_ascii_digit() => {
				let i = x.iter().take_while(|c| c.is_ascii_digit()).count();
				let j = y.iter().take_while(|c| c.is_ascii_digit()).count();
				let (p, q) = (std::str::from_utf8(&x[..i]).unwrap().trim_start_matches('0'), std::str::from_utf8(&y[..j]).unwrap().trim_start_matches('0'));
				let o = p.len().cmp(&q.len()).then_with(|| p.cmp(q));
				if o != std::cmp::Ordering::Equal {
					return o;
				}
				x = &x[i..];
				y = &y[j..];
			}
			(Some(c), Some(d)) => {
				if c != d {
					return c.cmp(d);
				}
				x = &x[1..];
				y = &y[1..];
			}
		}
	}
}

#[cfg(test)]
mod tests {
	use super::{natural_cmp, normalize};

	#[test]
	fn natural_order() {
		let mut v = vec!["10", "2", "N1", "1", "Ex 620", "Ex 525"];
		v.sort_by(|a, b| natural_cmp(a, b));
		assert_eq!(v, vec!["1", "2", "10", "Ex 525", "Ex 620", "N1"]);
	}

	#[test]
	fn strips_diacritics() {
		assert_eq!(normalize("Žilina, AS"), "zilina as");
		assert_eq!(normalize("  Nezbudská Lúčka-Strečno "), "nezbudska lucka strecno");
		assert_eq!(normalize("Os 7552"), "os 7552");
	}
}
