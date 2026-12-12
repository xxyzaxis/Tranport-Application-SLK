use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct City {
	pub id: &'static str,
	pub name: &'static str,
	pub region: &'static str,
	pub lat: f64,
	pub lon: f64,
}

pub const CITIES: [City; 10] = [
	City { id: "zilina", name: "Žilina", region: "ZA", lat: 49.2231, lon: 18.7394 },
	City { id: "bratislava", name: "Bratislava", region: "BA", lat: 48.1486, lon: 17.1077 },
	City { id: "kosice", name: "Košice", region: "KE", lat: 48.7164, lon: 21.2611 },
	City { id: "presov", name: "Prešov", region: "PO", lat: 48.9984, lon: 21.2339 },
	City { id: "banska-bystrica", name: "Banská Bystrica", region: "BB", lat: 48.7363, lon: 19.1462 },
	City { id: "nitra", name: "Nitra", region: "NR", lat: 48.3069, lon: 18.0864 },
	City { id: "trnava", name: "Trnava", region: "TT", lat: 48.3774, lon: 17.5872 },
	City { id: "trencin", name: "Trenčín", region: "TN", lat: 48.8945, lon: 18.0444 },
	City { id: "martin", name: "Martin", region: "ZA", lat: 49.0636, lon: 18.9214 },
	City { id: "poprad", name: "Poprad", region: "PO", lat: 49.0614, lon: 20.2980 },
];
