/**
 * Whop license lookups shared by /api/verify and /api/team. The Whop API key
 * stays here (Vercel env), never in the extension bundle.
 */

declare const process: { env: Record<string, string | undefined> };

const WHOP_API = 'https://api.whop.com/api/v1';
const ACCESS_STATUSES = new Set(['active', 'trialing', 'canceling', 'completed']);
export const KEY_PATTERN = /^[A-Za-z0-9-]{6,64}$/;
export const DEVICE_PATTERN = /^[A-Za-z0-9-]{16,64}$/;
const SEATS_FIELD = 'owb_seats';

export type Tier = 'pro' | 'business';

export type Membership = {
  id: string;
  tier: Tier;
  /** Device ids holding a seat, in the order they joined. */
  seats: string[];
  seatLimit: number;
  saveSeats: (next: string[]) => Promise<boolean>;
};

export type LookupResult = { ok: true; membership: Membership } | { ok: false; status: number; error?: string };

function idList(value: string | undefined): Set<string> {
  return new Set((value ?? '').split(',').map((id) => id.trim()).filter(Boolean));
}

export function isLicenseKey(value: unknown): value is string {
  // Membership ids (mem_...) also resolve on the Whop endpoint; only accept real license keys.
  return typeof value === 'string' && KEY_PATTERN.test(value) && !value.startsWith('mem_');
}

export function isDeviceId(value: unknown): value is string {
  return typeof value === 'string' && DEVICE_PATTERN.test(value);
}

/** Resolve a license key to an active Workbench membership, or why not. */
export async function lookupMembership(licenseKey: string): Promise<LookupResult> {
  const apiKey = process.env.WHOP_API_KEY;
  if (!apiKey) return { ok: false, status: 503, error: 'not_configured' };

  const response = await fetch(`${WHOP_API}/memberships/${encodeURIComponent(licenseKey)}`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' }
  });
  if (response.status === 404 || response.status === 400) return { ok: false, status: 200 };
  if (!response.ok) return { ok: false, status: 502, error: 'upstream' };

  const membership = (await response.json()) as {
    id?: string;
    metadata?: Record<string, unknown> | null;
    status?: string;
    license_key?: string | null;
    plan?: { id?: string } | null;
    product?: { id?: string } | null;
  };
  if (membership.license_key !== licenseKey || !ACCESS_STATUSES.has(membership.status ?? '') || !membership.id) {
    return { ok: false, status: 200 };
  }

  const ids = [membership.plan?.id, membership.product?.id].filter((id): id is string => Boolean(id));
  const tier: Tier | undefined = ids.some((id) => idList(process.env.WHOP_BUSINESS_IDS).has(id))
    ? 'business'
    : ids.some((id) => idList(process.env.WHOP_PRO_IDS).has(id))
      ? 'pro'
      : undefined;
  if (!tier) return { ok: false, status: 200 };

  const metadata = membership.metadata ?? {};
  const seats = String(metadata[SEATS_FIELD] ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  const membershipId = membership.id;

  return {
    ok: true,
    membership: {
      id: membershipId,
      tier,
      seats,
      seatLimit: Number(tier === 'business' ? process.env.WHOP_TEAM_SEATS ?? 5 : process.env.WHOP_PRO_SEATS ?? 0) || 0,
      saveSeats: async (next) => {
        const update = await fetch(`${WHOP_API}/memberships/${encodeURIComponent(membershipId)}`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
          // Whop replaces metadata wholesale: merge with what's there.
          body: JSON.stringify({ metadata: { ...metadata, [SEATS_FIELD]: next.join(',') } })
        }).catch(() => undefined);
        return Boolean(update?.ok);
      }
    }
  };
}

// Best-effort per-instance throttle; Vercel Firewall rate limiting is the real guard.
const hits = new Map<string, { count: number; resetAt: number }>();

export function throttled(client: string, limit = 20, windowMs = 60_000): boolean {
  const now = Date.now();
  const entry = hits.get(client);
  if (!entry || entry.resetAt < now) {
    hits.set(client, { count: 1, resetAt: now + windowMs });
    return false;
  }
  entry.count += 1;
  return entry.count > limit;
}

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS }
  });
}

export function clientIp(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
}
