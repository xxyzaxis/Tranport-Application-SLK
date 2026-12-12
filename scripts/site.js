import { spawnSync } from 'node:child_process';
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
