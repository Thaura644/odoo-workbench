/**
 * Billing endpoints, overridable at build time via Vite env
 * (VITE_LICENSE_VERIFY_URL, VITE_WHOP_CHECKOUT_URL, VITE_WHOP_MANAGE_URL).
 */
const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};

export const BILLING = {
  /** Serverless endpoint that validates a Whop license key (server/api/verify.ts). */
  verifyUrl: env.VITE_LICENSE_VERIFY_URL ?? 'https://odoo-workbench.vercel.app/api/verify',
  /** Team workspace API (server/api/team.ts). */
  teamUrl: env.VITE_TEAM_API_URL ?? 'https://odoo-workbench.vercel.app/api/team',
  /** Direct Whop checkouts per plan. */
  proCheckoutUrl: env.VITE_WHOP_PRO_CHECKOUT_URL ?? 'https://whop.com/checkout/plan_Z7cXSvdowu5nC',
  teamCheckoutUrl: env.VITE_WHOP_TEAM_CHECKOUT_URL ?? 'https://whop.com/checkout/plan_OKogs6k2IrSss',
  /** Yearly plans (two months free). Empty until the Whop plans exist; the UI hides the yearly option. */
  proAnnualCheckoutUrl: env.VITE_WHOP_PRO_ANNUAL_CHECKOUT_URL ?? '',
  teamAnnualCheckoutUrl: env.VITE_WHOP_TEAM_ANNUAL_CHECKOUT_URL ?? '',
  /** Whop product page listing all plans. */
  checkoutUrl: env.VITE_WHOP_CHECKOUT_URL ?? 'https://whop.com/orbit-website-flax-vercel-app/odoo-workbench/',
  /** Where members manage or cancel their subscription. */
  manageUrl: env.VITE_WHOP_MANAGE_URL ?? 'https://whop.com/@me/settings/memberships/',
  /** Enterprise (SSO, SLA, custom integrations) is sold by contact, not checkout. */
  enterpriseUrl: env.VITE_ENTERPRISE_URL ?? 'mailto:thauram@proton.me?subject=Workbench%20Enterprise'
} as const;

/** Contact the developer, and the tip jar. */
export const CONTACT = {
  email: 'thauram@proton.me',
  coffeeUrl: 'https://buymeacoffee.com/thaura'
} as const;

/** Public price points shown in the UI; the Whop plans are the source of truth. */
export const PRICING = { pro: '$6/mo', team: '$20/mo', proAnnual: '$60/yr', teamAnnual: '$200/yr' } as const;
