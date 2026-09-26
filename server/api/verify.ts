/**
 * POST /api/verify  { licenseKey, deviceId?, action?: 'verify' | 'release' }
 *   -> { valid, tier, seats?: { used, limit } }
 *
 * Seats: each Workbench install sends a random anonymous deviceId. Seat-limited
 * plans (Team = 5 people) record device ids on the Whop membership's metadata,
 * so no database is needed. "release" frees the caller's seat.
 *
 * Validates a Whop software license key with the Whop API. The Whop API key
 * stays here (Vercel env), never in the extension bundle.
 *
 * Env:
 *   WHOP_API_KEY            Account API key with member:basic:read
 *   WHOP_PRO_IDS            comma-separated Whop plan_/prod_ ids granting Pro
 *   WHOP_BUSINESS_IDS       comma-separated Whop plan_/prod_ ids granting Business
 *   WHOP_TEAM_SEATS         people per Team license (default 5)
 *   WHOP_PRO_SEATS          devices per Pro license (default 0 = unlimited)
 *
 * The API key also needs member:manage to store seats; without it seats are
 * not enforced (fail-open, so paying customers are never locked out).
 */

declare const process: { env: Record<string, string | undefined> };

const WHOP_API = 'https://api.whop.com/api/v1';
const ACCESS_STATUSES = new Set(['active', 'trialing', 'canceling', 'completed']);
const KEY_PATTERN = /^[A-Za-z0-9-]{6,64}$/;
const DEVICE_PATTERN = /^[A-Za-z0-9-]{16,64}$/;
const SEATS_FIELD = 'owb_seats';

// Best-effort per-instance throttle; Vercel Firewall rate limiting is the real guard.
const hits = new Map<string, { count: number; resetAt: number }>();
const LIMIT = 20;
const WINDOW_MS = 60_000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS }
  });
}

function idList(value: string | undefined): Set<string> {
  return new Set((value ?? '').split(',').map((id) => id.trim()).filter(Boolean));
}

function throttled(client: string): boolean {
  const now = Date.now();
  const entry = hits.get(client);
  if (!entry || entry.resetAt < now) {
    hits.set(client, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > LIMIT;
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST(request: Request): Promise<Response> {
  const apiKey = process.env.WHOP_API_KEY;
  if (!apiKey) return json({ valid: false, tier: 'free', error: 'not_configured' }, 503);

  const client = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  if (throttled(client)) return json({ valid: false, tier: 'free', error: 'rate_limited' }, 429);

  let licenseKey: unknown;
  let deviceId: unknown;
  let action: unknown;
  try {
    ({ licenseKey, deviceId, action } = (await request.json()) as { licenseKey?: unknown; deviceId?: unknown; action?: unknown });
  } catch {
    return json({ valid: false, tier: 'free', error: 'bad_request' }, 400);
  }
  // Membership ids (mem_...) also resolve on this endpoint; only accept real license keys.
  if (typeof licenseKey !== 'string' || !KEY_PATTERN.test(licenseKey) || licenseKey.startsWith('mem_')) {
    return json({ valid: false, tier: 'free', error: 'bad_key' }, 400);
  }

  const response = await fetch(`${WHOP_API}/memberships/${encodeURIComponent(licenseKey)}`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' }
  });
  if (response.status === 404 || response.status === 400) return json({ valid: false, tier: 'free' });
  if (!response.ok) return json({ valid: false, tier: 'free', error: 'upstream' }, 502);

  const membership = (await response.json()) as {
    id?: string;
    metadata?: Record<string, unknown> | null;
    status?: string;
    license_key?: string | null;
    plan?: { id?: string } | null;
    product?: { id?: string } | null;
  };

  if (membership.license_key !== licenseKey || !ACCESS_STATUSES.has(membership.status ?? '')) {
    return json({ valid: false, tier: 'free' });
  }

  const ids = [membership.plan?.id, membership.product?.id].filter((id): id is string => Boolean(id));
  const business = idList(process.env.WHOP_BUSINESS_IDS);
  const pro = idList(process.env.WHOP_PRO_IDS);
  const tier = ids.some((id) => business.has(id)) ? 'business' : ids.some((id) => pro.has(id)) ? 'pro' : undefined;
  if (!tier) return json({ valid: false, tier: 'free' });

  const limit = Number(tier === 'business' ? process.env.WHOP_TEAM_SEATS ?? 5 : process.env.WHOP_PRO_SEATS ?? 0) || 0;
  const device = typeof deviceId === 'string' && DEVICE_PATTERN.test(deviceId) ? deviceId : undefined;
  const metadata = membership.metadata ?? {};
  const seats = String(metadata[SEATS_FIELD] ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);

  const saveSeats = async (next: string[]): Promise<boolean> => {
    if (!membership.id) return false;
    const update = await fetch(`${WHOP_API}/memberships/${encodeURIComponent(membership.id)}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      // Whop replaces metadata wholesale: merge with what's there.
      body: JSON.stringify({ metadata: { ...metadata, [SEATS_FIELD]: next.join(',') } })
    }).catch(() => undefined);
    return Boolean(update?.ok);
  };

  if (action === 'release') {
    if (device && seats.includes(device)) await saveSeats(seats.filter((id) => id !== device));
    return json({ valid: false, tier: 'free', released: true });
  }

  if (!limit) return json({ valid: true, tier });
  if (!device) return json({ valid: false, tier: 'free', error: 'device_required' }, 400);
  if (seats.includes(device)) return json({ valid: true, tier, seats: { used: seats.length, limit } });
  if (seats.length >= limit) return json({ valid: false, tier: 'free', error: 'seat_limit', seats: { used: seats.length, limit } });

  const next = [...seats, device];
  const stored = await saveSeats(next);
  return json({ valid: true, tier, seats: { used: stored ? next.length : seats.length + 1, limit }, ...(stored ? {} : { warning: 'seats_not_stored' }) });
}
