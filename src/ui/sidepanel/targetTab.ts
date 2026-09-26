/**
 * The Odoo tab the panel works on: the active tab, or `?tab=<id>` when the panel
 * page is opened on its own (screenshots, testing).
 */
const override = Number(new URLSearchParams(location.search).get('tab')) || undefined;

export async function targetTab(): Promise<chrome.tabs.Tab | undefined> {
  if (override) return chrome.tabs.get(override).catch(() => undefined);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

/** Add the pinned tab id to a worker message when the panel targets a specific tab. */
export function forTab<T extends Record<string, unknown>>(message: T): T & { tabId?: number } {
  return override ? { ...message, tabId: override } : message;
}
