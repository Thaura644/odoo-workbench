import { describe, expect, it, vi } from 'vitest';
import { EntitlementService } from '@/entitlements/entitlements';
import { LICENSE_CACHE_TTL_MS, LICENSE_OFFLINE_GRACE_MS, WhopLicenseClient, type LicenseCacheStore } from '@/entitlements/whopLicense';

function memoryCache(): LicenseCacheStore {
  let entry: Awaited<ReturnType<LicenseCacheStore['read']>>;
  return { read: async () => entry, write: async (next) => void (entry = next) };
}

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('WhopLicenseClient', () => {
  it('maps a pro license to pro features but not the business suite', async () => {
    const fetcher = vi.fn(async () => reply(200, { valid: true, tier: 'pro' }));
    const client = new WhopLicenseClient('https://verify.test', memoryCache(), fetcher as never);
    const { licenseVerifier, businessVerifier } = client.verifiers();
    const service = new EntitlementService(licenseVerifier, async () => 'KEY-123456', businessVerifier);

    const snapshot = await service.snapshot();
    expect(snapshot.tier).toBe('pro');
    expect(snapshot.features.find((f) => f.key === 'aiDiagnosis')?.enabled).toBe(true);
    expect(snapshot.features.find((f) => f.key === 'businessLicense')?.enabled).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('caches results for a day and re-checks afterwards', async () => {
    let now = 1_000;
    const fetcher = vi.fn(async () => reply(200, { valid: true, tier: 'business' }));
    const client = new WhopLicenseClient('https://verify.test', memoryCache(), fetcher as never, () => now);

    expect(await client.check('KEY-123456')).toEqual({ valid: true, tier: 'business' });
    now += LICENSE_CACHE_TTL_MS - 1;
    await client.check('KEY-123456');
    expect(fetcher).toHaveBeenCalledTimes(1);
    now += 2;
    await client.check('KEY-123456');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('keeps a valid license through outages within the grace period only', async () => {
    let now = 0;
    let online = true;
    const fetcher = vi.fn(async () => {
      if (!online) throw new Error('offline');
      return reply(200, { valid: true, tier: 'pro' });
    });
    const client = new WhopLicenseClient('https://verify.test', memoryCache(), fetcher as never, () => now);
    await client.check('KEY-123456');

    online = false;
    now = LICENSE_CACHE_TTL_MS + 1;
    expect((await client.check('KEY-123456')).valid).toBe(true);
    now = LICENSE_OFFLINE_GRACE_MS + 1;
    expect((await client.check('KEY-123456')).valid).toBe(false);
  });

  it('rejects invalid keys and does not reuse another key cache', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(reply(200, { valid: true, tier: 'pro' }))
      .mockResolvedValueOnce(reply(200, { valid: false, tier: 'free' }));
    const client = new WhopLicenseClient('https://verify.test', memoryCache(), fetcher as never);
    expect((await client.check('GOOD-123456')).valid).toBe(true);
    expect(await client.check('BAD-1234567')).toMatchObject({ valid: false, tier: 'free', reason: 'invalid' });
  });
});
