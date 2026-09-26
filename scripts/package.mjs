// Zip dist/ into release/<name>-<version>.zip for the Chrome Web Store,
// refusing to ship sourcemaps or a dev-server loader.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dist = 'dist';
const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else files.push(path);
  }
};
walk(dist);

const maps = files.filter((file) => file.endsWith('.map'));
if (maps.length) throw new Error(`Sourcemaps found in dist (${maps.length}); build without SOURCEMAP=true`);
const devLoader = files.find((file) => /localhost:5173|@vite\/client/.test(readFileSync(file, 'utf8')));
if (devLoader) throw new Error(`Dev-server reference found in ${devLoader}; run a production build`);
if (JSON.stringify(manifest).includes('<all_urls>')) throw new Error('Manifest must not request <all_urls>');

mkdirSync('release', { recursive: true });
const out = join('release', `workbench-for-odoo-${manifest.version}.zip`);
if (existsSync(out)) rmSync(out);
execFileSync('zip', ['-r', '-X', join('..', out), '.'], { cwd: dist, stdio: 'inherit' });
console.log(`\nPackaged ${files.length} files -> ${out}`);
