use csv::{ByteRecord, ReaderBuilder, Trim};

pub struct Row<'a> {
	rec: &'a ByteRecord,
}

impl<'a> Row<'a> {
	pub fn get(&self, col: Option<usize>) -> &'a str {
		match col.and_then(|c| self.rec.get(c)) {
			Some(b) => std::str::from_utf8(b).unwrap_or(""),
			None => "",
		}
	}
}

pub struct Columns {
	header: Vec<String>,
}

impl Columns {
	pub fn col(&self, name: &str) -> Option<usize> {
		self.header.iter().position(|h| h == name)
	}
}

pub fn read_table<F>(bytes: &[u8], mut on_row: F) -> Option<Columns>
where
	F: FnMut(&Columns, &Row),
{
	let data = if bytes.starts_with(&[0xef, 0xbb, 0xbf]) { &bytes[3..] } else { bytes };
	let mut rdr = ReaderBuilder::new().has_headers(true).flexible(true).trim(Trim::None).from_reader(data);
	let header = rdr.byte_headers().ok()?.iter().map(|h| String::from_utf8_lossy(h).trim().trim_start_matches('\u{feff}').to_string()).collect();
	let cols = Columns { header };
	let mut rec = ByteRecord::new();
	loop {
		match rdr.read_byte_record(&mut rec) {
			Ok(true) => {
				if rec.len() == 1 && rec.get(0).map(|f| f.is_empty()).unwrap_or(true) {
					continue;
				}
				on_row(&cols, &Row { rec: &rec });
			}
			Ok(false) => break,
			Err(_) => continue,
		}
	}
	Some(cols)
}

#[cfg(test)]
mod tests {
	use super::read_table;

	#[test]
	fn handles_bom_quotes_crlf() {
		let mut rows = Vec::new();
		let cols = read_table("\u{feff}a,b\r\n\"x, y\",\"say \"\"hi\"\"\"\r\n1,2\r\n".as_bytes(), |c, r| {
			rows.push((r.get(c.col("a")).to_string(), r.get(c.col("b")).to_string()));
		})
		.unwrap();
		assert_eq!(cols.col("a"), Some(0));
		assert_eq!(rows, vec![("x, y".to_string(), "say \"hi\"".to_string()), ("1".to_string(), "2".to_string())]);
	}
}
