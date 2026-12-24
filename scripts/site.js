import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const out = resolve(process.argv[2] ?? join(root, 'site', 'out'));
const bin = join(process.env.CARGO_HOME ?? join(homedir(), '.cargo'), 'bin');
// The engine needs only European time zones; the rest of the world's would make it a fifth larger.
const env = { ...process.env, CHRONO_TZ_TIMEZONE_FILTER: '(Europe/.*|UTC|Etc/UTC)', PATH: `${bin}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}` };

function run(cmd, args) {
	const r = spawnSync(cmd, args, { stdio: 'inherit', env, cwd: root });
	if (r.status !== 0) {
		console.error(`[site] ${cmd} failed`);
		process.exit(1);
	}
}

run('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown', '--manifest-path', 'engine/Cargo.toml']);

for (const name of existsSync(out) ? readdirSync(out) : []) rmSync(join(out, name), { recursive: true, force: true });
const pub = join(out, 'public');
mkdirSync(pub, { recursive: true });
cpSync(join(root, 'web'), pub, { recursive: true });

run('wasm-bindgen', ['--target', 'web', '--no-typescript', '--out-dir', join(pub, 'engine'), join(root, 'engine', 'target', 'wasm32-unknown-unknown', 'release', 'spoje_engine.wasm')]);
cpSync(join(root, 'site', 'worker.js'), join(pub, 'engine', 'worker.js'));

function walk(dir, base, out, filter) {
	for (const name of readdirSync(dir, { withFileTypes: true })) {
		const p = join(dir, name.name);
		const rel = base ? `${base}/${name.name}` : name.name;
		if (name.isDirectory()) walk(p, rel, out, filter);
		else if (!filter || filter(rel)) out.push([rel, p]);
	}
	return out;
}

const version = readFileSync(join(root, 'web', 'js', 'core', 'version.js'), 'utf8').match(/APP_VERSION = '([^']+)'/)[1];
const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
const section = changelog.split(/^## /m).find((s) => s.startsWith(`v${version}`)) ?? '';
const shell = process.env.SPOJE_SHELL || JSON.parse(readFileSync(join(root, 'app', 'src-tauri', 'tauri.conf.json'), 'utf8')).version;
const notes = section.split('\n').slice(1).join('\n').trim();

for (const page of ['index.html', 'admin/preview.html']) {
	const file = join(pub, page);
	writeFileSync(file, readFileSync(file, 'utf8').replace('<head>', '<head>\n\t<meta name="spoje-engine" content="browser">'));
}

mkdirSync(join(pub, 'app'), { recursive: true });
const files = {};
for (const [rel, p] of walk(pub, '', [], (r) => !r.startsWith('app/') && !r.startsWith('data/') && !r.startsWith('install/') && !r.startsWith('privacy/'))) files[rel] = createHash('sha256').update(readFileSync(p)).digest('hex');
writeFileSync(join(pub, 'app', 'files.json'), JSON.stringify({ Version: version, Shell: shell, Notes: notes, Files: files }));
writeFileSync(join(pub, 'app', 'manifest.json'), JSON.stringify({ Version: shell, Engine: `shell-${shell}`, Notes: notes, Files: {}, Sources: {} }));

if (process.argv.includes('--app')) {
	const bundle = join(root, 'app', 'src-tauri', 'bundle');
	rmSync(bundle, { recursive: true, force: true });
	mkdirSync(bundle, { recursive: true });
	for (const rel of [...Object.keys(files), 'app/files.json']) {
		const target = join(bundle, rel);
		mkdirSync(join(target, '..'), { recursive: true });
		cpSync(join(pub, rel), target);
	}
	console.log(`[site] app bundle: ${Object.keys(files).length} files`);
}

for (const f of ['worker.js', 'accounts.js', 'mails.js', 'shared.js', 'notices.js', 'rooms.js', 'ask.js', 'hear.js', 'live.js', 'feeds.js', 'marks.js']) cpSync(join(root, 'site', 'cloudflare', f), join(out, f));
cpSync(join(root, 'site', 'cloudflare', 'wrangler.jsonc'), join(out, 'wrangler.jsonc'));
cpSync(join(root, 'site', 'cloudflare', '_headers'), join(pub, '_headers'));

const data = join(root, 'data');
if (process.argv.includes('--data') && existsSync(data)) {
	mkdirSync(join(pub, 'data'), { recursive: true });
	for (const f of readdirSync(data).filter((f) => /^(dpmz|zssk-\d+)\.zip$/.test(f))) cpSync(join(data, f), join(pub, 'data', f));
}

console.log(`[site] ready in ${out}`);
