// Create (or find) the Pro and Team plans on the "Odoo Workbench" Whop product and
// wire their ids into the Vercel verify endpoint.
//
//   cd server && vercel env pull .env.local     # fetches WHOP_API_KEY you added in Vercel
//   node ../scripts/whop-setup.mjs              # run from server/ (reads .env.local)
//
// Idempotent: existing plans with the same title are reused, never duplicated.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const API = 'https://api.whop.com/api/v1';
const PRODUCT_ROUTE = process.env.WHOP_PRODUCT_ROUTE ?? 'odoo-workbench';
const COMPANY_ROUTE = process.env.WHOP_COMPANY_ROUTE ?? 'orbit-website-flax-vercel-app';
const PLANS = [
  { title: 'Pro', price: 6, envVar: 'WHOP_PRO_IDS' },
  { title: 'Team', price: 20, envVar: 'WHOP_BUSINESS_IDS' }
];

if (!process.env.WHOP_API_KEY && existsSync('.env.local')) {
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const match = line.match(/^WHOP_API_KEY="?([^"\n]+)"?$/);
    if (match) process.env.WHOP_API_KEY = match[1];
  }
}
const key = process.env.WHOP_API_KEY;
if (!key) {
  console.error('WHOP_API_KEY missing. Add it in Vercel (vercel env add WHOP_API_KEY production), then `vercel env pull .env.local`.');
  process.exit(1);
}

async function whop(method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} -> ${response.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : {};
}

const list = (payload) => payload.data ?? payload.products ?? payload.plans ?? (Array.isArray(payload) ? payload : []);

// Without account_id the products endpoint searches the public marketplace.
const company = await whop('GET', `/companies/${encodeURIComponent(COMPANY_ROUTE)}`);
console.log(`Business: ${company.title} (${company.id})`);
const products = list(await whop('GET', `/products?account_id=${company.id}&first=100`));
const product =
  products.find((item) => item.route === PRODUCT_ROUTE) ??
  products.find((item) => /odoo workbench/i.test(item.title ?? item.name ?? ''));
if (!product) {
  console.error(`No Whop product with route "${PRODUCT_ROUTE}". Found: ${products.map((p) => `${p.title} (${p.route})`).join(', ') || 'none'}`);
  process.exit(1);
}
console.log(`Product: ${product.title} (${product.id})`);

const existing = list(await whop('GET', `/plans?account_id=${company.id}&first=100`)).filter((item) => item.product?.id === product.id);
const ids = {};
for (const plan of PLANS) {
  let found = existing.find((item) => (item.title ?? '').toLowerCase() === plan.title.toLowerCase() && item.plan_type === 'renewal');
  if (found) {
    console.log(`✓ ${plan.title} plan exists: ${found.id}`);
  } else {
    found = await whop('POST', '/plans', {
      product_id: product.id,
      title: plan.title,
      plan_type: 'renewal',
      billing_period: 30,
      renewal_price: plan.price,
      initial_price: 0,
      currency: 'usd',
      visibility: 'visible',
      release_method: 'buy_now'
    });
    console.log(`+ Created ${plan.title} plan ($${plan.price}/mo): ${found.id}`);
  }
  ids[plan.envVar] = found.id;
  if (found.purchase_url) console.log(`  checkout: ${found.purchase_url}`);
}

// Store plan ids on the verify endpoint (replace any previous value).
for (const [name, value] of Object.entries(ids)) {
  try {
    execFileSync('vercel', ['env', 'rm', name, 'production', '--yes'], { stdio: 'ignore' });
  } catch {
    /* not set yet */
  }
  execFileSync('vercel', ['env', 'add', name, 'production'], { input: value, stdio: ['pipe', 'inherit', 'inherit'] });
  console.log(`Vercel env ${name}=${value}`);
}
console.log('\nDone. Redeploy with `vercel deploy --prod` so the endpoint picks up the plan ids.');
console.log('Remember: enable the Software Licensing experience on the product so buyers get license keys.');
