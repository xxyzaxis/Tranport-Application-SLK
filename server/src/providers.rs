use crate::core::provider::{Official, Provider, ProviderDef, RtUrls, SmsTicket};
use std::collections::HashMap;
use std::sync::Arc;

fn env(name: &str) -> Option<String> {
	std::env::var(name).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

fn env_or(name: &str, fallback: Option<&str>) -> Option<String> {
	match env(name) {
		Some(v) if v == "0" || v == "off" => None,
		Some(v) => Some(v),
		None => fallback.map(String::from),
	}
}

pub fn env_prefix(id: &str) -> String {
	id.chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_uppercase() } else { '_' }).collect()
}

fn static_from_env(prefix: &str, defaults: &[&str]) -> Vec<String> {
	let own: Vec<String> = env(&format!("{prefix}_GTFS_URL")).map(|v| v.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect()).unwrap_or_default();
	if own.is_empty() { defaults.iter().map(|s| s.to_string()).collect() } else { own }
}

fn realtime_from_env(prefix: &str, tu: Option<&str>, vp: Option<&str>, al: Option<&str>) -> RtUrls {
	let headers: HashMap<String, String> = match env(&format!("{prefix}_RT_HEADERS")) {
		Some(raw) => match serde_json::from_str::<HashMap<String, serde_json::Value>>(&raw) {
			Ok(m) => m.into_iter().map(|(k, v)| (k, v.as_str().map(String::from).unwrap_or_else(|| v.to_string()))).collect(),
			Err(_) => {
				eprintln!("[env] invalid {prefix}_RT_HEADERS JSON");
				HashMap::new()
			}
		},
		None => HashMap::new(),
	};
	RtUrls {
		trip_updates: env_or(&format!("{prefix}_RT_TRIP_UPDATES"), tu),
		vehicle_positions: env_or(&format!("{prefix}_RT_VEHICLE_POSITIONS"), vp),
		alerts: env_or(&format!("{prefix}_RT_ALERTS"), al),
		headers,
		..Default::default()
	}
}

fn s(v: &str) -> String {
	v.to_string()
}

fn list(v: &[&str]) -> Vec<String> {
	v.iter().map(|x| x.to_string()).collect()
}

const MYBUS_DPMZ: &str = "mybus:https://www.mybus.dpmz.sk";
const MYBUS_DPMZ_ALERTS: &str = "mybus:https://www.mybus.dpmz.sk#alerts";

fn city_providers() -> Vec<ProviderDef> {
	vec![
		ProviderDef {
			id: s("dpmz"),
			name: s("Dopravný podnik mesta Žiliny"),
			short: s("DPMŽ"),
			category: "city",
			cities: list(&["zilina"]),
			regions: list(&["ZA"]),
			color: s("#d4121c"),
			attribution: s("Data: mybus.dpmz.sk (DPMŽ, R&G Plus); live backup: opendata.zilina.sk (Mesto Žilina, ODbL)"),
			license: s("Unofficial, read from the public MyBus website"),
			static_urls: static_from_env("DPMZ", &[MYBUS_DPMZ]),
			rt: {
				let mut rt = realtime_from_env("DPMZ", Some(MYBUS_DPMZ), Some(MYBUS_DPMZ), Some(MYBUS_DPMZ_ALERTS));
				rt.trip_updates_refresh = Some(10);
				rt.vehicle_positions_refresh = Some(10);
				rt
			},
			rt_by_start: true,
			ticket: Some(SmsTicket { number: s("1155"), body: s("Chcem kúpiť lístok"), price: 1.10, currency: s("EUR"), minutes: 60, source: s("https://www.dpmz.sk/userfiles/SK_20251001.pdf") }),
			official: Official { website: Some(s("https://www.dpmz.sk")), static_url: Some(s("https://www.mybus.dpmz.sk")), realtime: Some(s("https://www.mybus.dpmz.sk")), realtime_note: Some(s("Read from the public MyBus website (mybus.dpmz.sk). Not an official open API, so it can stop working without notice.")) },
			notes: s("Timetables and live positions come from the MyBus website. Override with DPMZ_GTFS_URL and DPMZ_RT_* if DPMŽ publishes an open feed."),
			..Default::default()
		},
		ProviderDef {
			id: s("dpb"),
			name: s("Dopravný podnik Bratislava"),
			short: s("DPB"),
			category: "city",
			cities: list(&["bratislava"]),
			regions: list(&["BA"]),
			color: s("#e2001a"),
			attribution: s("© Dopravný podnik Bratislava, a.s."),
			license: s("CC BY 4.0"),
			static_urls: static_from_env("DPB", &["https://www.arcgis.com/sharing/rest/content/items/aba12fd2cbac4843bc7406151bc66106/data", "https://transiq.xhyrom.dev/gtfs/sk/dpb.zip"]),
			rt: realtime_from_env("DPB", None, None, None),
			official: Official { website: Some(s("https://dpb.sk")), static_url: Some(s("https://data.bratislava.sk/datasets/aba12fd2cbac4843bc7406151bc66106/about")), ..Default::default() },
			..Default::default()
		},
		ProviderDef {
			id: s("dpmp"),
			name: s("Dopravný podnik mesta Prešov"),
			short: s("DPMP"),
			category: "city",
			cities: list(&["presov"]),
			regions: list(&["PO"]),
			color: s("#0057a8"),
			attribution: s("© Dopravný podnik mesta Prešov, a.s."),
			license: s("CC BY 4.0"),
			static_urls: static_from_env("DPMP", &["https://www.arcgis.com/sharing/rest/content/items/f1033ca6c2f4461d9aba285e1c7cb079/data", "https://transiq.xhyrom.dev/gtfs/sk/dpmp.zip"]),
			rt: realtime_from_env("DPMP", None, None, None),
			official: Official { website: Some(s("https://www.dpmp.sk")), static_url: Some(s("https://datapresov-mestopresov.hub.arcgis.com/datasets/f1033ca6c2f4461d9aba285e1c7cb079/about")), ..Default::default() },
			..Default::default()
		},
		ProviderDef {
			id: s("dpmk"),
			name: s("Dopravný podnik mesta Košice"),
			short: s("DPMK"),
			category: "city",
			cities: list(&["kosice"]),
			regions: list(&["KE"]),
			color: s("#00843d"),
			static_urls: static_from_env("DPMK", &[]),
			rt: realtime_from_env("DPMK", None, None, None),
			official: Official { website: Some(s("https://www.dpmk.sk")), ..Default::default() },
			notes: s("No public GTFS feed found. Set DPMK_GTFS_URL once available."),
			..Default::default()
		},
	]
}

fn rail_providers() -> Vec<ProviderDef> {
	let mut rt = realtime_from_env("ZSSK", Some("https://jbb.ghsq.de/gtfs/zsr/TripUpdates"), Some("https://jbb.ghsq.de/gtfs/zsr/VehiclePositions"), Some("https://jbb.ghsq.de/gtfs/zsr/Alerts"));
	rt.trip_updates_refresh = Some(30);
	rt.vehicle_positions_refresh = Some(20);
	vec![ProviderDef {
		id: s("zssk"),
		name: s("Železničná spoločnosť Slovensko"),
		short: s("ZSSK"),
		operator: s("ZSSK, RegioJet, Leo Express, TREŽ"),
		category: "rail",
		regions: list(&["BA", "TT", "NR", "TN", "ZA", "BB", "PO", "KE"]),
		color: s("#ff671f"),
		attribution: s("© Železnice Slovenskej republiky (ŽSR)"),
		license: s("CC0 1.0"),
		static_urls: static_from_env("ZSSK", &["nkod:ebeeedf1-aca2-451a-bdc0-35d536714888", "https://transiq.xhyrom.dev/gtfs/sk/zsr.zip"]),
		pick_current: true,
		rt_by_number: true,
		rt,
		official: Official {
			website: Some(s("https://www.zssk.sk")),
			static_url: Some(s("https://data.slovensko.sk/datasety/ebeeedf1-aca2-451a-bdc0-35d536714888")),
			realtime: None,
			realtime_note: Some(s("Community GTFS-Realtime feed (jbb.ghsq.de, used by Transitous) derived from ŽSR public train-position pages. Not an official API.")),
		},
		rail: true,
		..Default::default()
	}]
}

const OPERATORS: [(&str, &str, &[&str], &[&str]); 17] = [
	("sad-zilina-as", "SAD Žilina", &["ZA"], &["zilina", "martin"]),
	("arriva-liorbus-as", "ARRIVA Liorbus", &["ZA"], &[]),
	("sad-trencin-as", "SAD Trenčín", &["TN"], &["trencin"]),
	("sad-prievidza-as", "SAD Prievidza", &["TN"], &[]),
	("sad-zvolen-as", "SAD Zvolen", &["BB"], &["banska-bystrica"]),
	("sad-lucenec-as", "SAD Lučenec", &["BB"], &[]),
	("sad-poprad-as", "SAD Poprad", &["PO"], &["poprad"]),
	("sad-presov-sk", "SAD Prešov", &["PO"], &["presov"]),
	("sad-humenne-as", "SAD Humenné", &["PO"], &[]),
	("arriva-michalovce-as", "ARRIVA Michalovce", &["KE"], &[]),
	("eurobus-as", "eurobus", &["KE"], &["kosice"]),
	("arriva-nitra-as", "ARRIVA Nitra", &["NR"], &["nitra"]),
	("arriva-nove-zamky-as", "ARRIVA Nové Zámky", &["NR"], &[]),
	("arriva-trnava-as", "ARRIVA Trnava", &["TT"], &["trnava"]),
	("sad-dunajska-streda-as", "SAD Dunajská Streda", &["TT"], &[]),
	("ids-bk_regional", "IDS BK regionálne autobusy", &["BA"], &["bratislava"]),
	("slovak-lines-express-as", "Slovak Lines Express", &["BA", "TT", "NR", "TN", "ZA", "BB", "PO", "KE"], &[]),
];

fn regional_providers() -> Vec<ProviderDef> {
	OPERATORS
		.iter()
		.map(|(id, name, regions, cities)| {
			let prefix = env_prefix(id);
			ProviderDef {
				id: s(id),
				name: s(name),
				short: s(name),
				operator: s(name),
				category: "regional",
				cities: list(cities),
				regions: list(regions),
				color: s(if name.starts_with("ARRIVA") { "#00a0dc" } else { "#0b6e4f" }),
				attribution: format!("Timetable data: {name} via portal.cp.sk (CIS), converted by transiq"),
				license: s("See operator terms"),
				static_urls: static_from_env(&prefix, &[&format!("https://transiq.xhyrom.dev/gtfs/sk/{id}.zip")]),
				rt: realtime_from_env(&prefix, None, None, None),
				official: Official { static_url: Some(s("https://portal.cp.sk")), ..Default::default() },
				..Default::default()
			}
		})
		.collect()
}

pub fn all_providers() -> Vec<Arc<Provider>> {
	city_providers()
		.into_iter()
		.chain(rail_providers())
		.chain(regional_providers())
		.map(|mut d| {
			if d.operator.is_empty() {
				d.operator = d.name.clone();
			}
			if d.short.is_empty() {
				d.short = d.name.clone();
			}
			Provider::new(d)
		})
		.collect()
}
