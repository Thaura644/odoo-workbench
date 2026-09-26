import { useEffect, useState } from 'react';
import type { EntitlementSnapshot, LicenseTier } from '@/messaging/protocol';
import { BILLING } from '@/config/billing';

const TIER_LABEL: Record<LicenseTier, string> = { free: 'Free', pro: 'Pro', business: 'Team' };

async function send<T = Record<string, unknown>>(message: Record<string, unknown>): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

export function PopupApp() {
  const [attached, setAttached] = useState(false);
  const [tier, setTier] = useState<LicenseTier>('free');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void send<{ attached?: boolean }>({ type: 'DEBUG_GET_STATE', timestamp: Date.now() })
      .then((state) => setAttached(Boolean(state?.attached)))
      .catch(() => undefined);
    void send<{ entitlements?: EntitlementSnapshot }>({ type: 'ENTITLEMENTS_GET', timestamp: Date.now() })
      .then((response) => setTier(response?.entitlements?.tier ?? 'free'))
      .catch(() => undefined);
  }, []);

  const toggleDebug = async () => {
    setBusy(true);
    try {
      await send({ type: attached ? 'DEBUG_DETACH' : 'DEBUG_ATTACH', timestamp: Date.now() });
      setAttached(!attached);
      window.close();
    } finally {
      setBusy(false);
    }
  };

  const openSidePanel = async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const windowId = tab?.windowId;
    if (typeof windowId === 'number') {
      await chrome.sidePanel.open({ windowId });
    }
    window.close();
  };

  return (
    <main className="w-72 bg-slate-900 p-4 text-slate-100">
      <div className="mb-3 flex items-center justify-between">
        <h1 className="text-lg font-semibold">Workbench</h1>
        <span className={`rounded-full px-2 py-1 text-xs ${tier !== 'free' ? 'bg-brand-500/30 text-brand-100' : 'bg-slate-700/60 text-slate-300'}`}>
          {TIER_LABEL[tier]}
        </span>
      </div>
      <div className="space-y-2 text-sm">
        <button
          onClick={toggleDebug}
          disabled={busy}
          className={`w-full rounded-lg px-3 py-2 text-left text-white disabled:opacity-50 ${
            attached ? 'bg-amber-600' : 'bg-cyan-700'
          }`}
        >
          {attached ? '■ Stop Debug Watch' : '🐞 Debug this tab'}
        </button>
        <button onClick={openSidePanel} className="w-full rounded-lg border border-white/10 px-3 py-2 text-left">
          Open side panel
        </button>
        <a
          href={tier === 'free' ? BILLING.proCheckoutUrl : BILLING.manageUrl}
          target="_blank"
          rel="noreferrer"
          className="block w-full rounded-lg border border-white/10 px-3 py-2 text-left"
        >
          {tier === 'free' ? '⭐ Upgrade to Pro · $6/mo' : 'Manage subscription'}
        </a>
      </div>
    </main>
  );
}
