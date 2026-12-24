#!/usr/bin/env node
// Ends with 0 when a GTFS zip is valid on a day: node scripts/covers.js <file.zip> <YYYYMMDD>
// Validity is the span of its services. A day without any ride inside that span, like December 25, is fine.
import { execFileSync } from 'node:child_process';

const [zip, day] = process.argv.slice(2);
const table = (name) => {
	try {
		const [head, ...rows] = execFileSync('unzip', ['-p', zip, name], { maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).map((l) => l.replaceAll('"', '').split(','));
		return rows.map((r) => Object.fromEntries(head.map((k, i) => [k, r[i]])));
	} catch {
		return [];
	}
};
const today = Number(day);
let first = Infinity, last = 0;
for (const r of table('calendar.txt')) {
	first = Math.min(first, Number(r.start_date));
	last = Math.max(last, Number(r.end_date));
}
for (const r of table('calendar_dates.txt')) if (r.exception_type === '1') {
	first = Math.min(first, Number(r.date));
	last = Math.max(last, Number(r.date));
}
process.exit(first <= today && today <= last ? 0 : 1);
