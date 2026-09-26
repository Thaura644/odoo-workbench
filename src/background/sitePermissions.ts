/**
 * Per-site access. Workbench asks for each Odoo site when it is first used
 * (instead of "all websites" at install) and registers its content script only
 * on the sites the user allowed.
 */
import contentScript from '@/content/contentScript.ts?script&iife';

const SCRIPT_ID = 'owb-odoo';

/** "https://erp.example.com/…" → "https://erp.example.com/*" */
export function originPattern(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    return `${parsed.origin}/*`;
  } catch {
    return undefined;
  }
}

/** Sites the user allowed, excluding the extension's own share page. */
async function grantedOdooOrigins(): Promise<string[]> {
  const { origins = [] } = await chrome.permissions.getAll();
  return origins.filter((origin) => /^https?:\/\//.test(origin) && !origin.includes('odoo-workbench.vercel.app'));
}

export async function isSiteAllowed(url: string): Promise<boolean> {
  const pattern = originPattern(url);
  return pattern ? chrome.permissions.contains({ origins: [pattern] }) : false;
}

/** Keep the registered content script in line with the allowed sites. */
export async function syncContentScripts(): Promise<void> {
  const origins = await grantedOdooOrigins();
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  if (origins.length === 0) {
    if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
    return;
  }
  const script: chrome.scripting.RegisteredContentScript = {
    id: SCRIPT_ID,
    matches: origins,
    js: [contentScript],
    runAt: 'document_idle',
    persistAcrossSessions: true
  };
  if (existing.length) await chrome.scripting.updateContentScripts([script]);
  else await chrome.scripting.registerContentScripts([script]);
}

/** Start Workbench in already-open tabs of newly allowed sites (no reload needed). */
export async function injectIntoOpenTabs(origins: string[]): Promise<void> {
  const tabs = origins.length ? await chrome.tabs.query({ url: origins }) : [];
  await Promise.all(
    tabs
      .filter((tab) => typeof tab.id === 'number')
      .map((tab) => chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: [contentScript] }).catch(() => undefined))
  );
}
