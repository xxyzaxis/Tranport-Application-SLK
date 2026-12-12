import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const out = resolve(process.argv[2] ?? join(root, 'site', 'out'));
const bin = join(process.env.CARGO_HOME ?? join(homedir(), '.cargo'), 'bin');
const env = { ...process.env, PATH: `${bin}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}` };

function run(cmd, args) {
	const r = spawnSync(cmd, args, { stdio: 'inherit', env, cwd: root });
	if (r.status !== 0) {
		console.error(`[site] ${cmd} failed`);
		process.exit(1);
	}
}

run('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown', '--manifest-path', 'engine/Cargo.toml']);

for (const name of existsSync(out) ? readdirSync(out) : []) if (name !== '.netlify') rmSync(join(out, name), { recursive: true, force: true });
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

function engineFingerprint() {
	const files = ['server/src', 'app/src-tauri/src'].flatMap((d) => walk(join(root, d), d, [], (r) => r.endsWith('.rs')));
	files.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
	const h = createHash('sha256');
	for (const [rel, p] of files) h.update(`${rel}\n${readFileSync(p, 'utf8').replace(/\r/g, '')}\n`);
	return h.digest('hex').slice(0, 16);
}

const version = readFileSync(join(root, 'web', 'js', 'core', 'version.js'), 'utf8').match(/APP_VERSION = '([^']+)'/)[1];
const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
const section = changelog.split(/^## /m).find((s) => s.startsWith(`v${version}`)) ?? '';
const files = {};
for (const [rel, p] of walk(join(root, 'web'), '', [])) files[rel] = createHash('sha256').update(readFileSync(p)).digest('hex');
mkdirSync(join(pub, 'app'), { recursive: true });
cpSync(join(root, 'web', 'index.html'), join(pub, 'app', 'index.html'));
writeFileSync(join(pub, 'app', 'manifest.json'), JSON.stringify({ Version: version, Engine: engineFingerprint(), Notes: section.split('\n').slice(1).join('\n').trim(), Files: files, Sources: { 'index.html': 'app/index.html' } }));

const index = join(pub, 'index.html');
writeFileSync(index, readFileSync(index, 'utf8').replace('<head>', '<head>\n\t<meta name="spoje-engine" content="browser">'));

cpSync(join(root, 'site', 'netlify.toml'), join(out, 'netlify.toml'));
cpSync(join(root, 'site', 'package.json'), join(out, 'package.json'));
cpSync(join(root, 'site', 'netlify'), join(out, 'netlify'), { recursive: true });

const data = join(root, 'data');
if (process.argv.includes('--data') && existsSync(data)) {
	mkdirSync(join(pub, 'data'), { recursive: true });
	for (const f of readdirSync(data).filter((f) => /^(dpmz|zssk-\d+)\.zip$/.test(f))) cpSync(join(data, f), join(pub, 'data', f));
}

console.log(`[site] ready in ${out}`);
