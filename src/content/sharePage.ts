/**
 * Runs only on the Workbench share page (odoo-workbench.vercel.app/s). Tells the
 * page the extension is installed and imports the demo when the user clicks
 * "Open in Odoo". The payload is in the URL fragment; it never leaves the browser.
 */
document.documentElement.dataset.owb = 'installed';
window.dispatchEvent(new CustomEvent('owb:installed'));

document.addEventListener('click', (event) => {
  const button = (event.target as Element | null)?.closest<HTMLButtonElement>('#owb-import');
  if (!button) return;
  event.preventDefault();
  const originInput = document.querySelector<HTMLInputElement>('#owb-origin');
  const status = document.querySelector<HTMLElement>('#owb-status');
  button.disabled = true;
  void chrome.runtime
    .sendMessage({
      type: 'DEMO_IMPORT',
      payload: location.hash,
      origin: originInput?.value.trim() || undefined,
      timestamp: Date.now()
    })
    .then((result: { ok?: boolean; error?: string; steps?: number; startUrl?: string }) => {
      if (status) {
        status.textContent = result?.ok
          ? `Saved to your demos (${result.steps} steps). ${result.startUrl ? 'Opening Odoo: the coach starts automatically.' : 'Open your Odoo tab and press Present in the Workbench panel.'}`
          : result?.error ?? 'Could not open this demo.';
        status.dataset.tone = result?.ok ? 'ok' : 'error';
      }
    })
    .catch(() => {
      if (status) status.textContent = 'Workbench did not respond. Reload this page and try again.';
    })
    .finally(() => {
      button.disabled = false;
    });
});
