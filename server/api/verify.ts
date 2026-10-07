/**
 * POST /api/verify  { licenseKey, deviceId?, action?: 'verify' | 'release' }
 *   -> { valid, tier, seats?: { used, limit } }
 *
 * Seats: each Workbench install sends a random anonymous deviceId. Seat-limited
 * plans (Team = 5 people) record device ids on the Whop membership's metadata,
 * so no database is needed. "release" frees the caller's seat. When the team
 * store is configured, devices a Team admin removed can't take a seat again.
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

import { CORS, clientIp, isDeviceId, isLicenseKey, json, lookupMembership, throttled } from '../lib/whop.js';
import { isRemoved } from '../lib/team.js';

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST(request: Request): Promise<Response> {
  if (throttled(clientIp(request))) return json({ valid: false, tier: 'free', error: 'rate_limited' }, 429);

  let licenseKey: unknown;
  let deviceId: unknown;
  let action: unknown;
  try {
    ({ licenseKey, deviceId, action } = (await request.json()) as { licenseKey?: unknown; deviceId?: unknown; action?: unknown });
  } catch {
    return json({ valid: false, tier: 'free', error: 'bad_request' }, 400);
  }
  if (!isLicenseKey(licenseKey)) return json({ valid: false, tier: 'free', error: 'bad_key' }, 400);

  const lookup = await lookupMembership(licenseKey);
  if (!lookup.ok) return json({ valid: false, tier: 'free', ...(lookup.error ? { error: lookup.error } : {}) }, lookup.status);
  const { tier, seats, seatLimit: limit, saveSeats, id: membershipId } = lookup.membership;
  const device = isDeviceId(deviceId) ? deviceId : undefined;

  if (action === 'release') {
    if (device && seats.includes(device)) await saveSeats(seats.filter((id) => id !== device));
    return json({ valid: false, tier: 'free', released: true });
  }

  if (!limit) return json({ valid: true, tier });
  if (!device) return json({ valid: false, tier: 'free', error: 'device_required' }, 400);
  if (await isRemoved(membershipId, device)) return json({ valid: false, tier: 'free', error: 'removed' });
  if (seats.includes(device)) return json({ valid: true, tier, seats: { used: seats.length, limit } });
  if (seats.length >= limit) return json({ valid: false, tier: 'free', error: 'seat_limit', seats: { used: seats.length, limit } });

  const next = [...seats, device];
  const stored = await saveSeats(next);
  return json({ valid: true, tier, seats: { used: stored ? next.length : seats.length + 1, limit }, ...(stored ? {} : { warning: 'seats_not_stored' }) });
}
