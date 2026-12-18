// Live data for the engine over one connection that everything shares. The server pushes all buses the
// moment it has them, other questions travel the same way. Whatever does not work here in time is
// asked for the normal way, so a blocked or broken connection costs nothing but a little speed.
const BUSES = '/up/mybus/AllVehicles';
const OPEN_WAIT = 1200;
const ANSWER_WAIT = 6000;
const PING = 50000;
const IDLE = 90000;
const LATE = 6000;

export function createFeed({ url, onBuses, onRoads = () => {} }) {
	let ws = null;
	let opening = null;
	let fails = 0;
	let retryAt = 0;
	let watching = false;
	let roads = false;
	let watchedAt = 0;
	let buses = null;
	let used = 0;
	let heard = 0;
	let seq = 0;
	const asked = new Map();
	const expecting = new Set();
	const dec = new TextDecoder();
	const able = typeof WebSocket === 'function' && typeof DecompressionStream === 'function';

	function close() {
		const old = ws;
		ws = null;
		opening = null;
		watching = false;
		if (old) {
			old.onclose = old.onmessage = old.onopen = null;
			old.close();
		}
		for (const done of asked.values()) done(null);
		asked.clear();
	}

	function lost() {
		close();
		fails++;
		retryAt = Date.now() + Math.min(300000, 2000 * 2 ** fails);
	}

	function connect() {
		used = Date.now();
		if (ws?.readyState === WebSocket.OPEN) return Promise.resolve(true);
		if (!able || Date.now() < retryAt) return Promise.resolve(false);
		return opening ??= new Promise((resolve) => {
			let sock;
			try {
				sock = new WebSocket(url);
			} catch {
				lost();
				return resolve(false);
			}
			ws = sock;
			sock.binaryType = 'arraybuffer';
			sock.onopen = () => {
				heard = Date.now();
				opening = null;
				if (roads) sock.send('{"Roads":true}');
				resolve(true);
			};
			sock.onmessage = (e) => {
				heard = Date.now();
				if (typeof e.data !== 'string') read(e.data).catch(() => {});
			};
			sock.onclose = () => {
				lost();
				resolve(false);
			};
		});
	}

	async function read(data) {
		const at = Date.now();
		const bytes = new Uint8Array(data);
		const cut = bytes.indexOf(10);
		const head = JSON.parse(dec.decode(bytes.subarray(0, cut)));
		let body = bytes.subarray(cut + 1);
		if (head.Z) body = new Uint8Array(await new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
		fails = 0;
		if (head.T === 'got') {
			asked.get(head.I)?.({ Status: head.S, Type: head.C, At: at - head.A * 1000, Body: body });
			return;
		}
		if (head.T === 'roads') return onRoads(dec.decode(body));
		if (head.T !== 'buses') return;
		const next = { At: at - head.A * 1000, Next: head.N, Type: 'text/xml', Status: 200, Body: body };
		if (buses && next.At < buses.At) return;
		buses = next;
		for (const done of expecting) done(next);
		expecting.clear();
		if (onBuses(dec.decode(body), head.A)) used = Date.now();
		else if (watching && Date.now() - watchedAt > 45000) watch(false);
	}

	function watch(on) {
		watching = on;
		watchedAt = Date.now();
		ws.send(JSON.stringify({ Watch: on }));
	}

	// The engine reads the address of every answer, which a made one does not have.
	const respond = (x, path) => Object.defineProperty(new Response(x.Body, { status: x.Status, headers: { 'content-type': x.Type, age: String(Math.max(0, Math.floor((Date.now() - x.At) / 1000))) } }), 'url', { value: url.replace(/^ws/, 'http').replace(/\/up\/ws$/, path) });
	const within = (promise, ms) => Promise.race([promise, new Promise((r) => setTimeout(r, ms, null))]);
	const valid = () => buses && watching && Date.now() - buses.At < buses.Next + LATE;

	async function fromBuses() {
		if (valid()) return buses;
		if (!(await connect())) return null;
		if (valid()) return buses;
		const sock = ws;
		const sent = Date.now();
		watch(true);
		return new Promise((resolve) => {
			expecting.add(resolve);
			setTimeout(() => {
				if (!expecting.delete(resolve)) return;
				resolve(null);
				// A connection that went silent looks open, but nothing comes through it any more.
				if (ws === sock && heard < sent) lost();
			}, ANSWER_WAIT);
		});
	}

	function question(path) {
		return new Promise((resolve) => {
			const id = ++seq;
			const sock = ws;
			const timer = setTimeout(() => {
				finish(null);
				if (ws === sock && Date.now() - heard > ANSWER_WAIT) lost();
			}, ANSWER_WAIT);
			const finish = (x) => {
				clearTimeout(timer);
				asked.delete(id);
				resolve(x);
			};
			asked.set(id, finish);
			sock.send(JSON.stringify({ I: id, P: path }));
		});
	}

	setInterval(() => {
		if (roads && !ws && Date.now() >= retryAt) connect();
		if (ws?.readyState !== WebSocket.OPEN) return;
		if (!roads && Date.now() - used > IDLE) close();
		else ws.send('ping');
	}, PING);

	// Traffic events are sent when they change; the connection stays open for them while they are wanted.
	const wantRoads = async (on) => {
		if (on === roads) return;
		roads = on;
		if (on) {
			if (await connect()) ws.send('{"Roads":true}');
		} else if (ws?.readyState === WebSocket.OPEN) ws.send('{"Roads":false}');
	};

	// Answers like fetch does. Over gets true when the answer came through the connection.
	const answer = async (path, ask, over = () => {}) => {
		if (path === BUSES) {
			const live = fromBuses();
			const first = await within(live, OPEN_WAIT);
			if (first) {
				over(true);
				return respond(first, path);
			}
			const normal = ask();
			// Whichever comes first. The other one only counts when the first one has nothing.
			const late = (other) => live.then((x) => (x ? respond(x, path) : other));
			return Promise.race([late(normal), normal.then((r) => (r.ok ? r : late(r)), () => late(normal))]);
		}
		const got = (await within(connect(), OPEN_WAIT)) && ws?.readyState === WebSocket.OPEN ? await question(path) : null;
		if (got && got.Status < 500) {
			over(true);
			return respond(got, path);
		}
		return ask();
	};
	return Object.assign(answer, { roads: wantRoads, live: () => roads && ws?.readyState === WebSocket.OPEN });
}
