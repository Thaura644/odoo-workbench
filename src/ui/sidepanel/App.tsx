import { useCallback, useEffect, useRef, useState } from 'react';
import type { AiDiagnosis, DebugSnapshot, EntitlementSnapshot } from '@/messaging/protocol';
import { DemoSection } from './DemoSection';
import { LicenseSection } from './LicenseSection';
import { MicroLogSection } from './MicroLogSection';
import { HomeTab, type TabId } from './HomeTab';
import { Tour, useTour } from './Tour';
import { forTab, targetTab } from './targetTab';
import { normalizeModuleSettings } from '@/modules/registry/moduleRegistry';
import { PeakPerfSection } from './PeakPerfSection';
import { TeamSection } from './TeamSection';
import { WorkspacesSection } from './WorkspacesSection';
import { CONTACT } from '@/config/billing';
import { buildJsonReport, buildMarkdownReport, reportFileName } from '@/modules/debug/report';
import { downloadText } from '@/ui/download';

type ContextState = { title?: string; db?: string; route?: string; model?: string };

const numberFormat = (value: number | undefined): string =>
  typeof value === 'number' ? value.toLocaleString() : '—';

const bytesFormat = (value: number | undefined): string => {
  if (typeof value !== 'number' || value <= 0) return '0 KB';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(value / 1000))} KB`;
};

const severityStyle: Record<string, string> = {
  critical: 'bg-red-500/15 text-red-300 border-red-500/30',
  warning: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  info: 'bg-sky-500/15 text-sky-300 border-sky-500/30'
};

async function send<T = Record<string, unknown>>(message: Record<string, unknown>): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

function MetricTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-white/10 bg-slate-900/60 p-3">
      <div className="text-[10px] uppercase tracking-[0.2em] text-slate-400">{label}</div>
      <div className="mt-1 text-lg font-semibold text-slate-100">{value}</div>
      {hint ? <div className="text-[10px] text-slate-500">{hint}</div> : null}
    </div>
  );
}

function DevSection({ autoStart = false }: { autoStart?: boolean }) {
  const [attached, setAttached] = useState(false);
  const [snapshot, setSnapshot] = useState<DebugSnapshot | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const refreshState = useCallback(async () => {
    try {
      const state = await send<{ attached?: boolean }>({ type: 'DEBUG_GET_STATE', timestamp: Date.now() });
      setAttached(Boolean(state?.attached));
    } catch {
      setAttached(false);
    }
  }, []);

  useEffect(() => {
    void refreshState();
    const timer = setInterval(refreshState, 4000);
    return () => clearInterval(timer);
  }, [refreshState]);

  const toggleDebug = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (attached) {
        // Stopping returns the final snapshot directly — the session is gone
        // afterwards, so a follow-up snapshot request would fail.
        const response = await send<{ ok: boolean; error?: string; snapshot?: DebugSnapshot }>({
          type: 'DEBUG_DETACH', timestamp: Date.now()
        });
        if (!response.ok) setError(response.error ?? 'Detach failed');
        setAttached(false);
        if (response.snapshot) setSnapshot(response.snapshot);
      } else {
        const response = await send<{ ok: boolean; error?: string }>({
          type: 'DEBUG_ATTACH', timestamp: Date.now()
        });
        if (!response.ok) setError(response.error ?? 'Debug attach failed');
        setAttached(response.ok);
      }
    } finally {
      setBusy(false);
    }
  };

  const refreshSnapshot = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const response = await send<{ ok: boolean; snapshot?: DebugSnapshot; error?: string }>({
        type: 'DEBUG_SNAPSHOT_REQUEST', timestamp: Date.now()
      });
      if (response.ok && response.snapshot) setSnapshot(response.snapshot);
      else if (!response.ok) setError(response.error ?? 'Snapshot unavailable');
    } finally {
      setBusy(false);
    }
  };

  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStart || autoStarted.current) return;
    autoStarted.current = true;
    void send<{ attached?: boolean }>({ type: 'DEBUG_GET_STATE', timestamp: Date.now() }).then((state) => {
      if (!state?.attached) void toggleDebug();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  const totals = snapshot?.totals;

  return (
    <section className="rounded-xl border border-white/10 bg-slate-900 p-4 shadow-soft">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-300">Performance check</h2>
        <span className={`rounded-full px-2 py-1 text-xs ${attached ? 'bg-amber-500/20 text-amber-200' : 'bg-slate-700/60 text-slate-300'}`}>
          {attached ? '● Watching' : 'Free'}
        </span>
      </div>

      <div className="flex gap-2">
        <button
          onClick={toggleDebug}
          disabled={busy}
          className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50 ${
            attached ? 'bg-amber-600 text-white' : 'bg-cyan-700 text-white'
          }`}
        >
          {attached ? '■ Stop & show results' : '▶ Start performance check'}
        </button>
        <button
          onClick={refreshSnapshot}
          disabled={busy || !snapshot}
          className="rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-200 disabled:opacity-40"
        >
          Refresh
        </button>
      </div>

      {!snapshot && !attached ? (
        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          Start the check, use Odoo normally for a minute (open records, filter lists), then stop. Chrome shows a
          "started debugging" bar while it runs; that's expected.
        </p>
      ) : null}
      {attached ? <p className="mt-2 text-xs text-amber-200">● Recording activity… click around in Odoo, then stop.</p> : null}
      {error ? <p className="mt-2 text-xs text-red-300">{error}</p> : null}

      {snapshot ? (
        <>
          <ReportExport snapshot={snapshot} />
          <div className="mt-4 grid grid-cols-3 gap-2">
            <MetricTile label="Requests" value={numberFormat(totals?.requestCount)} />
            <MetricTile label="Avg RPC" value={`${numberFormat(totals?.avgRequestMs)}ms`} hint={`p95 ${numberFormat(totals?.p95RequestMs)}ms`} />
            <MetricTile label="Slow" value={numberFormat(totals?.slowRequestCount)} hint={`>${'1.5'}s`} />
            <MetricTile label="Failed" value={numberFormat(totals?.failedRequestCount)} />
            <MetricTile label="Console err" value={numberFormat(totals?.errorCount)} />
            <MetricTile label="Cache" value={bytesFormat(totals?.cacheBytes)} />
            <MetricTile label="Avg FPS" value={numberFormat(totals?.avgFps)} />
            <MetricTile label="Max nodes" value={numberFormat(totals?.maxNodes)} />
            <MetricTile label="Issues" value={numberFormat(snapshot.issues.length)} />
          </div>

          {snapshot.issues.length > 0 ? (
            <ul className="mt-4 space-y-2">
              {snapshot.issues.slice(0, 6).map((issue) => (
                <li key={issue.id} className={`rounded-lg border p-3 text-xs ${severityStyle[issue.severity] ?? 'border-white/10'}`}>
                  <div className="font-semibold">{issue.title}</div>
                  <div className="mt-1 text-slate-300">{issue.detail}</div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-xs text-slate-400">No issues detected in this capture window.</p>
          )}
        </>
      ) : (
        <p className="mt-4 text-xs text-slate-400">
          Start Debug Watch, interact with Odoo for a few seconds, then stop to see the performance review.
        </p>
      )}
    </section>
  );
}

/** Send findings to a colleague or client: copy as Markdown, or download it. */
function ReportExport({ snapshot }: { snapshot: DebugSnapshot }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(buildMarkdownReport(snapshot));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const name = reportFileName(snapshot);
  return (
    <div className="mt-3 flex items-center gap-2 text-[11px]">
      <span className="text-slate-400">Report:</span>
      <button onClick={() => void copy()} className="rounded border border-white/10 px-2 py-0.5 text-slate-200 hover:bg-slate-800">
        {copied ? '✓ Copied' : 'Copy'}
      </button>
      <button
        onClick={() => downloadText(`${name}.md`, buildMarkdownReport(snapshot), 'text/markdown')}
        className="rounded border border-white/10 px-2 py-0.5 text-slate-200 hover:bg-slate-800"
      >
        ⬇ .md
      </button>
      <button
        onClick={() => downloadText(`${name}.json`, buildJsonReport(snapshot), 'application/json')}
        className="rounded border border-white/10 px-2 py-0.5 text-slate-200 hover:bg-slate-800"
      >
        ⬇ .json
      </button>
    </div>
  );
}

function AiSection({ proEnabled }: { proEnabled: boolean }) {
  const [endpoint, setEndpoint] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [diagnosis, setDiagnosis] = useState<AiDiagnosis | undefined>();

  const save = async () => {
    setStatus(undefined);
    const response = await send<{ ok: boolean; error?: string }>({
      type: 'AI_CONFIGURE', endpoint: endpoint || undefined, timestamp: Date.now()
    });
    setStatus(response.ok ? 'AI gateway saved' : response.error ?? 'Failed to save');
  };

  const diagnose = async () => {
    setStatus(undefined);
    setDiagnosis(undefined);
    const response = await send<{ ok: boolean; diagnosis?: AiDiagnosis; error?: string }>({
      type: 'AI_DIAGNOSE_REQUEST', timestamp: Date.now()
    });
    if (response.ok && response.diagnosis) setDiagnosis(response.diagnosis);
    else setStatus(response.error ?? 'AI diagnosis failed');
  };

  return (
    <section className="rounded-xl border border-white/10 bg-slate-900 p-4 shadow-soft">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-[0.2em] text-slate-300">AI Diagnosis</h2>
      <>
          <button
            onClick={diagnose}
            className="w-full rounded-lg bg-brand-500 px-3 py-2 text-sm font-medium text-white"
          >
            {proEnabled ? 'Explain latest debug snapshot' : 'Smart summary of latest snapshot (free)'}
          </button>
          {diagnosis ? (
            <div className="mt-3 space-y-2 rounded-lg border border-white/10 bg-slate-950/60 p-3 text-xs text-slate-300">
              <div className="flex items-center justify-between">
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wide ${
                    diagnosis.priority === 'high'
                      ? 'bg-red-500/20 text-red-300'
                      : diagnosis.priority === 'medium'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-emerald-500/20 text-emerald-300'
                  }`}
                >
                  {diagnosis.priority} priority
                </span>
                <span className="text-[10px] text-slate-500">{diagnosis.source === 'gateway' ? 'AI gateway' : 'offline summary'}</span>
              </div>
              <p className="whitespace-pre-wrap">{diagnosis.summary}</p>
              {diagnosis.actions.length > 0 ? (
                <ul className="list-disc space-y-1 pl-4">
                  {diagnosis.actions.map((action) => (
                    <li key={action}>{action}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {proEnabled ? (
            <div className="mt-3 flex gap-2">
              <input
                value={endpoint}
                onChange={(event) => setEndpoint(event.target.value)}
                placeholder="https://your-ai-gateway/endpoint"
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2 text-xs text-slate-200 placeholder:text-slate-500"
              />
              <button onClick={save} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-200">
                Save
              </button>
            </div>
          ) : (
            <p className="mt-3 text-[11px] text-slate-500">
              🔒 Full AI diagnosis via a configurable gateway is a Pro feature. All payloads are redacted before leaving
              the browser.
            </p>
          )}
        </>
      {status ? <p className="mt-2 text-xs text-slate-400">{status}</p> : null}
    </section>
  );
}

/** Per-site "show floating dock" switch; the dock listens to the same storage key. */
function DockToggle() {
  const [origin, setOrigin] = useState<string | undefined>();
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    void targetTab().then(async (tab) => {
      if (!tab?.url || !/^https?:/.test(tab.url)) return;
      const next = new URL(tab.url).origin;
      setOrigin(next);
      const stored = await chrome.storage.local.get(`owb.dock.${next}`);
      setHidden(Boolean((stored[`owb.dock.${next}`] as { hidden?: boolean } | undefined)?.hidden));
    });
  }, []);

  if (!origin) return null;
  const toggle = async (show: boolean) => {
    const key = `owb.dock.${origin}`;
    const stored = await chrome.storage.local.get(key);
    await chrome.storage.local.set({ [key]: { collapsed: true, side: 'right', bottom: 20, ...(stored[key] as object | undefined), hidden: !show } });
    setHidden(!show);
  };
  return (
    <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-slate-300">
      <span>Show floating dock on {new URL(origin).host}</span>
      <input type="checkbox" checked={!hidden} onChange={(event) => void toggle(event.target.checked)} className="h-4 w-4 accent-[#714b67]" />
    </label>
  );
}

const TABS: Array<{ id: TabId; icon: string; label: string }> = [
  { id: 'home', icon: '🏠', label: 'Home' },
  { id: 'debug', icon: '🐞', label: 'Debug' },
  { id: 'demo', icon: '🎬', label: 'Demo' },
  { id: 'time', icon: '⏱', label: 'Time' },
  { id: 'team', icon: '👥', label: 'Team' },
  { id: 'plan', icon: '⭐', label: 'Plan' }
];

const TIER_LABEL = { free: 'Free', pro: 'Pro', business: 'Team' } as const;

/** Whether the active tab is an Odoo backend page; undefined while checking. */
function useOdooTab(): boolean | undefined {
  const [isOdoo, setIsOdoo] = useState<boolean | undefined>();
  useEffect(() => {
    const check = async () => {
      const response = await send<{ page?: { isOdoo?: boolean } }>(forTab({ type: 'PAGE_INFO', timestamp: Date.now() })).catch(() => undefined);
      setIsOdoo(Boolean(response?.page?.isOdoo));
    };
    void check();
    const onActivated = () => void check();
    const onUpdated = (_id: number, info: chrome.tabs.TabChangeInfo) => {
      if (info.status === 'complete') void check();
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.windows?.onFocusChanged.addListener(onActivated);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.windows?.onFocusChanged.removeListener(onActivated);
    };
  }, []);
  return isOdoo;
}

function NotOdooOverlay() {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/95 p-6 backdrop-blur-sm" role="alertdialog" aria-modal="true" aria-labelledby="not-odoo-title">
      <div className="max-w-xs text-center">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-brand-500/20 text-3xl" aria-hidden>🧭</div>
        <h2 id="not-odoo-title" className="mt-4 text-lg font-semibold text-white">Open an Odoo tab</h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">
          Workbench works inside Odoo. Switch to a tab where you're logged in to Odoo and this panel unlocks automatically.
        </p>
        <div className="mt-4 rounded-xl border border-white/10 bg-slate-900 p-3 text-left text-xs leading-relaxed text-slate-300">
          <b className="text-white">Odoo open but still locked?</b> Workbench starts by itself on Odoo pages. If you switched it off for this site,
          click the Workbench icon <span aria-hidden>⚙</span> in Chrome's toolbar (🧩 if it isn't pinned) and choose <b className="text-white">Turn on</b>.
        </div>
      </div>
    </div>
  );
}

export function SidePanelApp() {
  const [tab, setTab] = useState<TabId>('home');
  const [pending, setPending] = useState<'startDebug' | 'startTimer' | 'startRecording' | undefined>();
  const [entitlements, setEntitlements] = useState<EntitlementSnapshot | undefined>();
  const [microLogOn, setMicroLogOn] = useState(true);
  const tour = useTour();
  const isOdoo = useOdooTab();
  const featureOn = (key: string) => entitlements?.features.find((feature) => feature.key === key)?.enabled ?? false;

  // The worker can ask the panel to open a specific tab (e.g. Debug from a shortcut).
  useEffect(() => {
    const apply = (value: unknown) => {
      if (value === 'debug' || value === 'demo' || value === 'time' || value === 'team' || value === 'plan' || value === 'home') {
        setTab(value);
        void chrome.storage.local.remove('owb.panel.tab');
      }
    };
    void chrome.storage.local.get('owb.panel.tab').then((result) => apply(result['owb.panel.tab']));
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && changes['owb.panel.tab']) apply(changes['owb.panel.tab'].newValue);
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, []);

  const loadModules = useCallback(async () => {
    const response = await send<{ settings?: unknown }>({ type: 'MODULE_GET_SETTINGS', timestamp: Date.now() }).catch(() => undefined);
    if (response?.settings) setMicroLogOn(normalizeModuleSettings(response.settings).modules.microLog.enabled);
  }, []);

  useEffect(() => {
    void send<{ ok: boolean; entitlements?: EntitlementSnapshot }>({ type: 'ENTITLEMENTS_GET', timestamp: Date.now() })
      .then((response) => {
        if (response?.entitlements) setEntitlements(response.entitlements);
      })
      .catch(() => undefined);
    void loadModules();
  }, [loadModules]);

  const go = useCallback((next: TabId, action?: 'startDebug' | 'startTimer' | 'startRecording') => {
    setTab(next);
    setPending(action);
  }, []);
  const showTab = useCallback((next: TabId) => setTab(next), []);

  const enableMicroLog = async () => {
    await send({ type: 'MODULE_TOGGLE', moduleId: 'microLog', enabled: true, timestamp: Date.now() });
    await loadModules();
  };

  const tier = entitlements?.tier ?? 'free';

  return (
    <main className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-slate-950/95 backdrop-blur">
        <div className="flex items-center justify-between px-4 pb-2 pt-3">
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-brand-500 text-sm" aria-hidden>⚙</span>
            <h1 className="text-base font-semibold">Workbench</h1>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => go('plan')} className={`rounded-full px-2 py-0.5 text-[11px] ${tier === 'free' ? 'bg-slate-800 text-slate-300' : 'bg-emerald-500/20 text-emerald-300'}`}>
              {TIER_LABEL[tier]}
            </button>
            <button onClick={tour.start} title="Show the tour" aria-label="Show the tour" className="grid h-7 w-7 place-items-center rounded-full border border-white/10 text-sm text-slate-300 hover:bg-white/5">
              ?
            </button>
          </div>
        </div>
        <nav className="grid grid-cols-6 px-1" role="tablist">
          {TABS.map((item) => (
            <button
              key={item.id}
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => go(item.id)}
              className={`flex flex-col items-center gap-0.5 border-b-2 py-2 text-[11px] ${
                tab === item.id ? 'border-brand-300 text-white' : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <span className="text-base" aria-hidden>{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      <div className="flex-1 space-y-3 p-3">
        {tab === 'home' ? <HomeTab go={go} /> : null}
        {tab === 'debug' ? (
          <>
            <DevSection autoStart={pending === 'startDebug'} />
            <PeakPerfSection proEnabled={featureOn('peakPerformance')} />
            <AiSection proEnabled={featureOn('aiDiagnosis')} />
          </>
        ) : null}
        {tab === 'demo' ? (
          <>
            <DemoSection />
            <WorkspacesSection proEnabled={featureOn('workspaces')} teamEnabled={featureOn('businessLicense')} />
          </>
        ) : null}
        {tab === 'team' ? <TeamSection teamEnabled={featureOn('businessLicense')} /> : null}
        {tab === 'time' ? (
          <MicroLogSection
            enabled={microLogOn}
            proEnabled={featureOn('aiDiagnosis')}
            teamEnabled={featureOn('businessLicense')}
            autoStart={pending === 'startTimer'}
            onEnable={() => void enableMicroLog()}
          />
        ) : null}
        {tab === 'plan' ? (
          <>
            <LicenseSection entitlements={entitlements} onChange={setEntitlements} />
            <section className="rounded-xl border border-white/10 bg-slate-900 p-4">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Settings</h2>
              <DockToggle />
              <button
                onClick={() => void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })}
                className="mt-3 flex w-full items-center justify-between text-xs text-slate-300 hover:text-white"
              >
                <span>Keyboard shortcuts (panel: Alt+Shift+O, debug: Alt+Shift+D)</span>
                <span className="text-slate-500">Change ›</span>
              </button>
              <div className="mt-3 flex gap-2 text-xs">
                <a href={`mailto:${CONTACT.email}?subject=Workbench%20for%20Odoo`} className="flex-1 rounded-lg border border-white/10 px-3 py-2 text-center text-slate-200 hover:bg-white/5">
                  ✉ Contact the developer
                </a>
                <a href={CONTACT.coffeeUrl} target="_blank" rel="noreferrer" className="flex-1 rounded-lg border border-white/10 px-3 py-2 text-center text-slate-200 hover:bg-white/5">
                  ☕ Buy me a coffee
                </a>
              </div>
            </section>
          </>
        ) : null}
      </div>

      {isOdoo === false ? <NotOdooOverlay /> : null}
      {tour.open && isOdoo ? <Tour onTab={showTab} onClose={tour.finish} /> : null}
    </main>
  );
}
