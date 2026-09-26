// Post-build manifest cleanup for dist/.
// CRXJS exposes the dynamically registered Odoo content script to every site via
// web_accessible_resources. Injection through chrome.scripting doesn't need that,
// and exposing it lets any website detect the extension, so drop those entries
// (and any sourcemaps listed there).
import { readFileSync, writeFileSync } from 'node:fs';

const path = process.argv[2] ?? 'dist/manifest.json';
const manifest = JSON.parse(readFileSync(path, 'utf8'));
manifest.web_accessible_resources = (manifest.web_accessible_resources ?? [])
  .map((entry) => ({ ...entry, resources: entry.resources.filter((file) => file !== 'src/content/contentScript.js' && !file.endsWith('.map')) }))
  .filter((entry) => entry.resources.length > 0);
if (manifest.web_accessible_resources.length === 0) delete manifest.web_accessible_resources;
writeFileSync(path, JSON.stringify(manifest, null, 2));
console.log('manifest finalized');
