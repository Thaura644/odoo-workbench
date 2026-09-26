// Build the extension and open it in an isolated Chromium profile for manual testing.
//   npm run try                 -> build once, open Chromium on the test Odoo
//   npm run try -- --watch      -> also rebuild on every source change
//   ODOO_URL=https://... npm run try
// Google Chrome 137+ ignores --load-extension, so this prefers Chromium.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const watch = process.argv.includes('--watch');
const odooUrl = process.env.ODOO_URL ?? 'https://erp.xcmg.co.ke/web';
const dist = resolve('dist');
const profile = resolve('.chrome-test-profile');

const browser = [process.env.BROWSER, 'chromium', 'chromium-browser'].find(
  (bin) => bin && spawnSync('which', [bin]).status === 0
);
if (!browser) {
  console.error('Chromium not found. Install it, or load dist/ manually via chrome://extensions → Load unpacked.');
  process.exit(1);
}

const env = { ...process.env, SOURCEMAP: 'true' };
if (spawnSync('npx', ['vite', 'build'], { stdio: 'inherit', env }).status !== 0) process.exit(1);
if (!existsSync(resolve(dist, 'manifest.json'))) throw new Error('dist/manifest.json missing after build');
if (spawnSync('node', ['scripts/finalize-manifest.mjs'], { stdio: 'inherit' }).status !== 0) process.exit(1);
if (spawnSync('node', ['scripts/validate-manifest.mjs'], { stdio: 'inherit' }).status !== 0) process.exit(1);

// Chromium caches an extension's service worker until the version changes, so a
// rebuilt dist/ would keep running old background code. Give every test build a
// unique 4-part version (store builds via `npm run package` keep the real one).
function stampDevVersion() {
  const path = resolve(dist, 'manifest.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  const base = String(manifest.version).split('.').slice(0, 3).join('.');
  manifest.version = `${base}.${Math.floor(Date.now() / 1000) % 65535}`;
  manifest.version_name = `${base}-dev`;
  writeFileSync(path, JSON.stringify(manifest, null, 2));
  return manifest.version;
}
console.log(`dev version ${stampDevVersion()}`);

// A previous chrome.runtime.reload() on a command-line extension leaves it
// disabled in the test profile; clear that so --load-extension enables it again.
function clearDisabledState() {
  const prefs = resolve(profile, 'Default', 'Preferences');
  if (!existsSync(prefs)) return;
  try {
    const data = JSON.parse(readFileSync(prefs, 'utf8'));
    const settings = data.extensions?.settings ?? {};
    let changed = false;
    for (const entry of Object.values(settings)) {
      if (entry?.path === dist && (entry.disable_reasons?.length || entry.state === 0)) {
        entry.disable_reasons = [];
        delete entry.state;
        changed = true;
      }
    }
    if (changed) writeFileSync(prefs, JSON.stringify(data));
  } catch {
    /* profile busy or unreadable: Chromium will show the extension state as-is */
  }
}

const running = spawnSync('pgrep', ['-f', `user-data-dir=${profile}`]).status === 0;
if (running) {
  console.log('\nThe test Chromium is already open. Close it (or run `npm run try -- --restart`) so the new build loads.');
  if (!process.argv.includes('--restart')) process.exit(0);
  spawnSync('pkill', ['-f', `^[^ ]*chromium[^ ]* --user-data-dir=${profile}`]);
  await new Promise((done) => setTimeout(done, 2500));
}
clearDisabledState();
// Chromium keeps serving the previously cached extension service worker even
// after a version bump when loaded with --load-extension. Dropping the test
// profile's service-worker cache forces the fresh background code to register.
rmSync(resolve(profile, 'Default', 'Service Worker'), { recursive: true, force: true });

if (watch) {
  // Rebuild in the background. After each rebuild, click ↻ on the extension card at
  // chrome://extensions (that re-registers the background worker), then reload the Odoo tab.
  spawn('npx', ['vite', 'build', '--watch'], { stdio: 'inherit', env });
}

mkdirSync(profile, { recursive: true });
const args = [
  `--user-data-dir=${profile}`,
  `--disable-extensions-except=${dist}`,
  `--load-extension=${dist}`,
  '--no-first-run',
  '--no-default-browser-check',
  // Optional local CDP port for automated checks (OWB_CDP_PORT=9333 npm run try).
  ...(process.env.OWB_CDP_PORT ? [`--remote-debugging-port=${process.env.OWB_CDP_PORT}`] : []),
  odooUrl
];
console.log(`\nOpening ${browser} with the extension loaded from dist/ → ${odooUrl}`);
const child = spawn(browser, args, { stdio: 'ignore', detached: !watch });
if (!watch) child.unref();
