import { useEffect, useState } from 'react';
import type { EntitlementSnapshot, LicenseTier } from '@/messaging/protocol';
import { BILLING } from '@/config/billing';
import { isSiteDisabled, setSiteDisabled } from '@/storage/sites';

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

function TurnedOffCard({ host, onTurnOn }: { host: string; onTurnOn: () => void }) {
  return (
    <div className="rounded-xl border border-white/10 bg-slate-800/60 p-4">
      <h2 className="text-base font-semibold">Workbench is off on {host}</h2>
      <p className="mt-1 text-xs leading-relaxed text-slate-300">You switched it off for this site. Turn it back on to get the ⚙ button here.</p>
      <button onClick={onTurnOn} className="mt-3 w-full rounded-lg bg-brand-500 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700">
        Turn on for {host}
      </button>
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
  const [site, setSite] = useState<{ origin: string; allowed: boolean; disabled: boolean; tabId?: number } | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const [grouping, setGrouping] = useState<{ title: string; count: number; joins: boolean } | undefined>();

  useEffect(() => {
    void send<{ attached?: boolean }>({ type: 'DEBUG_GET_STATE', timestamp: Date.now() })
      .then((state) => setAttached(Boolean(state?.attached)))
      .catch(() => undefined);
    void send<{ entitlements?: EntitlementSnapshot }>({ type: 'ENTITLEMENTS_GET', timestamp: Date.now() })
      .then((response) => setTier(response?.entitlements?.tier ?? 'free'))
      .catch(() => undefined);
    void chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
      if (!tab?.url || !/^https?:/.test(tab.url)) return;
      const origin = new URL(tab.url).origin;
      // Not allowed only when the user restricted site access in Chrome's settings.
      const allowed = await chrome.permissions.contains({ origins: [pattern(origin)] });
      setSite({ origin, allowed, disabled: await isSiteDisabled(origin), tabId: tab.id });
      if (typeof tab.id !== 'number') return;
      const plan = await send<{ title?: string; count?: number; joins?: boolean }>({ type: 'OWB_GROUP_DESCRIBE', tabId: tab.id }).catch(() => undefined);
      if (plan?.title && plan.count) setGrouping({ title: plan.title, count: plan.count, joins: Boolean(plan.joins) });
    });
  }, []);

  const toggleDebug = async () => {
    setBusy(true);
    try {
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

  const duplicateTab = async () => {
    if (typeof site?.tabId !== 'number') return;
    // The copy opens next to this tab (and in its group); the new page offers grouping if useful.
    await chrome.tabs.duplicate(site.tabId);
    window.close();
  };

  const groupTabs = async () => {
    if (typeof site?.tabId !== 'number') return;
    const response = await send<{ ok?: boolean; error?: string }>({ type: 'OWB_GROUP_APPLY', tabId: site.tabId }).catch(() => undefined);
    if (response?.ok) window.close();
    else setNote(response?.error ?? 'Could not group these tabs.');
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
        <h1 className="flex items-center gap-2 text-lg font-semibold"><img src="/icons/48.png" alt="" className="h-6 w-6 rounded-md" />Workbench</h1>
        <span className={`rounded-full px-2 py-1 text-xs ${tier !== 'free' ? 'bg-brand-500/30 text-brand-100' : 'bg-slate-700/60 text-slate-300'}`}>
          {TIER_LABEL[tier]}
        </span>
      </div>

      {site?.disabled ? (
        <TurnedOffCard
          host={new URL(site.origin).host}
          onTurnOn={async () => {
            await setSiteDisabled(site.origin, false);
            if (typeof site.tabId === 'number') await chrome.tabs.reload(site.tabId);
            window.close();
          }}
        />
      ) : site && !site.allowed ? (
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
          <div className="flex gap-2">
            <button onClick={duplicateTab} className="flex-1 rounded-lg border border-white/10 px-3 py-2 text-left hover:bg-slate-800" title="Open a copy of this tab next to it">
              ⧉ Duplicate tab
            </button>
            {grouping ? (
              <button
                onClick={groupTabs}
                className="flex-1 rounded-lg border border-white/10 px-3 py-2 text-left hover:bg-slate-800"
                title={grouping.joins ? `Move ${grouping.count} more tab(s) into the “${grouping.title}” group` : `Put the ${grouping.count} tabs of this site in one group`}
              >
                ▣ {grouping.joins ? 'Add to group' : `Group ${grouping.count} tabs`}
              </button>
            ) : null}
          </div>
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
