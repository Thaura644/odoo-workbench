/**
 * Site access. Workbench has host access to http(s) sites, but only a tiny
 * detector runs everywhere: when it finds the Odoo web client, the worker
 * starts the full content script in that tab, unless the user switched
 * Workbench off for that site.
 */
import contentScript from '@/content/contentScript.ts?script&iife';
import odooDetector from '@/content/odooDetector.ts?script&iife';
import { isSiteDisabled } from '@/storage/sites';

const DETECTOR_ID = 'owb-detector';
/** Registration used by 1.0.0 (per-site content script); removed on update. */
const LEGACY_SCRIPT_ID = 'owb-odoo';
const SITE_MATCHES = ['https://*/*', 'http://*/*'];
const SHARE_PAGE = 'https://odoo-workbench.vercel.app/*';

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

/** False only when the user restricted Workbench's site access in Chrome's settings. */
export async function isSiteAllowed(url: string): Promise<boolean> {
  const pattern = originPattern(url);
  return pattern ? chrome.permissions.contains({ origins: [pattern] }) : false;
}

/** Register the Odoo detector on every site (idempotent). */
export async function syncContentScripts(): Promise<void> {
  const existing = await chrome.scripting.getRegisteredContentScripts();
  if (existing.some((script) => script.id === LEGACY_SCRIPT_ID)) {
    await chrome.scripting.unregisterContentScripts({ ids: [LEGACY_SCRIPT_ID] });
  }
  const script: chrome.scripting.RegisteredContentScript = {
    id: DETECTOR_ID,
    matches: SITE_MATCHES,
    excludeMatches: [SHARE_PAGE],
    js: [odooDetector],
    runAt: 'document_idle',
    persistAcrossSessions: true
  };
  if (existing.some((entry) => entry.id === DETECTOR_ID)) await chrome.scripting.updateContentScripts([script]);
  else await chrome.scripting.registerContentScripts([script]);
}

/** Look for Odoo in already-open tabs (after install, or when site access is granted) without a reload. */
export async function injectIntoOpenTabs(origins: string[] = SITE_MATCHES): Promise<void> {
  const tabs = origins.length ? await chrome.tabs.query({ url: origins }) : [];
  await Promise.all(
    tabs
      .filter((tab) => typeof tab.id === 'number' && !tab.url?.startsWith('https://odoo-workbench.vercel.app/'))
      .map((tab) => chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: [odooDetector] }).catch(() => undefined))
  );
}

/** The detector found Odoo in this tab: start Workbench there. */
export async function startWorkbenchInTab(tabId: number, url: string, frameId = 0): Promise<void> {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return;
  }
  if (await isSiteDisabled(origin)) return;
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: [contentScript] });
}
