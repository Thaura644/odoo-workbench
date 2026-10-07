/**
 * POST /api/team  { licenseKey, deviceId, action, data? }
 *
 * Team plan workspace: members and admin controls, shared demo library,
 * shared tab workspaces and the usage dashboard. See server/lib/team.ts.
 *
 * Env (in addition to /api/verify's):
 *   KV_REST_API_URL, KV_REST_API_TOKEN   Upstash Redis (Vercel Marketplace)
 */

import { CORS, clientIp, isDeviceId, isLicenseKey, json, lookupMembership, throttled, type LookupResult } from '../lib/whop.js';
import { redis, storeConfigured } from '../lib/store.js';
import { handleTeam } from '../lib/team.js';

// Whop lookups are slow and rate-limited: reuse a result for a minute per key.
const lookups = new Map<string, { at: number; result: LookupResult }>();
const LOOKUP_TTL_MS = 60_000;

async function cachedLookup(licenseKey: string, deviceId: string): Promise<LookupResult> {
  const hit = lookups.get(licenseKey);
  // A teammate who just took a seat isn't in the cached seat list yet.
  const stale = hit?.result.ok && hit.result.membership.seats.length > 0 && !hit.result.membership.seats.includes(deviceId);
  if (hit && !stale && Date.now() - hit.at < LOOKUP_TTL_MS) return hit.result;
  const result = await lookupMembership(licenseKey);
  if (result.ok) lookups.set(licenseKey, { at: Date.now(), result });
  return result;
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST(request: Request): Promise<Response> {
  if (throttled(`team:${clientIp(request)}`, 120)) return json({ ok: false, error: 'rate_limited' }, 429);
  if (!storeConfigured()) return json({ ok: false, error: 'team_store_not_configured' }, 503);

  let body: { licenseKey?: unknown; deviceId?: unknown; action?: unknown; data?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ ok: false, error: 'bad_request' }, 400);
  }
  if (!isLicenseKey(body.licenseKey) || !isDeviceId(body.deviceId)) return json({ ok: false, error: 'bad_request' }, 400);

  const lookup = await cachedLookup(body.licenseKey, body.deviceId);
  if (!lookup.ok) return json({ ok: false, error: lookup.error ?? 'invalid_license' }, lookup.status === 200 ? 403 : lookup.status);

  try {
    const result = await handleTeam(lookup.membership, body.deviceId, { action: body.action, data: body.data }, {
      redis,
      now: Date.now,
      newId: () => crypto.randomUUID()
    });
    // A removed member just freed a seat: drop the cached seat list.
    if (body.action === 'member.remove') lookups.delete(body.licenseKey);
    return json(result.body, result.status);
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : 'team_error' }, 500);
  }
}
