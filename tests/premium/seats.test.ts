// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../../server/api/verify';

const KEY = 'TEAM-KEY-123456';
const device = (n: number) => `device-${String(n).padStart(12, '0')}`;

let metadata: Record<string, unknown>;
let patches: Array<Record<string, unknown>>;

function call(body: Record<string, unknown>, ip = '10.0.0.1') {
  return POST(new Request('https://x/api/verify', { method: 'POST', headers: { 'x-forwarded-for': ip }, body: JSON.stringify(body) })).then((r) => r.json());
}

beforeEach(() => {
  metadata = { other: 'kept' };
  patches = [];
  process.env.WHOP_API_KEY = 'test';
  process.env.WHOP_BUSINESS_IDS = 'plan_team';
  process.env.WHOP_PRO_IDS = 'plan_pro';
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body));
      patches.push(body);
      metadata = body.metadata;
      return new Response('{}', { status: 200 });
    }
    return new Response(JSON.stringify({ id: 'mem_1', status: 'active', license_key: KEY, plan: { id: 'plan_team' }, metadata }), { status: 200 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('Team seat cap', () => {
  it('admits 5 people, refuses the 6th, and frees a seat on release', async () => {
    for (let n = 1; n <= 5; n++) {
      const result = await call({ licenseKey: KEY, deviceId: device(n) }, `10.0.1.${n}`);
      expect(result).toMatchObject({ valid: true, tier: 'business', seats: { used: n, limit: 5 } });
    }
    // Existing member re-checks without using another seat.
    expect(await call({ licenseKey: KEY, deviceId: device(3) }, '10.0.2.1')).toMatchObject({ valid: true, seats: { used: 5 } });
    expect(await call({ licenseKey: KEY, deviceId: device(6) }, '10.0.2.2')).toMatchObject({ valid: false, error: 'seat_limit' });

    await call({ licenseKey: KEY, deviceId: device(2), action: 'release' }, '10.0.2.3');
    expect(await call({ licenseKey: KEY, deviceId: device(6) }, '10.0.2.4')).toMatchObject({ valid: true, seats: { used: 5 } });
    // Whop replaces metadata wholesale: unrelated keys must survive.
    expect(metadata.other).toBe('kept');
  });

  it('requires a device id for seat-limited plans and keeps Pro unlimited by default', async () => {
    expect(await call({ licenseKey: KEY }, '10.0.3.1')).toMatchObject({ valid: false, error: 'device_required' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ id: 'mem_2', status: 'active', license_key: KEY, plan: { id: 'plan_pro' }, metadata: {} }))));
    expect(await call({ licenseKey: KEY }, '10.0.3.2')).toEqual({ valid: true, tier: 'pro' });
  });
});
