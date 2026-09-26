import type { EntitlementSnapshot, FeatureKey } from '@/messaging/protocol';

const LICENSE_KEY = 'owb.licenseKey';

/**
 * Tier matrix per implementation.md §3:
 * - Free: debug watch, guided replay, demo recording, local scenarios.
 * - Pro: AI diagnosis, workspaces, scenario export/fixtures, peak performance.
 * - Business: full module suite (MicroLog, FastApprove, ContextSync).
 */
export const DEFAULT_ENTITLEMENTS: EntitlementSnapshot = {
  tier: 'free',
  source: 'default',
  features: [
    { key: 'debugMode', label: 'Debug Watch & performance review', tier: 'free', enabled: true },
    { key: 'replayEngine', label: 'Guided replay engine', tier: 'free', enabled: true },
    { key: 'aiDiagnosis', label: 'AI diagnosis of debug snapshots', tier: 'pro', enabled: false },
    { key: 'peakPerformance', label: 'Chrome Peak Performance: live monitoring & actions', tier: 'pro', enabled: false },
    { key: 'workspaces', label: 'Persistent multi-tab workspaces', tier: 'pro', enabled: false },
    { key: 'scenarioExport', label: 'Unlimited demos & share links', tier: 'pro', enabled: false },
    { key: 'businessLicense', label: 'Team suite: MicroLog timesheets, FastApprove, ContextSync', tier: 'business', enabled: false }
  ]
};

/** Storage access that degrades gracefully when chrome.* is unavailable (tests, UI previews). */
export async function readLicenseKeyFromChrome(): Promise<string | undefined> {
  try {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return undefined;
    const result = await chrome.storage.local.get(LICENSE_KEY);
    return result[LICENSE_KEY] as string | undefined;
  } catch {
    return undefined;
  }
}

export type LicenseKeyProvider = () => Promise<string | undefined>;

export type LicenseVerifier = (licenseKey: string) => Promise<boolean>;

export class EntitlementService {
  constructor(
    private readonly licenseVerifier?: LicenseVerifier,
    private readonly licenseKeyProvider: LicenseKeyProvider = readLicenseKeyFromChrome,
    private readonly businessVerifier?: LicenseVerifier
  ) {}

  async snapshot(): Promise<EntitlementSnapshot> {
    const licenseKey = await this.licenseKeyProvider();
    if (!licenseKey || !this.licenseVerifier) return DEFAULT_ENTITLEMENTS;

    try {
      const valid = await this.licenseVerifier(licenseKey);
      if (!valid) return DEFAULT_ENTITLEMENTS;

      // A business license unlocks everything; a plain pro license unlocks pro.
      let business = false;
      if (this.businessVerifier) {
        try {
          business = await this.businessVerifier(licenseKey);
        } catch {
          business = false;
        }
      }

      // Pro unlocks pro features; only Business unlocks the business suite.
      const tier = business ? 'business' : 'pro';
      return {
        tier,
        source: 'license',
        features: DEFAULT_ENTITLEMENTS.features.map((feature) => ({
          ...feature,
          enabled: feature.tier !== 'business' || business
        }))
      };
    } catch {
      return DEFAULT_ENTITLEMENTS;
    }
  }

  async isAllowed(feature: FeatureKey): Promise<boolean> {
    const state = await this.snapshot();
    return state.features.find((entry) => entry.key === feature)?.enabled ?? false;
  }

  async setLicenseKey(licenseKey: string | undefined): Promise<void> {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
    if (licenseKey === undefined) {
      await chrome.storage.local.remove(LICENSE_KEY);
      return;
    }
    await chrome.storage.local.set({ [LICENSE_KEY]: licenseKey });
  }
}
