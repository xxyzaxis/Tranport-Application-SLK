import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const exe = process.platform === 'win32' ? 'cargo.exe' : 'cargo';
const home = process.env.CARGO_HOME ?? join(homedir(), '.cargo');
const local = join(home, 'bin', exe);
const cargo = existsSync(local) ? local : 'cargo';
const env = { ...process.env, PATH: `${join(home, 'bin')}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}` };

const child = spawn(cargo, [...process.argv.slice(2), '--manifest-path', 'server/Cargo.toml'], { stdio: 'inherit', env });
child.on('error', () => {
	console.error('[cargo] Rust is not installed. Get it from https://rustup.rs and run this again.');
	process.exit(1);
});
child.on('exit', (code) => process.exit(code ?? 1));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
