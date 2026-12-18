use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct LineDto {
	pub id: String,
	pub name: String,
	pub long: String,
	pub color: String,
	pub text_color: String,
	pub mode: &'static str,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "PascalCase")]
pub struct LineBadge {
	pub name: String,
	pub color: String,
	pub text_color: String,
	pub mode: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct StopDto {
	pub id: String,
	pub provider: String,
	pub name: String,
	pub lat: f64,
	pub lon: f64,
	pub platform: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub dist: Option<i64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub modes: Option<Vec<&'static str>>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub lines: Option<Vec<LineBadge>>,
	/// Direction vehicles leave this platform in (degrees from north), when it serves one direction.
	#[serde(skip_serializing_if = "Option::is_none")]
	pub heading: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct StopRef {
	pub id: String,
	pub name: String,
	pub platform: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub lat: Option<f64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub lon: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct VehicleRef {
	pub id: Option<String>,
	pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct DepartureDto {
	pub id: String,
	pub provider: String,
	pub trip: String,
	pub line: LineDto,
	pub headsign: String,
	pub number: Option<String>,
	pub stop: StopRef,
	pub seq: i32,
	pub scheduled: i64,
	pub predicted: Option<i64>,
	pub delay: Option<i64>,
	pub status: &'static str,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub live_at: Option<i64>,
	pub vehicle: Option<VehicleRef>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub toward: Option<TowardDto>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub via: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub start: Option<String>,
	/// A traffic event somewhere on this trip's whole way, so it may be late.
	#[serde(skip_serializing_if = "Option::is_none")]
	pub risk: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct TowardDto {
	pub name: String,
	pub lat: f64,
	pub lon: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct RtInfo {
	pub ts: u64,
	pub fetched_at: u64,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub has_trip: Option<bool>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub provider: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct DeparturesResult {
	pub stop: Option<StopDto>,
	pub items: Vec<DepartureDto>,
	pub realtime: Option<RtInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct TripStopDto {
	#[serde(flatten)]
	pub stop: StopDto,
	pub seq: i32,
	pub arr: i64,
	pub dep: i64,
	pub pred_arr: Option<i64>,
	pub pred_dep: Option<i64>,
	pub delay: Option<i64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub live_at: Option<i64>,
	pub status: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct VehicleDto {
	pub id: String,
	pub provider: String,
	pub kind: &'static str,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub basis: Option<&'static str>,
	pub trip: Option<String>,
	pub line: LineDto,
	pub headsign: Option<String>,
	pub lat: f64,
	pub lon: f64,
	pub bearing: Option<f64>,
	pub speed: Option<f64>,
	pub ts: Option<i64>,
	pub delay: Option<i64>,
	pub next_stop: Option<String>,
	pub label: Option<String>,
	pub vehicle_id: Option<String>,
	#[serde(skip_serializing_if = "Vec::is_empty")]
	pub features: Vec<&'static str>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub continues_as: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub stop_seq: Option<i64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub at_stop: Option<bool>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub moving: Option<bool>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub progress: Option<[f64; 2]>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct TripDto {
	pub provider: String,
	pub trip: String,
	pub line: LineDto,
	pub headsign: String,
	pub number: Option<String>,
	pub date: u32,
	pub cancelled: bool,
	pub stops: Vec<TripStopDto>,
	pub vehicle: Option<VehicleDto>,
	pub shape: Vec<[f64; 2]>,
	pub shape_exact: bool,
	pub realtime: Option<RtInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct TripSearchDto {
	pub provider: String,
	pub trip: String,
	pub line: LineDto,
	pub number: Option<String>,
	pub headsign: String,
	pub from: String,
	pub departure: i64,
	pub arrival: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct LineSummary {
	pub id: String,
	pub name: String,
	pub long: String,
	pub color: String,
	pub text_color: String,
	pub mode: &'static str,
	pub destinations: Vec<String>,
	pub trips_today: u32,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub provider: Option<String>,
}

pub fn round5(x: f64) -> f64 {
	(x * 1e5).round() / 1e5
}

pub fn round6(x: f64) -> f64 {
	(x * 1e6).round() / 1e6
}
