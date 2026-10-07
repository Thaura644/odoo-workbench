/**
 * Tiny script that runs on every http(s) page. It only looks for the Odoo web
 * client and, when found, asks the worker to start Workbench in this tab. It
 * reads nothing else from the page.
 */
import { ODOO_WEB_CLIENT_SELECTOR, isOdooBackendPath } from '@/content/odooMarkers';

const found = () => Boolean(document.querySelector(ODOO_WEB_CLIENT_SELECTOR));

function report(): void {
  try {
    void chrome.runtime.sendMessage({ type: 'OWB_ODOO_DETECTED' }).catch(() => undefined);
  } catch {
    /* extension context invalidated after an update */
  }
}

function detect(): void {
  if (found()) return report();
  if (!isOdooBackendPath(location.pathname)) {
    // Not a backend URL: one late look covers redirects into the client, then stop.
    window.setTimeout(() => found() && report(), 5_000);
    return;
  }
  // The web client renders after load; slow servers (cold Odoo.sh builds) can take a while.
  const observer = new MutationObserver(() => {
    if (!found()) return;
    observer.disconnect();
    report();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.setTimeout(() => observer.disconnect(), 60_000);
}

// Registered for every site and also injected into open tabs at install: run once.
const detectorWindow = window as unknown as { __owbDetectorLoaded?: boolean };
if (!detectorWindow.__owbDetectorLoaded) {
  detectorWindow.__owbDetectorLoaded = true;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', detect, { once: true });
  else detect();
}
