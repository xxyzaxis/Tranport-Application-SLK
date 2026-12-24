use super::network::Network;
use std::collections::HashMap;

pub const INF: i32 = i32::MAX;

#[derive(Debug, Clone)]
pub enum Leg {
	Ride { pattern: usize, trip: usize, from: usize, to: usize },
	Transfer { from: u32, to: u32, dur: i32 },
}

#[derive(Debug, Clone)]
pub struct Journey {
	pub arrival: i32,
	pub egress: (u32, i32),
	pub access: (u32, i32),
	pub legs: Vec<Leg>,
}

#[derive(Clone, Copy)]
struct TripParent {
	p: usize,
	t: usize,
	from: usize,
	to: usize,
}

#[derive(Clone, Copy)]
struct WalkParent {
	from: u32,
	dur: i32,
}

#[derive(Clone)]
pub struct Options {
	pub max_rounds: usize,
	pub min_transfer: i32,
	pub walk_factor: f64,
	pub max_walk_sec: i32,
	pub allowed: Option<Vec<bool>>,
	// Seconds on foot between two stops where the client found the real way. INF: there is none.
	pub foot: HashMap<(u32, u32), i32>,
}

impl Default for Options {
	fn default() -> Self {
		Options { max_rounds: 5, min_transfer: 60, walk_factor: 1.0, max_walk_sec: i32::MAX, allowed: None, foot: HashMap::new() }
	}
}

impl Options {
	// Seconds of the i-th way on foot of the network, which starts at stop s.
	pub fn walk(&self, net: &Network, s: u32, i: usize) -> i32 {
		match self.foot.get(&(s, net.foot_to[i])) {
			Some(&d) => d,
			None => (net.foot_dur[i] as f64 * self.walk_factor).round() as i32,
		}
	}
}

pub fn raptor(net: &Network, access: &[(u32, i32)], egress: &[(u32, i32)], depart: i32, max_rounds: usize, min_transfer: i32) -> Vec<Journey> {
	raptor_with(net, access, egress, depart, &Options { max_rounds, min_transfer, ..Default::default() })
}

pub fn raptor_with(net: &Network, access: &[(u32, i32)], egress: &[(u32, i32)], depart: i32, opt: &Options) -> Vec<Journey> {
	let (max_rounds, min_transfer) = (opt.max_rounds.max(1), opt.min_transfer);
	let n = net.n;
	let mut tau: Vec<Vec<i32>> = vec![];
	// Arrivals by ride alone, for getting off: from there the way to the destination is known.
	let mut rode_at: Vec<Vec<i32>> = vec![vec![]];
	let mut best = vec![INF; n];
	let mut trip_parent: Vec<Vec<Option<TripParent>>> = vec![vec![]];
	let mut walk_parent: Vec<Vec<Option<WalkParent>>> = vec![vec![]];
	let mut r0 = vec![INF; n];
	let mut marked = vec![false; n];
	for &(s, w) in access {
		let t = depart.saturating_add(w);
		if t < r0[s as usize] {
			r0[s as usize] = t;
			best[s as usize] = best[s as usize].min(t);
			marked[s as usize] = true;
		}
	}
	tau.push(r0);
	let egress_map: HashMap<u32, i32> = egress.iter().copied().collect();
	// Walking all the way may be quicker than the first ride. The ride is offered all the same.
	let mut target_best = INF;
	let mut queue_pos = vec![u32::MAX; net.patterns.len()];
	let mut queue: Vec<usize> = vec![];
	for k in 1..=max_rounds {
		let mut cur = vec![INF; n];
		let mut tp: Vec<Option<TripParent>> = vec![None; n];
		let mut wp: Vec<Option<WalkParent>> = vec![None; n];
		queue.clear();
		for s in 0..n {
			if !marked[s] {
				continue;
			}
			for i in net.sp_offsets[s] as usize..net.sp_offsets[s + 1] as usize {
				let (p, pos) = (net.sp_pattern[i] as usize, net.sp_pos[i]);
				if opt.allowed.as_ref().is_some_and(|a| !a.get(p).copied().unwrap_or(true)) {
					continue;
				}
				if queue_pos[p] == u32::MAX {
					queue.push(p);
					queue_pos[p] = pos;
				} else if pos < queue_pos[p] {
					queue_pos[p] = pos;
				}
			}
		}
		let mut next_marked = vec![false; n];
		let mut any = false;
		{
			let prev = &tau[k - 1];
			let prev_walk = &walk_parent[k - 1];
			for &pi in &queue {
				let start = queue_pos[pi] as usize;
				queue_pos[pi] = u32::MAX;
				let p = &net.patterns[pi];
				let l = p.stops.len();
				let mut trip: Option<usize> = None;
				let mut board = 0usize;
				for i in start..l {
					let s = p.stops[i] as usize;
					if let Some(t) = trip {
						if p.flags[i] & 2 == 0 {
							let arr = p.trips[t].times[i * 2];
							if arr < best[s] && arr < target_best {
								cur[s] = arr;
								best[s] = arr;
								tp[s] = Some(TripParent { p: pi, t, from: board, to: i });
								wp[s] = None;
								next_marked[s] = true;
								any = true;
								if let Some(e) = egress_map.get(&(s as u32)) {
									if arr + e < target_best {
										target_best = arr + e;
									}
								}
							}
						}
					}
					let ready = prev[s];
					if ready == INF || p.flags[i] & 1 != 0 || i == l - 1 {
						continue;
					}
					let walked = k > 1 && prev_walk.get(s).map(|x| x.is_some()).unwrap_or(false);
					let need = ready.saturating_add(if k == 1 { 0 } else if walked { (min_transfer - 60).max(0) } else { min_transfer });
					let limit = trip.unwrap_or(p.trips.len());
					if let Some(t) = trip {
						if p.trips[t].times[i * 2 + 1] < need {
							continue;
						}
					}
					let lo = p.trips[..limit].partition_point(|r| r.times[i * 2 + 1] < need);
					if let Some(found) = (lo..limit).find(|&t| p.trips[t].times[i * 2 + 1] >= need) {
						trip = Some(found);
						board = i;
					}
				}
			}
		}
		if !any {
			break;
		}
		let mut walk_marked = vec![];
		// Walks start only where a ride ended. A stop can be reached by a ride and, earlier, on foot from
		// another one; mixing the two up would lose a ride from the trip.
		let rode = cur.clone();
		for s in 0..n {
			if !next_marked[s] {
				continue;
			}
			for i in net.foot_offsets[s] as usize..net.foot_offsets[s + 1] as usize {
				let m = net.foot_to[i] as usize;
				let dur = opt.walk(net, s as u32, i);
				if dur == INF || net.foot_dur[i] > opt.max_walk_sec {
					continue;
				}
				let t = rode[s].saturating_add(dur);
				if t < best[m] && t < target_best {
					cur[m] = t;
					best[m] = t;
					wp[m] = Some(WalkParent { from: s as u32, dur });
					walk_marked.push(m);
					// Two walks in a row are never needed: the way to the destination is known from every stop.
					if let Some(e) = egress_map.get(&(m as u32)).filter(|e| **e == 0) {
						if t + e < target_best {
							target_best = t + e;
						}
					}
				}
			}
		}
		for m in walk_marked {
			next_marked[m] = true;
		}
		tau.push(cur);
		rode_at.push(rode);
		trip_parent.push(tp);
		walk_parent.push(wp);
		marked = next_marked;
	}
	let mut journeys = vec![];
	let mut last_arr = INF;
	for k in 1..tau.len() {
		let (mut best_s, mut best_t) = (None, INF);
		for &(s, w) in egress {
			let v = if w > 0 { rode_at[k][s as usize] } else { tau[k][s as usize] };
			if v < INF && v + w < best_t {
				best_t = v + w;
				best_s = Some(s);
			}
		}
		let Some(bs) = best_s else { continue };
		if best_t >= last_arr {
			continue;
		}
		last_arr = best_t;
		let mut legs = vec![];
		let mut s = bs;
		let mut round = k;
		let mut guard = 0;
		while round > 0 && guard < 50 {
			guard += 1;
			// The last leg before a known way on foot is a ride, even if the stop is also reached on foot.
			let by_ride = round == k && egress_map[&bs] > 0;
			if let Some(w) = walk_parent[round][s as usize].filter(|_| !by_ride) {
				legs.insert(0, Leg::Transfer { from: w.from, to: s, dur: w.dur });
				s = w.from;
			}
			let Some(t) = trip_parent[round][s as usize] else {
				legs.clear();
				break;
			};
			legs.insert(0, Leg::Ride { pattern: t.p, trip: t.t, from: t.from, to: t.to });
			s = net.patterns[t.p].stops[t.from];
			round -= 1;
		}
		// A trip that cannot be followed back to the start is never shown.
		let Some(acc) = access.iter().find(|a| a.0 == s).map(|a| a.1) else { continue };
		if legs.is_empty() || round > 0 {
			continue;
		}
		journeys.push(Journey { arrival: best_t, egress: (bs, egress_map[&bs]), access: (s, acc), legs });
	}
	journeys
}
