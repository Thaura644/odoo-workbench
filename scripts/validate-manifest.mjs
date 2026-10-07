// Catch manifest mistakes Chrome only reports at load time.
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(process.argv[2] ?? 'dist/manifest.json', 'utf8'));
const errors = [];
const pattern = /^(\*|https?|file|ftp):\/\/(\*|\*\.[^/*]+|[^/*]+)(\/.*)$/;

const check = (where, list = []) =>
  list.forEach((value) => {
    if (value !== '<all_urls>' && !pattern.test(value)) errors.push(`${where}: invalid match pattern "${value}"`);
  });

check('host_permissions', manifest.host_permissions);
check('optional_host_permissions', manifest.optional_host_permissions);
(manifest.content_scripts ?? []).forEach((script, index) => check(`content_scripts[${index}].matches`, script.matches));
(manifest.web_accessible_resources ?? []).forEach((entry, index) =>
  (entry.matches ?? []).forEach((value) => {
    // Chrome requires the path of web_accessible_resources matches to be exactly "/*".
    if (!pattern.test(value) || !value.endsWith('/*') || value.replace(/^[^:]+:\/\/[^/]+/, '') !== '/*') {
      errors.push(`web_accessible_resources[${index}].matches: "${value}" must be origin + "/*"`);
    }
  })
);
// Chrome silently drops these from optional_permissions; chrome.permissions.request then always fails.
const NEVER_OPTIONAL = ['debugger', 'declarativeNetRequest', 'devtools', 'geolocation', 'mdns', 'proxy', 'tts', 'ttsEngine', 'wallpaper'];
(manifest.optional_permissions ?? [])
  .filter((name) => NEVER_OPTIONAL.includes(name))
  .forEach((name) => errors.push(`optional_permissions: "${name}" can't be optional in Chrome; list it under permissions`));
if ((manifest.description ?? '').length > 132) errors.push('description exceeds 132 characters');

if (errors.length) {
  console.error(`Manifest invalid:\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
console.log('manifest OK');
