use std::collections::HashMap;

pub fn distance(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
	let r = std::f64::consts::PI / 180.0;
	let x = (lon2 - lon1) * r * (((lat1 + lat2) / 2.0) * r).cos();
	let y = (lat2 - lat1) * r;
	(x * x + y * y).sqrt() * 6371000.0
}

pub struct GridIndex {
	cell: f64,
	cells: HashMap<i64, Vec<u32>>,
}

impl GridIndex {
	pub fn new(lat: &[f64], lon: &[f64]) -> GridIndex {
		let mut g = GridIndex { cell: 0.01, cells: HashMap::new() };
		for i in 0..lat.len() {
			if lat[i].abs() < 2.0 && lon[i].abs() < 2.0 {
				continue;
			}
			let k = g.key(lat[i], lon[i]);
			g.cells.entry(k).or_default().push(i as u32);
		}
		g
	}

	fn key(&self, lat: f64, lon: f64) -> i64 {
		self.key_ab((lat / self.cell).floor() as i64, (lon / self.cell).floor() as i64)
	}

	fn key_ab(&self, a: i64, b: i64) -> i64 {
		a * 100000 + b
	}

	pub fn within(&self, lat: &[f64], lon: &[f64], la: f64, lo: f64, radius: f64, limit: usize) -> Vec<(u32, f64)> {
		let d_lat = radius / 111320.0;
		let d_lon = radius / (111320.0 * (la * std::f64::consts::PI / 180.0).cos());
		let mut out = Vec::new();
		let a0 = ((la - d_lat) / self.cell).floor() as i64;
		let a1 = ((la + d_lat) / self.cell).floor() as i64;
		let b0 = ((lo - d_lon) / self.cell).floor() as i64;
		let b1 = ((lo + d_lon) / self.cell).floor() as i64;
		for a in a0..=a1 {
			for b in b0..=b1 {
				if let Some(list) = self.cells.get(&self.key_ab(a, b)) {
					for &i in list {
						let d = distance(la, lo, lat[i as usize], lon[i as usize]);
						if d <= radius {
							out.push((i, d));
						}
					}
				}
			}
		}
		out.sort_by(|x, y| x.1.total_cmp(&y.1));
		out.truncate(limit);
		out
	}

	pub fn in_box(&self, lat: &[f64], lon: &[f64], south: f64, west: f64, north: f64, east: f64, limit: usize) -> Vec<u32> {
		let mut out = Vec::new();
		let a0 = (south / self.cell).floor() as i64;
		let a1 = (north / self.cell).floor() as i64;
		let b0 = (west / self.cell).floor() as i64;
		let b1 = (east / self.cell).floor() as i64;
		if (a1 - a0 + 1) * (b1 - b0 + 1) > 40000 {
			return out;
		}
		for a in a0..=a1 {
			for b in b0..=b1 {
				if let Some(list) = self.cells.get(&self.key_ab(a, b)) {
					for &i in list {
						let (la, lo) = (lat[i as usize], lon[i as usize]);
						if la >= south && la <= north && lo >= west && lo <= east {
							out.push(i);
							if out.len() >= limit {
								return out;
							}
						}
					}
				}
			}
		}
		out
	}
}
