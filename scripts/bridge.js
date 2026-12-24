#!/usr/bin/env node
// Keeps a timetable usable when an operator publishes its next timetable before it starts.
//
//   node scripts/bridge.js <new.zip> <previous.zip> <out.zip> [today YYYYMMDD]
//
// When <new.zip> only starts after today and <previous.zip> (the version published so far) covers
// today, <out.zip> gets the previous timetable for the days before the new one starts and the new
// timetable from then on. Otherwise <out.zip> is a copy of <new.zip>. The previous part keeps its
// own trips and services under a prefix with its first day ("p20261223:") so they never clash with
// the new ones or with an even older part; stops and routes are shared (the new version wins). The
// new timetable is cut to its own days, so the next run does not take it for a part of the old one.
//
// Needs the unzip command.

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { deflateRawSync } from 'node:zlib';
import { join, resolve } from 'node:path';

const [newZip, prevZip, outZip, todayArg] = process.argv.slice(2);
if (!newZip || !prevZip || !outZip) {
	console.error('usage: bridge.js <new.zip> <previous.zip> <out.zip> [today]');
	process.exit(2);
}
const today = Number(todayArg || new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' }).replaceAll('-', ''));

function parse(text) {
	const rows = [];
	let row = [];
	let cur = '';
	let q = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (q) {
			if (c === '"') {
				if (text[i + 1] === '"') {
					cur += '"';
					i++;
				} else q = false;
			} else cur += c;
		} else if (c === '"') q = true;
		else if (c === ',') {
			row.push(cur);
			cur = '';
		} else if (c === '\n' || c === '\r') {
			if (c === '\r' && text[i + 1] === '\n') i++;
			row.push(cur);
			rows.push(row);
			row = [];
			cur = '';
		} else cur += c;
	}
	if (cur || row.length) {
		row.push(cur);
		rows.push(row);
	}
	return rows.filter((r) => r.length > 1 || r[0] !== '');
}

const cell = (v) => (/[",\n\r]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);

function read(dir, name) {
	const p = join(dir, name);
	if (!existsSync(p)) return null;
	const [head, ...rows] = parse(readFileSync(p, 'utf8').replace(/^﻿/, ''));
	const h = head.map((x) => x.trim());
	return { head: h, rows: rows.map((r) => Object.fromEntries(h.map((k, i) => [k, (r[i] ?? '').trim()]))) };
}

function write(dir, name, head, rows) {
	writeFileSync(join(dir, name), [head.join(','), ...rows.map((r) => head.map((k) => cell(r[k] ?? '')).join(','))].join('\n') + '\n');
}

// A plain zip writer (deflate, no extras), so no zip command is needed.
const CRC = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc32 = (buf) => {
	let c = 0xffffffff;
	for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};
function zipFiles(target, files) {
	const parts = [];
	const central = [];
	let offset = 0;
	for (const [name, data] of files) {
		const nameBuf = Buffer.from(name);
		const packed = deflateRawSync(data, { level: 9 });
		const crc = crc32(data);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(0x0800, 6);
		local.writeUInt16LE(8, 8);
		local.writeUInt32LE(0x00210000, 10);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(packed.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(nameBuf.length, 26);
		parts.push(local, nameBuf, packed);
		const c = Buffer.alloc(46);
		c.writeUInt32LE(0x02014b50, 0);
		c.writeUInt16LE(20, 4);
		c.writeUInt16LE(20, 6);
		c.writeUInt16LE(0x0800, 8);
		c.writeUInt16LE(8, 10);
		c.writeUInt32LE(0x00210000, 12);
		c.writeUInt32LE(crc, 16);
		c.writeUInt32LE(packed.length, 20);
		c.writeUInt32LE(data.length, 24);
		c.writeUInt16LE(nameBuf.length, 28);
		c.writeUInt32LE(offset, 42);
		central.push(c, nameBuf);
		offset += 30 + nameBuf.length + packed.length;
	}
	const size = central.reduce((n, b) => n + b.length, 0);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(size, 12);
	end.writeUInt32LE(offset, 16);
	writeFileSync(target, Buffer.concat([...parts, ...central, end]));
}

const addDays = (d, n) => {
	const t = new Date(Date.UTC(Math.floor(d / 10000), (Math.floor(d / 100) % 100) - 1, (d % 100) + n));
	return t.getUTCFullYear() * 10000 + (t.getUTCMonth() + 1) * 100 + t.getUTCDate();
};

// First and last service day of a feed, from feed_info or else its calendars.
function span(dir) {
	const info = read(dir, 'feed_info.txt')?.rows[0];
	let start = Number(info?.feed_start_date) || 0;
	let end = Number(info?.feed_end_date) || 0;
	if (!start || !end) {
		const days = [];
		for (const r of read(dir, 'calendar.txt')?.rows ?? []) days.push(Number(r.start_date), Number(r.end_date));
		for (const r of read(dir, 'calendar_dates.txt')?.rows ?? []) if (r.exception_type === '1') days.push(Number(r.date));
		if (days.length) {
			start ||= days.reduce((a, b) => Math.min(a, b));
			end ||= days.reduce((a, b) => Math.max(a, b));
		}
	}
	return { start, end };
}

function unzip(zip) {
	const dir = mkdtempSync(join(tmpdir(), 'bridge-'));
	execFileSync('unzip', ['-o', '-q', resolve(zip), '-d', dir]);
	return dir;
}

function copyNew(reason) {
	copyFileSync(newZip, outZip);
	console.log(`${newZip}: ${reason}`);
}

if (!existsSync(prevZip)) {
	copyNew('no previous version');
	process.exit(0);
}
const nd = unzip(newZip);
const pd = unzip(prevZip);
const ns = span(nd);
const ps = span(pd);
if (!ns.start || ns.start <= today) {
	copyNew(`starts ${ns.start}, nothing to bridge`);
} else if (!ps.start || ps.start > today || ps.end < today) {
	copyNew(`starts ${ns.start}, previous version (${ps.start}-${ps.end}) does not cover ${today}`);
} else {
	// The previous part runs from yesterday (trips after midnight) until the day before the new one.
	const from = addDays(today, -1);
	const until = addDays(ns.start, -1);
	const old = /^p\d*:/;
	const own = (read(pd, 'calendar.txt')?.rows ?? []).filter((r) => !old.test(r.service_id)).map((r) => Number(r.start_date)).concat((read(pd, 'calendar_dates.txt')?.rows ?? []).filter((r) => r.exception_type === '1' && !old.test(r.service_id)).map((r) => Number(r.date)));
	const mark = `p${own.length ? own.reduce((a, b) => Math.min(a, b)) : ps.start}:`;
	const pid = (id) => (!id || old.test(id) ? id : mark + id);
	const out = mkdtempSync(join(tmpdir(), 'bridge-out-'));
	const services = new Set();
	const nc = read(nd, 'calendar.txt');
	const pc = read(pd, 'calendar.txt');
	const calendar = (nc?.rows ?? []).filter((r) => Number(r.end_date) >= ns.start).map((r) => ({ ...r, start_date: String(Math.max(Number(r.start_date), ns.start)) }));
	for (const r of pc?.rows ?? []) {
		const start = Math.max(Number(r.start_date), from);
		const end = Math.min(Number(r.end_date), until);
		if (start > end) continue;
		calendar.push({ ...r, service_id: pid(r.service_id), start_date: String(start), end_date: String(end) });
		services.add(pid(r.service_id));
	}
	const ncd = read(nd, 'calendar_dates.txt');
	const pcd = read(pd, 'calendar_dates.txt');
	const dates = (ncd?.rows ?? []).filter((r) => Number(r.date) >= ns.start);
	for (const r of pcd?.rows ?? []) {
		const d = Number(r.date);
		if (d < from || d > until) continue;
		dates.push({ ...r, service_id: pid(r.service_id) });
		services.add(pid(r.service_id));
	}
	const nt = read(nd, 'trips.txt');
	const pt = read(pd, 'trips.txt');
	const keep = new Set();
	const shapes = new Set();
	const trips = [...nt.rows];
	for (const r of pt.rows) {
		if (!services.has(pid(r.service_id))) continue;
		keep.add(r.trip_id);
		if (r.shape_id) shapes.add(r.shape_id);
		trips.push({ ...r, trip_id: pid(r.trip_id), service_id: pid(r.service_id), shape_id: pid(r.shape_id) });
	}
	// Stops, routes and agencies: the new version, plus any the previous part still needs.
	const union = (name, key) => {
		const n = read(nd, name);
		const p = read(pd, name);
		if (!n && !p) return;
		const head = n?.head ?? p.head;
		const have = new Set((n?.rows ?? []).map((r) => r[key]));
		const rows = [...(n?.rows ?? []), ...(p?.rows ?? []).filter((r) => !have.has(r[key]))];
		write(out, name, [...new Set([...head, ...(p?.head ?? [])])], rows);
	};
	union('agency.txt', 'agency_id');
	union('stops.txt', 'stop_id');
	union('routes.txt', 'route_id');
	const nst = read(nd, 'stop_times.txt');
	const pst = read(pd, 'stop_times.txt');
	write(out, 'stop_times.txt', nst.head, [...nst.rows, ...pst.rows.filter((r) => keep.has(r.trip_id)).map((r) => ({ ...r, trip_id: pid(r.trip_id) }))]);
	write(out, 'trips.txt', [...new Set([...nt.head, ...pt.head])], trips);
	if (calendar.length) write(out, 'calendar.txt', nc?.head ?? pc.head, calendar);
	if (dates.length) write(out, 'calendar_dates.txt', ncd?.head ?? pcd.head, dates);
	const nsh = read(nd, 'shapes.txt');
	const psh = read(pd, 'shapes.txt');
	if (nsh || psh) write(out, 'shapes.txt', nsh?.head ?? psh.head, [...(nsh?.rows ?? []), ...(psh?.rows ?? []).filter((r) => shapes.has(r.shape_id)).map((r) => ({ ...r, shape_id: pid(r.shape_id) }))]);
	const nf = read(nd, 'frequencies.txt');
	const pf = read(pd, 'frequencies.txt');
	if (nf || pf) write(out, 'frequencies.txt', nf?.head ?? pf.head, [...(nf?.rows ?? []), ...(pf?.rows ?? []).filter((r) => keep.has(r.trip_id)).map((r) => ({ ...r, trip_id: pid(r.trip_id) }))]);
	const info = read(nd, 'feed_info.txt');
	if (info) write(out, 'feed_info.txt', info.head, info.rows.map((r) => ({ ...r, feed_start_date: String(from) })));
	// Everything else (transfers, fares, levels…) comes from the new version unchanged.
	const done = new Set(readdirSync(out));
	for (const f of readdirSync(nd)) if (!done.has(f)) copyFileSync(join(nd, f), join(out, f));
	zipFiles(outZip, readdirSync(out).sort().map((f) => [f, readFileSync(join(out, f))]));
	rmSync(out, { recursive: true, force: true });
	console.log(`${newZip}: starts ${ns.start}; kept the previous version for ${from}-${until} (${keep.size} trips)`);
}
rmSync(nd, { recursive: true, force: true });
rmSync(pd, { recursive: true, force: true });
