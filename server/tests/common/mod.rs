#![allow(dead_code)]

use std::io::Write;
use std::path::PathBuf;
use transit::realtime::pb::Writer;

pub const DAY: u32 = 20261214;

pub fn temp_dir(tag: &str) -> PathBuf {
	let d = std::env::temp_dir().join(format!("st-{tag}-{}-{}", std::process::id(), transit::util::time::now_ms()));
	std::fs::create_dir_all(&d).unwrap();
	d
}

pub fn init_config(tag: &str) -> PathBuf {
	let dir = temp_dir(tag);
	let mut c = transit::config::Config::from_env();
	c.data_dir = dir.join("data");
	transit::config::set_config(c);
	dir
}

pub fn build_feed(dir: &std::path::Path) -> (Vec<u8>, PathBuf) {
	let files: Vec<(&str, String)> = vec![
		("agency.txt", "agency_id,agency_name,agency_url,agency_timezone\na,Test,https://example.org,Europe/Bratislava\n".into()),
		("stops.txt", ["stop_id,stop_name,stop_lat,stop_lon,platform_code", "A,Alpha,49.2200,18.7400,", "B,Beta,49.2250,18.7500,", "C,\"Gamma, Station\",49.2300,18.7600,1", "C2,\"Gamma, Station\",49.2302,18.7603,2", "D,Delta,49.3000,18.9000,"].join("\r\n") + "\r\n"),
		("routes.txt", "\u{feff}route_id,agency_id,route_short_name,route_long_name,route_type,route_color\nR1,a,1,,3,FF0000\nR2,a,,,2,\n".into()),
		("calendar.txt", "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nS,1,1,1,1,1,1,1,20260101,20271231\n".into()),
		("calendar_dates.txt", "service_id,date,exception_type\nS,20261225,2\n".into()),
		("trips.txt", "route_id,service_id,trip_id,trip_headsign,trip_short_name\nR1,S,B1,Gamma,\nR1,S,B2,Gamma,\nR2,S,T1,Delta,Os 100\n".into()),
		(
			"stop_times.txt",
			["trip_id,arrival_time,departure_time,stop_id,stop_sequence", "B1,08:00:00,08:00:00,A,1", "B1,08:05:00,08:05:00,B,2", "B1,08:10:00,08:10:00,C,3", "B2,08:30:00,08:30:00,A,1", "B2,08:35:00,08:35:00,B,2", "B2,08:40:00,08:40:00,C,3", "T1,08:20:00,08:22:00,C2,1", "T1,08:50:00,08:50:00,D,2"].join("\n") + "\n",
		),
	];
	let mut buf = std::io::Cursor::new(Vec::new());
	{
		let mut z = zip::ZipWriter::new(&mut buf);
		let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
		for (name, body) in files {
			z.start_file(name, opts).unwrap();
			z.write_all(body.as_bytes()).unwrap();
		}
		z.finish().unwrap();
	}
	let bytes = buf.into_inner();
	let path = dir.join("feed.zip");
	std::fs::write(&path, &bytes).unwrap();
	(bytes, path)
}

pub struct StopDelay {
	pub seq: i64,
	pub delay: i64,
}

pub fn trip_update_feed(ts: i64, trip_id: &str, date: u32, stops: &[StopDelay], cancelled: bool, vehicle: Option<&str>) -> Vec<u8> {
	let mut trip = Writer::new().str(1, trip_id).str(3, &date.to_string());
	if cancelled {
		trip = trip.int(4, 3);
	}
	let mut tu = Writer::new().msg(1, trip);
	if let Some(v) = vehicle {
		tu = tu.msg(3, Writer::new().str(1, v));
	}
	for s in stops {
		tu = tu.msg(2, Writer::new().int(1, s.seq).msg(3, Writer::new().int(1, s.delay)));
	}
	let entity = Writer::new().str(1, &format!("e-{trip_id}")).msg(3, tu);
	Writer::new().msg(1, Writer::new().str(1, "2.0").int(3, ts)).msg(2, entity).finish()
}

pub fn entities(feeds: &[Vec<u8>]) -> Vec<u8> {
	let mut out = Vec::new();
	for f in feeds {
		out.extend_from_slice(f);
	}
	out
}
