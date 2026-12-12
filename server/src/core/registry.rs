use super::cities::{City, CITIES};
use super::provider::Provider;
use crate::providers::all_providers;
use serde_json::{json, Value};
use std::sync::Arc;

pub struct Registry {
	pub providers: Vec<Arc<Provider>>,
}

impl Registry {
	pub fn new() -> Registry {
		Registry::with(all_providers())
	}

	pub fn with(providers: Vec<Arc<Provider>>) -> Registry {
		Registry { providers }
	}

	pub fn get(&self, id: &str) -> Option<Arc<Provider>> {
		self.providers.iter().find(|p| p.id() == id).cloned()
	}

	pub fn select(&self, ids: &[String], category: Option<&str>) -> Vec<Arc<Provider>> {
		let mut out: Vec<Arc<Provider>> = vec![];
		for id in ids {
			if let Some(p) = self.get(id) {
				if out.iter().any(|x| x.id() == p.id()) {
					continue;
				}
				if category.map(|c| c == p.def.category).unwrap_or(true) && p.has_static() {
					out.push(p);
				}
			}
		}
		out
	}

	pub fn suggested(&self, city: &City) -> Vec<String> {
		let local: Vec<&Arc<Provider>> = self.providers.iter().filter(|p| p.def.category != "rail" && p.def.cities.iter().any(|c| c == city.id)).collect();
		let regional: Vec<&Arc<Provider>> = if local.iter().any(|p| p.def.category == "regional") {
			vec![]
		} else {
			self.providers.iter().filter(|p| p.def.category == "regional" && p.def.regions.len() == 1 && p.def.regions[0] == city.region).take(2).collect()
		};
		let rail = self.providers.iter().filter(|p| p.def.category == "rail" && p.def.regions.iter().any(|r| r == city.region));
		local.into_iter().chain(regional).chain(rail).filter(|p| p.has_static()).map(|p| p.id().to_string()).collect()
	}

	pub fn catalog(&self) -> Value {
		json!({
			"Cities": CITIES.iter().map(|c| {
				let mut v = serde_json::to_value(c).unwrap();
				v["Suggested"] = json!(self.suggested(c));
				v
			}).collect::<Vec<_>>(),
			"Providers": self.providers.iter().map(|p| p.describe()).collect::<Vec<_>>(),
		})
	}

	pub fn sweep(&self) {
		for p in &self.providers {
			p.release();
		}
	}
}

impl Default for Registry {
	fn default() -> Self {
		Registry::new()
	}
}
