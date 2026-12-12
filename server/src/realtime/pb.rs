pub struct Reader<'a> {
	buf: &'a [u8],
	pos: usize,
}

impl<'a> Reader<'a> {
	pub fn new(buf: &'a [u8]) -> Reader<'a> {
		Reader { buf, pos: 0 }
	}

	pub fn varint(&mut self) -> Option<u64> {
		let mut result = 0u64;
		let mut shift = 0u32;
		loop {
			let b = *self.buf.get(self.pos)?;
			self.pos += 1;
			if shift < 64 {
				result |= ((b & 0x7f) as u64) << shift;
			}
			if b & 0x80 == 0 {
				return Some(result);
			}
			shift += 7;
			if shift > 70 {
				return None;
			}
		}
	}

	pub fn int(&mut self) -> Option<i64> {
		self.varint().map(|v| v as i64)
	}

	pub fn int32(&mut self) -> Option<i64> {
		self.varint().map(|v| v as u32 as i32 as i64)
	}

	pub fn float(&mut self) -> Option<f32> {
		let b = self.buf.get(self.pos..self.pos + 4)?;
		self.pos += 4;
		Some(f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
	}

	pub fn bytes(&mut self) -> Option<&'a [u8]> {
		let len = self.varint()? as usize;
		let end = self.pos.checked_add(len)?;
		let b = self.buf.get(self.pos..end)?;
		self.pos = end;
		Some(b)
	}

	pub fn sub(&mut self) -> Option<Reader<'a>> {
		self.bytes().map(Reader::new)
	}

	pub fn string(&mut self) -> Option<String> {
		self.bytes().map(|b| String::from_utf8_lossy(b).into_owned())
	}

	pub fn skip(&mut self, wire: u64) -> Option<()> {
		match wire {
			0 => {
				self.varint()?;
			}
			1 => self.pos += 8,
			2 => {
				self.bytes()?;
			}
			5 => self.pos += 4,
			_ => return None,
		}
		if self.pos > self.buf.len() {
			return None;
		}
		Some(())
	}

	pub fn next_field(&mut self) -> Option<(u64, u64)> {
		if self.pos >= self.buf.len() {
			return None;
		}
		let tag = self.varint()?;
		Some((tag >> 3, tag & 7))
	}
}

#[derive(Default)]
pub struct Writer {
	pub out: Vec<u8>,
}

impl Writer {
	pub fn new() -> Writer {
		Writer::default()
	}

	fn raw_varint(&mut self, mut v: u64) {
		loop {
			let mut b = (v & 0x7f) as u8;
			v >>= 7;
			if v > 0 {
				b |= 0x80;
			}
			self.out.push(b);
			if v == 0 {
				break;
			}
		}
	}

	fn tag(&mut self, field: u64, wire: u64) {
		self.raw_varint(field << 3 | wire);
	}

	pub fn int(mut self, field: u64, v: i64) -> Writer {
		self.tag(field, 0);
		self.raw_varint(v as u64);
		self
	}

	pub fn float(mut self, field: u64, v: f32) -> Writer {
		self.tag(field, 5);
		self.out.extend_from_slice(&v.to_le_bytes());
		self
	}

	pub fn str(mut self, field: u64, s: &str) -> Writer {
		self.tag(field, 2);
		self.raw_varint(s.len() as u64);
		self.out.extend_from_slice(s.as_bytes());
		self
	}

	pub fn msg(mut self, field: u64, w: Writer) -> Writer {
		self.tag(field, 2);
		self.raw_varint(w.out.len() as u64);
		self.out.extend_from_slice(&w.out);
		self
	}

	pub fn finish(self) -> Vec<u8> {
		self.out
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn varints_round_trip() {
		for v in [0i64, 1, 127, 128, 300, -1, -60, -86400, 1797090713, 1 << 40] {
			let b = Writer::new().int(1, v).finish();
			let mut r = Reader::new(&b);
			r.next_field();
			let got = if (-(1i64 << 31)..(1i64 << 31)).contains(&v) { r.int32().unwrap() } else { r.int().unwrap() };
			assert_eq!(got, v);
		}
	}
}
