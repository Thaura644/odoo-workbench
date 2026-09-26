import { useCallback, useEffect, useState } from 'react';
import type { PageProbe } from '@/background/pageProbe';

async function send<T = Record<string, unknown>>(message: Record<string, unknown>): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

type Metadata = { xmlid?: string; create_uid?: [number, string] | false; create_date?: string; write_uid?: [number, string] | false; write_date?: string };
export type TabId = 'home' | 'debug' | 'demo' | 'time' | 'plan';

async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function CopyRow({ label, value }: { label: string; value?: string | number }) {
  const [copied, setCopied] = useState(false);
  if (value === undefined || value === '') return null;
  return (
    <button
      onClick={() => void navigator.clipboard.writeText(String(value)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); })}
      className="group flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-white/5"
      title="Click to copy"
    >
      <span className="shrink-0 text-xs text-slate-400">{label}</span>
      <span className="truncate font-mono text-xs text-slate-100">
        {copied ? '✓ copied' : value}
        <span className="ml-1 text-slate-600 group-hover:text-slate-400">⧉</span>
      </span>
    </button>
  );
}

function ActionButton({ icon, title, hint, onClick, active }: { icon: string; title: string; hint: string; onClick: () => void; active?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition hover:-translate-y-0.5 ${
        active ? 'border-amber-400/60 bg-amber-500/15' : 'border-white/10 bg-slate-900 hover:border-brand-300/40'
      }`}
    >
      <span className="text-xl" aria-hidden>{icon}</span>
      <span className="text-sm font-semibold text-slate-100">{title}</span>
      <span className="text-[11px] leading-snug text-slate-400">{hint}</span>
    </button>
  );
}

export function HomeTab({ go }: { go: (tab: TabId, action?: 'startDebug' | 'startTimer' | 'startRecording') => void }) {
  const [page, setPage] = useState<PageProbe | undefined>();
  const [meta, setMeta] = useState<Metadata | undefined>();
  const [inspecting, setInspecting] = useState(false);
  const [note, setNote] = useState<string | undefined>();

  const refresh = useCallback(async () => {
    try {
      const response = await send<{ ok: boolean; page?: PageProbe; metadata?: Metadata }>({ type: 'PAGE_INFO', timestamp: Date.now() });
      setPage(response.page ?? { isOdoo: false });
      setMeta(response.metadata);
      const tab = await activeTab();
      if (tab?.id) {
        const state = (await chrome.tabs.sendMessage(tab.id, { type: 'OWB_INSPECTOR_STATE' }).catch(() => undefined)) as { on?: boolean } | undefined;
        setInspecting(Boolean(state?.on));
      }
    } catch {
      setPage({ isOdoo: false });
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onActivated = () => void refresh();
    const onUpdated = (_id: number, info: chrome.tabs.TabChangeInfo) => {
      if (info.status === 'complete' || info.url) void refresh();
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    // Odoo navigates client-side; poll lightly so the record info follows along.
    const timer = setInterval(refresh, 5000);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearInterval(timer);
    };
  }, [refresh]);

  const toggleInspector = async () => {
    const tab = await activeTab();
    if (!tab?.id) return;
    const response = (await chrome.tabs.sendMessage(tab.id, { type: 'OWB_INSPECTOR' }).catch(() => undefined)) as { on?: boolean } | undefined;
    if (!response) return setNote('Reload the Odoo tab once so Workbench can attach to it.');
    setInspecting(Boolean(response.on));
    setNote(response.on ? 'Hover any field in the page. Click one to copy its name. Press Esc to stop.' : undefined);
  };

  const setDevMode = async (mode: '' | '1' | 'assets') => {
    const tab = await activeTab();
    if (!tab?.id || !tab.url) return;
    const url = new URL(tab.url);
    if (mode) url.searchParams.set('debug', mode);
    else url.searchParams.delete('debug');
    await chrome.tabs.update(tab.id, { url: url.toString() });
  };

  const copyLink = async () => {
    const tab = await activeTab();
    if (!tab?.url) return;
    await navigator.clipboard.writeText(tab.url);
    setNote('Link to this page copied.');
  };

  if (page && !page.isOdoo) {
    return (
      <div className="space-y-3">
        <div className="rounded-xl border border-dashed border-white/15 bg-slate-900 p-5 text-center">
          <div className="text-3xl">🧭</div>
          <h2 className="mt-2 text-base font-semibold">Open an Odoo page</h2>
          <p className="mt-1 text-sm text-slate-400">
            Switch to a tab where you're logged in to Odoo (e.g. <span className="font-mono">/odoo</span> or <span className="font-mono">/web</span>). Workbench wakes up automatically.
          </p>
          <p className="mt-3 text-xs text-slate-500">Just installed? Reload your Odoo tab once.</p>
        </div>
      </div>
    );
  }

  const devMode = page?.debug ? (page.debug.includes('assets') ? 'assets' : '1') : '';
  const user = (value: Metadata['create_uid']) => (Array.isArray(value) ? value[1] : undefined);

  return (
    <div className="space-y-3">
      <section className="rounded-xl border border-white/10 bg-slate-900 p-3" data-tour="page">
        <div className="mb-1 flex items-center justify-between px-2">
          <h2 className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">This page</h2>
          <span className="text-[11px] text-slate-500">{page?.version ? `Odoo ${page.version}` : ''}</span>
        </div>
        {page?.model ? (
          <>
            <CopyRow label="Model" value={page.model} />
            <CopyRow label="Record ID" value={page.recordId} />
            <CopyRow label="XML ID" value={meta?.xmlid || undefined} />
            <CopyRow label="View" value={page.viewType} />
            <CopyRow label="Action" value={page.actionXmlId || page.actionName} />
            <CopyRow label="Database" value={page.db} />
            {meta?.write_date ? (
              <p className="px-2 pt-1 text-[11px] text-slate-500">
                Updated {meta.write_date} by {user(meta.write_uid) ?? '?'} · created by {user(meta.create_uid) ?? '?'}
              </p>
            ) : null}
          </>
        ) : (
          <p className="px-2 py-2 text-sm text-slate-400">{page ? 'Open a list or form view to see model and record details.' : 'Reading page…'}</p>
        )}
      </section>

      <div className="grid grid-cols-2 gap-2" data-tour="actions">
        <ActionButton icon="🔍" title={inspecting ? 'Stop inspecting' : 'Inspect fields'} hint="See technical names. Click to copy." onClick={() => void toggleInspector()} active={inspecting} />
        <ActionButton icon="🐞" title="Check performance" hint="Find slow calls and errors." onClick={() => go('debug', 'startDebug')} />
        <ActionButton icon="⏱" title="Track time" hint="Timer that knows your task." onClick={() => go('time', 'startTimer')} />
        <ActionButton icon="🎬" title="Record a demo" hint="Replay it step by step later." onClick={() => go('demo', 'startRecording')} />
      </div>

      <section className="rounded-xl border border-white/10 bg-slate-900 p-3" data-tour="devmode">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Developer mode</h2>
          <button onClick={() => void copyLink()} className="text-[11px] text-slate-400 hover:text-slate-200">🔗 Copy page link</button>
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-950/60 p-1 text-xs">
          {([['', 'Off'], ['1', 'On'], ['assets', 'With assets']] as const).map(([mode, label]) => (
            <button
              key={label}
              onClick={() => void setDevMode(mode)}
              className={`rounded-md px-2 py-1.5 ${devMode === mode ? 'bg-brand-500 font-semibold text-white' : 'text-slate-300 hover:bg-white/5'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {note ? <p className="rounded-lg bg-brand-500/15 px-3 py-2 text-xs text-brand-100">{note}</p> : null}
    </div>
  );
}
