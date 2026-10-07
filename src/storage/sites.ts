/**
 * Odoo instances Workbench has seen, and the ones the user switched it off on.
 * Keyed by origin ("https://erp.example.com"). Shared by the worker, the
 * content script and the popup through chrome.storage.local.
 */
export const KNOWN_SITES_KEY = 'owb.sites.known';
export const DISABLED_SITES_KEY = 'owb.sites.disabled';

export type KnownSite = { firstSeen: number; db?: string };

export async function isSiteDisabled(origin: string): Promise<boolean> {
  const { [DISABLED_SITES_KEY]: disabled = [] } = await chrome.storage.local.get(DISABLED_SITES_KEY);
  return (disabled as string[]).includes(origin);
}

export async function setSiteDisabled(origin: string, off: boolean): Promise<void> {
  const { [DISABLED_SITES_KEY]: disabled = [] } = await chrome.storage.local.get(DISABLED_SITES_KEY);
  const others = (disabled as string[]).filter((entry) => entry !== origin);
  await chrome.storage.local.set({ [DISABLED_SITES_KEY]: off ? [...others, origin] : others });
}

/** Records the site and resolves true the first time it is seen. */
export async function markSiteSeen(origin: string, db?: string): Promise<boolean> {
  const { [KNOWN_SITES_KEY]: known = {} } = await chrome.storage.local.get(KNOWN_SITES_KEY);
  const sites = known as Record<string, KnownSite>;
  if (sites[origin]) return false;
  await chrome.storage.local.set({ [KNOWN_SITES_KEY]: { ...sites, [origin]: { firstSeen: Date.now(), db } } });
  return true;
}
