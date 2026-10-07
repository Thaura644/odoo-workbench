// Generates the Workbench logo: the mark (gear + inspection lens), the
// horizontal lockups, extension icons and the website favicon.
//   node scripts/build-logo.mjs        (needs rsvg-convert for the PNGs)
import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const PLUM_LIGHT = '#8e5f83';
const PLUM_DARK = '#4f2f47';
const TEAL = '#2bb5cf';

/** Gear outline centred on (cx, cy): `teeth` flat-topped teeth between radius `root` and `tip`. */
function gearPath(cx, cy, teeth, root, tip, toothShare = 0.46) {
  const step = (Math.PI * 2) / teeth;
  const half = (step * toothShare) / 2;
  // Teeth taper slightly so they read as a gear, not a star.
  const tipHalf = half * 0.78;
  const pt = (r, a) => `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
  let d = '';
  for (let i = 0; i < teeth; i++) {
    const a = i * step - Math.PI / 2;
    d += `${i === 0 ? 'M' : 'L'}${pt(root, a - half)} L${pt(tip, a - tipHalf)} L${pt(tip, a + tipHalf)} L${pt(root, a + half)} `;
    d += `A${root} ${root} 0 0 1 ${pt(root, a + step - half)} `;
  }
  return `${d}Z`;
}

/** The mark on a 128 grid. `small` simplifies it for 16–32 px. */
function mark({ small = false } = {}) {
  const teeth = small ? 6 : 8;
  const gear = small ? gearPath(64, 64, teeth, 34, 48, 0.5) : gearPath(64, 64, teeth, 33, 45);
  const hole = small ? 17 : 16;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" role="img" aria-label="Workbench for Odoo">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${PLUM_LIGHT}"/>
      <stop offset="1" stop-color="${PLUM_DARK}"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="30" fill="url(#bg)"/>
  <path d="${gear}" fill="#fff"/>
  <circle cx="64" cy="64" r="${hole}" fill="url(#bg)"/>
  <circle cx="64" cy="64" r="${small ? 7 : 6.5}" fill="${TEAL}"/>${
    small ? '' : `\n  <circle cx="64" cy="64" r="${hole - 5}" fill="none" stroke="${TEAL}" stroke-width="2" opacity=".55"/>`
  }
</svg>
`;
}

/** Mark + wordmark. `dark` is for dark backgrounds. */
function lockup({ dark = false } = {}) {
  const inner = mark().replace(/^<svg[^>]*>\n/, '').replace(/<\/svg>\n$/, '');
  const fg = dark ? '#f4eff6' : '#1e1b2e';
  const muted = dark ? '#c7a9bf' : '#714b67';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 128" role="img" aria-label="Workbench for Odoo">
  <g>${inner}</g>
  <text x="152" y="76" font-family="Inter, 'Segoe UI', system-ui, -apple-system, sans-serif" font-size="58" font-weight="700" letter-spacing="-1.5" fill="${fg}">Workbench</text>
  <text x="155" y="108" font-family="Inter, 'Segoe UI', system-ui, -apple-system, sans-serif" font-size="22" font-weight="600" letter-spacing="3" fill="${muted}">FOR ODOO</text>
</svg>
`;
}

mkdirSync('assets/logo', { recursive: true });
mkdirSync('public/icons', { recursive: true });
const files = {
  'assets/logo/workbench-mark.svg': mark(),
  'assets/logo/workbench-mark-small.svg': mark({ small: true }),
  'assets/logo/workbench-logo.svg': lockup(),
  'assets/logo/workbench-logo-dark.svg': lockup({ dark: true }),
  'server/public/logo.svg': mark()
};
for (const [path, svg] of Object.entries(files)) writeFileSync(path, svg);

const png = (svg, size, out) => {
  const result = spawnSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', out, svg]);
  if (result.status !== 0) throw new Error(`rsvg-convert failed for ${out}: ${result.stderr}`);
};
for (const size of [16, 32]) png('assets/logo/workbench-mark-small.svg', size, `public/icons/${size}.png`);
for (const size of [48, 128]) png('assets/logo/workbench-mark.svg', size, `public/icons/${size}.png`);
png('assets/logo/workbench-mark.svg', 512, 'assets/logo/workbench-mark-512.png');
spawnSync('rsvg-convert', ['-h', '256', '-o', 'assets/logo/workbench-logo.png', 'assets/logo/workbench-logo.svg']);
console.log('logo written: assets/logo/, public/icons/, server/public/logo.svg');
