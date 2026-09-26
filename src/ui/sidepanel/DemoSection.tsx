import { useCallback, useEffect, useState } from 'react';
import type { StoredScenario } from '@/modules/demo/demoService';
import type { DemoStep } from '@/modules/demo/demoEngine';
import { BILLING } from '@/config/billing';

async function send<T = Record<string, unknown>>(message: Record<string, unknown>): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

async function activeTabId(): Promise<number | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

const KIND_ICON: Record<string, string> = {
  navigate: '🧭', menu: '☰', button: '🔘', fill: '✏️', open: '📄', search: '🔎', filter: '⚗️', click: '👆', input: '✏️', route: '🧭', view: '🗂'
};

/** Older recordings (v1) only have raw fields; give them a readable line. */
function stepTitle(step: DemoStep): string {
  if (step.title) return step.title;
  if (step.kind === 'click') return step.label ? `Click “${step.label}”` : 'Click';
  if (step.kind === 'input') return step.value ? `Enter “${step.value}”` : 'Fill a field';
  if (step.kind === 'route') return 'Go to the next screen';
  return step.label ?? step.kind;
}

function StepEditor({ scenario, onChange }: { scenario: StoredScenario; onChange: (list: StoredScenario[]) => void }) {
  const [editing, setEditing] = useState<string | undefined>();
  const [draft, setDraft] = useState({ title: '', say: '' });

  const save = async (step: DemoStep) => {
    const response = await send<{ scenarios: StoredScenario[] }>({ type: 'DEMO_EDIT_STEP', scenarioId: scenario.id, stepId: step.id, title: draft.title, say: draft.say, timestamp: Date.now() });
    onChange(response.scenarios);
    setEditing(undefined);
  };
  const remove = async (step: DemoStep) => {
    const response = await send<{ scenarios: StoredScenario[] }>({ type: 'DEMO_REMOVE_STEP', scenarioId: scenario.id, stepId: step.id, timestamp: Date.now() });
    onChange(response.scenarios);
  };

  return (
    <ol className="mt-3 space-y-1.5">
      {scenario.steps.map((step, index) => (
        <li key={step.id} className="rounded-lg border border-white/10 bg-slate-950/50 p-2 text-xs">
          {editing === step.id ? (
            <div className="space-y-1.5">
              <input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} className="w-full rounded-md border border-white/10 bg-slate-900 px-2 py-1 text-slate-100" aria-label="Instruction" />
              <textarea value={draft.say} onChange={(event) => setDraft({ ...draft, say: event.target.value })} rows={2} placeholder="What to say to the client at this step (optional)" className="w-full rounded-md border border-white/10 bg-slate-900 px-2 py-1 text-slate-100 placeholder:text-slate-500" aria-label="Talk track" />
              <div className="flex gap-2">
                <button onClick={() => void save(step)} className="rounded-md bg-brand-500 px-2 py-1 font-semibold text-white">Save</button>
                <button onClick={() => setEditing(undefined)} className="rounded-md px-2 py-1 text-slate-400">Cancel</button>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-2">
              <span className="w-5 shrink-0 text-right text-slate-500">{index + 1}.</span>
              <span aria-hidden>{KIND_ICON[step.kind] ?? '•'}</span>
              <div className="min-w-0 flex-1">
                <div className="text-slate-100">{stepTitle(step)}</div>
                {step.say ? <div className="mt-0.5 italic text-brand-100/80">💬 {step.say}</div> : null}
              </div>
              <button onClick={() => { setEditing(step.id); setDraft({ title: stepTitle(step), say: step.say ?? '' }); }} title="Edit instruction and talk track" className="text-slate-500 hover:text-slate-200">✎</button>
              <button onClick={() => void remove(step)} title="Remove step" className="text-slate-500 hover:text-red-300">✕</button>
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

export function DemoSection() {
  const [recording, setRecording] = useState(false);
  const [stepCount, setStepCount] = useState(0);
  const [scenarios, setScenarios] = useState<StoredScenario[]>([]);
  const [title, setTitle] = useState('');
  const [open, setOpen] = useState<string | undefined>();
  const [message, setMessage] = useState<{ tone: 'info' | 'warn' | 'error'; text: string; confirm?: () => void; upgrade?: boolean; link?: string } | undefined>();
  const [confirmDelete, setConfirmDelete] = useState<string | undefined>();

  const refresh = useCallback(async () => {
    const [list, status] = await Promise.all([
      send<{ ok: boolean; scenarios: StoredScenario[] }>({ type: 'DEMO_LIST_SCENARIOS', timestamp: Date.now() }),
      send<{ recording?: boolean; steps?: number }>({ type: 'DEMO_RECORDING_STATUS', timestamp: Date.now() })
    ]);
    if (list.ok) setScenarios([...(list.scenarios ?? [])].reverse());
    setRecording(Boolean(status.recording));
    setStepCount(status.steps ?? 0);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 1500);
    return () => clearInterval(timer);
  }, [refresh]);

  const startRecording = async () => {
    setMessage(undefined);
    const response = await send<{ ok: boolean; error?: string; upgrade?: boolean }>({
      type: 'DEMO_START_RECORDING',
      title: title.trim() || `Demo ${new Date().toLocaleString()}`,
      timestamp: Date.now()
    });
    if (!response.ok) return setMessage({ tone: response.upgrade ? 'warn' : 'error', text: response.error ?? 'Could not start recording', upgrade: response.upgrade });
    setTitle('');
    await refresh();
  };

  const stopRecording = async () => {
    const response = await send<{ ok: boolean; scenario?: StoredScenario }>({ type: 'DEMO_STOP_RECORDING', timestamp: Date.now() });
    await refresh();
    if (response.scenario?.steps.length) {
      setOpen(response.scenario.id);
      setMessage({ tone: 'info', text: `Saved with ${response.scenario.steps.length} steps. Review the steps below, add talk-track notes (✎), then press Present.` });
    } else {
      setMessage({ tone: 'warn', text: 'Nothing was recorded. Start recording, then click through your demo in the Odoo tab.' });
    }
  };

  const present = async (scenario: StoredScenario, force = false) => {
    setMessage(undefined);
    const tabId = await activeTabId();
    if (!tabId) return;
    if (!force && scenario.baseline?.db) {
      const info = await send<{ page?: { db?: string } }>({ type: 'PAGE_INFO', timestamp: Date.now() }).catch(() => undefined);
      const db = info?.page?.db;
      if (db && db !== scenario.baseline.db) {
        return setMessage({
          tone: 'warn',
          text: `Safety check: this demo was recorded on database “${scenario.baseline.db}”, but this tab is on “${db}”.`,
          confirm: () => void present(scenario, true)
        });
      }
    }
    const response = (await chrome.tabs.sendMessage(tabId, { type: 'OWB_COACH_START', scenarioId: scenario.id }).catch(() => undefined)) as { ok?: boolean } | undefined;
    if (!response?.ok) setMessage({ tone: 'error', text: 'Could not start in this tab. Reload the Odoo tab and try again.' });
    else setMessage({ tone: 'info', text: 'Presenting in the Odoo tab: follow the card at the bottom of the page.' });
  };

  const [renaming, setRenaming] = useState<{ id: string; title: string } | undefined>();
  const rename = async () => {
    if (!renaming?.title.trim()) return setRenaming(undefined);
    const response = await send<{ scenarios: StoredScenario[] }>({ type: 'DEMO_RENAME', scenarioId: renaming.id, title: renaming.title.trim(), timestamp: Date.now() });
    setScenarios([...response.scenarios].reverse());
    setRenaming(undefined);
  };

  const share = async (scenario: StoredScenario) => {
    setMessage(undefined);
    const response = await send<{ ok: boolean; url?: string; error?: string; upgrade?: boolean; unlimited?: boolean; remaining?: number }>({
      type: 'DEMO_SHARE',
      scenarioId: scenario.id,
      timestamp: Date.now()
    });
    if (!response.ok || !response.url) {
      return setMessage({ tone: 'warn', text: response.error ?? 'Could not create a share link', upgrade: response.upgrade });
    }
    await navigator.clipboard.writeText(response.url).catch(() => undefined);
    setMessage({
      tone: 'info',
      link: response.url,
      text: `Share link copied. Anyone with Workbench can open it and replay “${scenario.title}” step by step.${
        response.unlimited ? '' : ` ${response.remaining} free share${response.remaining === 1 ? '' : 's'} left this 5-day window.`
      }`
    });
  };

  const remove = async (scenario: StoredScenario) => {
    setConfirmDelete(undefined);
    const response = await send<{ scenarios: StoredScenario[] }>({ type: 'DEMO_DELETE', scenarioId: scenario.id, timestamp: Date.now() });
    setScenarios([...response.scenarios].reverse());
  };

  const tone = { info: 'bg-brand-500/15 text-brand-100', warn: 'bg-amber-500/15 text-amber-200', error: 'bg-red-500/15 text-red-200' };

  return (
    <div className="space-y-3">
      <section className={`rounded-xl border p-4 ${recording ? 'border-red-500/40 bg-red-950/30' : 'border-white/10 bg-slate-900'}`}>
        {recording ? (
          <>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-red-200">● Recording · {stepCount} step{stepCount === 1 ? '' : 's'}</h2>
              <button onClick={() => void stopRecording()} className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white">■ Stop & save</button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-red-100/80">
              Do your demo in the Odoo tab now. Menus, buttons, fields you fill and screens you open are captured as plain-English steps.
            </p>
          </>
        ) : (
          <>
            <h2 className="text-sm font-semibold">Record a demo</h2>
            <div className="mt-2 flex gap-2">
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                onKeyDown={(event) => event.key === 'Enter' && void startRecording()}
                placeholder="Name, e.g. Quote to invoice"
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2 text-xs text-slate-200 placeholder:text-slate-500"
              />
              <button onClick={() => void startRecording()} className="rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white">● Record</button>
            </div>
            <ol className="mt-3 list-decimal space-y-1 pl-4 text-xs text-slate-400">
              <li>Press <b className="text-slate-200">Record</b> (or ● Rec on the page).</li>
              <li>Do the demo in Odoo exactly as you would for a client.</li>
              <li>Press <b className="text-slate-200">Stop</b>, review the steps and add what to say.</li>
              <li>Press <b className="text-slate-200">▶ Present</b>: a coach card guides you step by step and highlights where to click.</li>
            </ol>
          </>
        )}
      </section>

      {message ? (
        <div className={`rounded-lg px-3 py-2 text-xs ${tone[message.tone]}`}>
          {message.text}
          {message.confirm ? (
            <button onClick={message.confirm} className="ml-2 underline">Present anyway</button>
          ) : null}
          {message.upgrade ? (
            <a href={BILLING.proCheckoutUrl} target="_blank" rel="noreferrer" className="ml-2 font-semibold underline">Upgrade to Pro · $6/mo</a>
          ) : null}
          {message.link ? (
            <input readOnly value={message.link} onFocus={(event) => event.currentTarget.select()} className="mt-2 w-full rounded-md border border-white/10 bg-slate-950/60 px-2 py-1 font-mono text-[10px] text-slate-300" aria-label="Share link" />
          ) : null}
        </div>
      ) : null}

      <section>
        <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">My demos</h2>
        {scenarios.length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/10 p-4 text-center text-xs text-slate-500">No demos yet. Record your first one above.</p>
        ) : (
          <ul className="space-y-2">
            {scenarios.map((scenario) => (
              <li key={scenario.id} className="rounded-xl border border-white/10 bg-slate-900 p-3">
                <div className="flex items-start justify-between gap-2">
                  <button onClick={() => setOpen(open === scenario.id ? undefined : scenario.id)} className="min-w-0 text-left">
                    <div className="truncate text-sm font-semibold text-slate-100">{scenario.title}</div>
                    <div className="text-[11px] text-slate-500">
                      {scenario.shared ? '📥 shared · ' : ''}{scenario.steps.length} steps · {new Date(scenario.createdAt).toLocaleDateString()} {open === scenario.id ? '▾' : '▸'}
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    <button onClick={() => void share(scenario)} title="Copy a share link" aria-label="Share demo" className="rounded-lg border border-white/10 px-2 py-1.5 text-xs text-slate-200 hover:bg-white/5">🔗</button>
                    <button onClick={() => setConfirmDelete(confirmDelete === scenario.id ? undefined : scenario.id)} title="Delete demo" aria-label="Delete demo" className="rounded-lg border border-white/10 px-2 py-1.5 text-xs text-slate-300 hover:bg-red-500/10 hover:text-red-300">🗑</button>
                    <button onClick={() => void present(scenario)} className="rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700">▶ Present</button>
                  </div>
                </div>
                {confirmDelete === scenario.id ? (
                  <div className="mt-2 flex items-center justify-between rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-200">
                    <span>Delete “{scenario.title}” for good?</span>
                    <span className="flex gap-2">
                      <button onClick={() => setConfirmDelete(undefined)} className="text-slate-300">Cancel</button>
                      <button onClick={() => void remove(scenario)} className="rounded-md bg-red-600 px-2 py-1 font-semibold text-white">Delete</button>
                    </span>
                  </div>
                ) : null}
                {open === scenario.id ? (
                  <>
                    <StepEditor scenario={scenario} onChange={(list) => setScenarios([...list].reverse())} />
                    {renaming?.id === scenario.id ? (
                      <div className="mt-2 flex gap-2">
                        <input
                          autoFocus
                          value={renaming.title}
                          onChange={(event) => setRenaming({ id: scenario.id, title: event.target.value })}
                          onKeyDown={(event) => event.key === 'Enter' && void rename()}
                          className="min-w-0 flex-1 rounded-md border border-white/10 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                          aria-label="Demo name"
                        />
                        <button onClick={() => void rename()} className="rounded-md bg-brand-500 px-2 py-1 text-xs font-semibold text-white">Save</button>
                      </div>
                    ) : null}
                    <div className="mt-2 flex gap-3 text-[11px] text-slate-500">
                      <button onClick={() => setRenaming({ id: scenario.id, title: scenario.title })} className="hover:text-slate-200">Rename</button>
                      <button onClick={() => void remove(scenario)} className="hover:text-red-300">Delete demo</button>
                    </div>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
