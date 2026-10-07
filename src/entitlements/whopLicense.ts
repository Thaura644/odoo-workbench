import type { LicenseTier } from '@/messaging/protocol';
import type { LicenseVerifier } from './entitlements';

const CACHE_KEY = 'owb.licenseCache';
/** Re-validate against the server at most once a day. */
export const LICENSE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
/** Keep a previously valid license working this long when the server is unreachable. */
export const LICENSE_OFFLINE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export type SeatInfo = { used: number; limit: number };
export type LicenseCheck = { valid: boolean; tier: LicenseTier; seats?: SeatInfo; reason?: 'seat_limit' | 'removed' | 'invalid' | 'offline' };
type CacheEntry = LicenseCheck & { keyHash: string; checkedAt: number };

export type LicenseCacheStore = {
  read: () => Promise<CacheEntry | undefined>;
  write: (entry: CacheEntry) => Promise<void>;
};

const INSTALL_ID_KEY = 'owb.installId';

/** Anonymous, random per-install id used only to count license seats. */
export async function installId(): Promise<string> {
  try {
    const stored = (await chrome.storage.local.get(INSTALL_ID_KEY))[INSTALL_ID_KEY] as string | undefined;
    if (stored) return stored;
    const created = crypto.randomUUID();
    await chrome.storage.local.set({ [INSTALL_ID_KEY]: created });
    return created;
  } catch {
    return 'unknown-install-00000000';
  }
}

export const chromeLicenseCache: LicenseCacheStore = {
  read: async () => {
    try {
      const result = await chrome.storage.local.get(CACHE_KEY);
      return result[CACHE_KEY] as CacheEntry | undefined;
    } catch {
      return undefined;
    }
  },
  write: async (entry) => {
    try {
      await chrome.storage.local.set({ [CACHE_KEY]: entry });
    } catch {
      /* cache is best-effort */
    }
  }
};

async function hashKey(licenseKey: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(licenseKey));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Validates Whop license keys through our verify endpoint (the Whop API key
 * lives server-side only), with a daily cache and an offline grace period.
 */
export class WhopLicenseClient {
  private inflight?: Promise<LicenseCheck>;

  constructor(
    private readonly verifyUrl: string,
    private readonly cache: LicenseCacheStore = chromeLicenseCache,
    private readonly fetcher: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => number = Date.now,
    private readonly deviceId: () => Promise<string> = installId
  ) {}

  private last?: LicenseCheck;

  /** Result of the most recent check (seat usage, why a key was refused). */
  lastStatus(): LicenseCheck | undefined {
    return this.last;
  }

  /** Free this install's seat (called when the user removes their key). */
  async release(licenseKey: string): Promise<void> {
    this.last = undefined;
    await this.fetcher(this.verifyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ licenseKey, deviceId: await this.deviceId(), action: 'release' })
    }).catch(() => undefined);
    await this.cache.write({ valid: false, tier: 'free', keyHash: '', checkedAt: 0 });
  }

  check(licenseKey: string): Promise<LicenseCheck> {
    // Pro and Business verifiers run back to back; share one request.
    this.inflight ??= this.resolve(licenseKey)
      .then((result) => (this.last = result))
      .finally(() => {
        this.inflight = undefined;
      });
    return this.inflight;
  }

  private async resolve(licenseKey: string): Promise<LicenseCheck> {
    const keyHash = await hashKey(licenseKey);
    const cached = await this.cache.read();
    const sameKey = cached?.keyHash === keyHash;
    if (sameKey && this.now() - cached.checkedAt < LICENSE_CACHE_TTL_MS) {
      return { valid: cached.valid, tier: cached.tier, seats: cached.seats, reason: cached.reason };
    }

    try {
      const response = await this.fetcher(this.verifyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licenseKey, deviceId: await this.deviceId() })
      });
      if (response.status >= 500 || response.status === 429) throw new Error(`verify ${response.status}`);
      const body = (await response.json().catch(() => ({}))) as Partial<LicenseCheck> & { error?: string };
      const result: LicenseCheck = {
        valid: response.ok && body.valid === true,
        tier: body.tier === 'business' ? 'business' : body.tier === 'pro' ? 'pro' : 'free',
        seats: body.seats && typeof body.seats.used === 'number' && typeof body.seats.limit === 'number' ? body.seats : undefined
      };
      if (!result.valid) {
        result.tier = 'free';
        result.reason = body.error === 'seat_limit' ? 'seat_limit' : body.error === 'removed' ? 'removed' : 'invalid';
      }
      // A full team may free a seat any minute: don't cache that refusal.
      if (result.reason !== 'seat_limit') await this.cache.write({ ...result, keyHash, checkedAt: this.now() });
      return result;
    } catch {
      // Network/server failure: honour a recent valid result for the same key.
      if (sameKey && cached.valid && this.now() - cached.checkedAt < LICENSE_OFFLINE_GRACE_MS) {
        return { valid: true, tier: cached.tier, seats: cached.seats };
      }
      return { valid: false, tier: 'free', reason: 'offline' };
    }
  }

  verifiers(): { licenseVerifier: LicenseVerifier; businessVerifier: LicenseVerifier } {
    return {
      licenseVerifier: async (key) => (await this.check(key)).valid,
      businessVerifier: async (key) => {
        const result = await this.check(key);
        return result.valid && result.tier === 'business';
      }
    };
  }
}
