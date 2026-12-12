pub fn mode_of(t: i32) -> &'static str {
	match t {
		0 | 900..=999 => "tram",
		1 | 400..=499 => "metro",
		2 | 100..=199 => "train",
		11 | 800 => "trolleybus",
		4 | 1000..=1099 | 1200 => "ferry",
		6 | 7 | 1300 | 1400 => "cable",
		_ => "bus",
	}
}
