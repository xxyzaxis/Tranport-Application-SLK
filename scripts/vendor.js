import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const dist = dirname(require.resolve('maplibre-gl/dist/maplibre-gl.js'));
const out = new URL('../web/vendor/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
for (const f of ['maplibre-gl.js', 'maplibre-gl.css']) copyFileSync(join(dist, f), join(out, f));
console.log('[vendor] maplibre-gl copied');
