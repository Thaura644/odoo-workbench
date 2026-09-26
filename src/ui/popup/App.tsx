import { useEffect, useState } from 'react';
import type { EntitlementSnapshot, LicenseTier } from '@/messaging/protocol';
import { BILLING } from '@/config/billing';

const TIER_LABEL: Record<LicenseTier, string> = { free: 'Free', pro: 'Pro', business: 'Team' };

async function send<T = Record<string, unknown>>(message: Record<string, unknown>): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

function pattern(origin: string): string {
  return `${new URL(origin).origin}/*`;
}

/** Ask Chrome for access to one Odoo site (must run inside a click handler). */
async function allowSite(origin: string): Promise<boolean> {
  try {
    return await chrome.permissions.request({ origins: [pattern(origin)] });
  } catch {
    return false;
  }
}

function AllowCard({ origin, onAllowed }: { origin: string; onAllowed: () => void }) {
  const [denied, setDenied] = useState(false);
  const host = new URL(origin).host;
  return (
    <div className="rounded-xl border border-brand-300/30 bg-slate-800/60 p-4">
      <div className="text-2xl" aria-hidden>⚙</div>
      <h2 className="mt-1 text-base font-semibold">Use Workbench on {host}?</h2>
      <p className="mt-1 text-xs leading-relaxed text-slate-300">
        Workbench only runs on the Odoo sites you allow. It never reads cookies or passwords, and nothing leaves your
        browser unless you share it.
      </p>
      <button
        onClick={async () => {
          const ok = await allowSite(origin);
          setDenied(!ok);
          if (ok) onAllowed();
        }}
        className="mt-3 w-full rounded-lg bg-brand-500 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700"
      >
        Allow on {host}
      </button>
      {denied ? <p className="mt-2 text-xs text-amber-300">Not allowed. You can try again any time.</p> : null}
    </div>
  );
}

/** Opened as a tab (…/popup/index.html?grant=<origin>&then=<url>) when a shared demo needs a new site. */
function GrantPage({ origin, then }: { origin: string; then?: string }) {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-950 p-6 text-slate-100">
      <div className="w-full max-w-sm">
        <AllowCard
          origin={origin}
          onAllowed={() => {
            if (then && /^https?:\/\//.test(then)) window.location.href = then;
          }}
        />
        <p className="mt-3 text-center text-xs text-slate-500">After allowing, the shared demo opens and the coach starts.</p>
      </div>
    </main>
  );
}

export function PopupApp() {
  const params = new URLSearchParams(location.search);
  const grant = params.get('grant');
  if (grant) {
    try {
      return <GrantPage origin={new URL(grant).origin} then={params.get('then') ?? undefined} />;
    } catch {
      /* malformed: fall through to the normal popup */
    }
  }
  return <MainPopup />;
}

function MainPopup() {
  const [attached, setAttached] = useState(false);
  const [tier, setTier] = useState<LicenseTier>('free');
  const [busy, setBusy] = useState(false);
  const [site, setSite] = useState<{ origin: string; allowed: boolean } | undefined>();
  const [note, setNote] = useState<string | undefined>();

  useEffect(() => {
    void send<{ attached?: boolean }>({ type: 'DEBUG_GET_STATE', timestamp: Date.now() })
      .then((state) => setAttached(Boolean(state?.attached)))
      .catch(() => undefined);
    void send<{ entitlements?: EntitlementSnapshot }>({ type: 'ENTITLEMENTS_GET', timestamp: Date.now() })
      .then((response) => setTier(response?.entitlements?.tier ?? 'free'))
      .catch(() => undefined);
    // Opening the popup grants activeTab, so the current tab's URL is readable here.
    void chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
      if (!tab?.url || !/^https?:/.test(tab.url)) return;
      const origin = new URL(tab.url).origin;
      const allowed = await chrome.permissions.contains({ origins: [pattern(origin)] });
      setSite({ origin, allowed });
    });
  }, []);

  const toggleDebug = async () => {
    setBusy(true);
    try {
      if (!attached && !(await chrome.permissions.contains({ permissions: ['debugger'] }))) {
        const granted = await chrome.permissions.request({ permissions: ['debugger'] }).catch(() => false);
        if (!granted) {
          setNote('Performance checks need Chrome’s debugger permission. Nothing is recorded without it.');
          return;
        }
      }
      const response = await send<{ ok?: boolean; error?: string }>({ type: attached ? 'DEBUG_DETACH' : 'DEBUG_ATTACH', timestamp: Date.now() });
      if (response?.ok === false) {
        setNote(response.error ?? 'Could not start the performance check');
        return;
      }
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

      {site && !site.allowed ? (
        <AllowCard
          origin={site.origin}
          onAllowed={() => {
            setSite({ ...site, allowed: true });
            setNote('Allowed. The ⚙ button now appears on this Odoo page.');
          }}
        />
      ) : (
        <div className="space-y-2 text-sm">
          <button onClick={openSidePanel} className="w-full rounded-lg bg-brand-500 px-3 py-2 text-left font-semibold text-white hover:bg-brand-700">
            Open Workbench panel
          </button>
          <button
            onClick={toggleDebug}
            disabled={busy}
            className={`w-full rounded-lg px-3 py-2 text-left text-white disabled:opacity-50 ${attached ? 'bg-amber-600' : 'bg-cyan-700'}`}
          >
            {attached ? '■ Stop performance check' : '🐞 Performance check'}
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
      )}
      {note ? <p className="mt-3 text-xs text-slate-300">{note}</p> : null}
    </main>
  );
}
