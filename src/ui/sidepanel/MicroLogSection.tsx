import { useCallback, useEffect, useRef, useState } from 'react';
import type { MicroLogSummary, MicroLogTimerState } from '@/messaging/protocol';

async function send<T = Record<string, unknown>>(message: Record<string, unknown>): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

function formatDuration(ms: number | undefined): string {
  if (!ms || ms <= 0) return '0:00';
  const totalMinutes = Math.floor(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}h` : `${minutes}m`;
}

const hoursFormat = (ms: number): string => `${(ms / 3_600_000).toFixed(1).replace(/\.0$/, '')}h`;

type TimerState = MicroLogTimerState & { today?: MicroLogSummary };

export function MicroLogSection({
  enabled,
  proEnabled,
  teamEnabled = false,
  autoStart = false,
  onEnable
}: {
  enabled: boolean;
  proEnabled: boolean;
  teamEnabled?: boolean;
  autoStart?: boolean;
  onEnable?: () => void;
}) {
  const [timer, setTimer] = useState<TimerState | undefined>();
  const [today, setToday] = useState<MicroLogSummary | undefined>();
  const [week, setWeek] = useState<Array<{ date: string; totalMs: number; billableMs: number }> | undefined>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [manual, setManual] = useState({ model: 'project.task', recordId: '', name: '', minutes: '30', description: '' });

  const refresh = useCallback(async () => {
    try {
      const state = await send<{ ok: boolean; timer?: TimerState; today?: MicroLogSummary }>({ type: 'MICROLOG_STATE', timestamp: Date.now() });
      if (state.ok) {
        setTimer(state.timer);
        setToday(state.today);
      }
    } catch {
      setTimer(undefined);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [enabled, refresh]);

  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStart || autoStarted.current || !enabled || timer === undefined || timer.active) return;
    autoStarted.current = true;
    void toggleTimer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, enabled, timer]);

  const toggleTimer = async () => {
    setBusy(true);
    setError(undefined);
    setStatus(undefined);
    try {
      if (timer?.active) {
        const response = await send<{ ok: boolean; recorded?: boolean; reason?: string; error?: string }>({ type: 'MICROLOG_STOP', timestamp: Date.now() });
        if (!response.ok) setError(response.error ?? 'Stop failed');
        else setStatus(response.recorded ? 'Session recorded — review it in the daily summary.' : response.reason ?? 'Session discarded (too short).');
      } else {
        const response = await send<{ ok: boolean; error?: string }>({ type: 'MICROLOG_START', timestamp: Date.now() });
        if (!response.ok) setError(response.error ?? 'Could not start the timer');
        else setStatus('Timer running — switch tasks in Odoo and MicroLog follows along.');
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const addManual = async () => {
    setBusy(true);
    setError(undefined);
    setStatus(undefined);
    try {
      const response = await send<{ ok: boolean; error?: string }>({
        type: 'MICROLOG_MANUAL_ENTRY',
        model: manual.model,
        recordId: Number(manual.recordId),
        name: manual.name || undefined,
        description: manual.description || undefined,
        minutes: Number(manual.minutes),
        timestamp: Date.now()
      });
      if (!response.ok) setError(response.error ?? 'Could not add the entry');
      else {
        setStatus('Manual entry added to today.');
        setManual((current) => ({ ...current, description: '', recordId: current.recordId }));
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const createDraft = async () => {
    setBusy(true);
    setError(undefined);
    setStatus(undefined);
    try {
      const response = await send<{ ok: boolean; created?: boolean; reason?: string; error?: string }>({ type: 'MICROLOG_CREATE_DRAFT', timestamp: Date.now() });
      if (!response.ok) setError(response.error ?? 'Could not create the timesheet draft');
      else setStatus(response.created ? 'Timesheet lines created in Odoo for today.' : response.reason ?? 'Nothing to push.');
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const aiSummarize = async () => {
    setBusy(true);
    setError(undefined);
    setStatus(undefined);
    try {
      const response = await send<{ ok: boolean; summary?: MicroLogSummary; note?: string; error?: string }>({ type: 'MICROLOG_AI_SUMMARY', timestamp: Date.now() });
      if (!response.ok) setError(response.error ?? 'AI summary failed');
      else if (response.summary) setToday(response.summary);
      if (response.note) setStatus(response.note);
    } finally {
      setBusy(false);
    }
  };

  const loadWeek = async () => {
    const response = await send<{ ok: boolean; week?: Array<{ date: string; totalMs: number; billableMs: number }> }>({ type: 'MICROLOG_DAILY_SUMMARY', timestamp: Date.now() });
    if (response.week) setWeek(response.week);
  };

  if (!enabled) {
    return (
      <section className="rounded-xl border border-white/10 bg-slate-900 p-4 shadow-soft">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-[0.2em] text-slate-300">Time tracking</h2>
        <p className="text-xs text-slate-400">Time tracking is turned off.</p>
        <button onClick={onEnable} className="mt-3 w-full rounded-lg bg-emerald-700 px-3 py-2 text-sm font-medium text-white">
          Turn on time tracking
        </button>
      </section>
    );
  }

  const active = Boolean(timer?.active);

  return (
    <section className="rounded-xl border border-white/10 bg-slate-900 p-4 shadow-soft">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-300">Time tracking</h2>
        <span className={`rounded-full px-2 py-1 text-xs ${active ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-700/60 text-slate-300'}`}>
          {active ? '● Tracking' : 'Idle'}
        </span>
      </div>

      <button
        onClick={toggleTimer}
        disabled={busy}
        className={`w-full rounded-lg px-3 py-2 text-sm font-medium text-white disabled:opacity-50 ${active ? 'bg-amber-600' : 'bg-emerald-700'}`}
      >
        {active ? `Stop (${formatDuration(timer?.elapsedMs)})` : 'Start tracking this record'}
      </button>

      {active ? (
        <div className="mt-2 rounded-lg border border-white/10 bg-slate-950/60 p-2 text-xs text-slate-300">
          <div className="truncate">📌 {timer?.task ? `${timer.task.model} #${timer.task.recordId}${timer.task.name ? ` — ${timer.task.name}` : ''}` : 'No Odoo task detected yet — open a record'}</div>
          {timer?.idleWarning ? <div className="mt-1 text-amber-300">⚠ Idle for a while — inactive time is flagged, not billed.</div> : null}
        </div>
      ) : null}

      {status ? <p className="mt-2 text-xs text-slate-400">{status}</p> : null}
      {error ? <p className="mt-2 text-xs text-red-300">{error}</p> : null}

      {today ? (
        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Today</span>
            <span>
              {hoursFormat(today.totalMs)} tracked · {hoursFormat(today.billableMs)} billable
              {today.idleMs > 0 ? ` · ${formatDuration(today.idleMs)} idle` : ''}
            </span>
          </div>
          <p className="rounded-lg border border-white/10 bg-slate-950/60 p-2 text-xs text-slate-300">{today.ai ?? today.narrative}</p>
          {today.perTask.length > 0 ? (
            <ul className="space-y-1">
              {today.perTask.slice(0, 5).map((task) => (
                <li key={task.key} className="flex items-center justify-between rounded-lg border border-white/10 bg-slate-900/60 px-3 py-1.5 text-xs">
                  <span className="truncate text-slate-300">{task.name}</span>
                  <span className="shrink-0 text-slate-400">{hoursFormat(task.ms)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <details className="mt-3 text-xs text-slate-300">
        <summary className="cursor-pointer select-none text-slate-400">Add time manually</summary>
        <div className="mt-2 space-y-2">
          <div className="flex gap-2">
            <select
              value={manual.model}
              onChange={(event) => setManual((current) => ({ ...current, model: event.target.value }))}
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-950/60 px-2 py-1.5 text-slate-200"
            >
              <option value="project.task">project.task</option>
              <option value="project.project">project.project</option>
              <option value="helpdesk.ticket">helpdesk.ticket</option>
              <option value="crm.lead">crm.lead</option>
            </select>
            <input
              value={manual.recordId}
              onChange={(event) => setManual((current) => ({ ...current, recordId: event.target.value }))}
              placeholder="Record ID"
              inputMode="numeric"
              className="w-24 rounded-lg border border-white/10 bg-slate-950/60 px-2 py-1.5 text-slate-200 placeholder:text-slate-500"
            />
            <input
              value={manual.minutes}
              onChange={(event) => setManual((current) => ({ ...current, minutes: event.target.value }))}
              placeholder="Min"
              inputMode="numeric"
              className="w-16 rounded-lg border border-white/10 bg-slate-950/60 px-2 py-1.5 text-slate-200 placeholder:text-slate-500"
            />
          </div>
          <input
            value={manual.description}
            onChange={(event) => setManual((current) => ({ ...current, description: event.target.value }))}
            placeholder="What did you work on?"
            className="w-full rounded-lg border border-white/10 bg-slate-950/60 px-2 py-1.5 text-slate-200 placeholder:text-slate-500"
          />
          <button onClick={addManual} disabled={busy || !manual.recordId} className="w-full rounded-lg border border-white/10 px-3 py-1.5 text-slate-200 disabled:opacity-40">
            Add entry
          </button>
        </div>
      </details>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          onClick={createDraft}
          disabled={busy || !teamEnabled}
          title={teamEnabled ? 'Create account.analytic.line timesheet rows for today via your logged-in session' : 'Pushing timesheets into Odoo is part of the Team plan'}
          className="rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
        >
          {teamEnabled ? 'Push to Odoo timesheets' : 'Push to Odoo 🔒 Team'}
        </button>
        <button onClick={aiSummarize} disabled={busy} title={proEnabled ? 'AI day summary via your configured gateway' : 'Requires Pro and a configured AI gateway'} className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-200 disabled:opacity-40">
          {proEnabled ? 'AI day summary' : 'AI summary 🔒 Pro'}
        </button>
        <button onClick={loadWeek} disabled={busy} className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-200 disabled:opacity-40">
          Week
        </button>
      </div>

      {week ? (
        <ul className="mt-3 space-y-1 text-xs">
          {week.map((day) => (
            <li key={day.date} className="flex items-center justify-between rounded-lg border border-white/10 bg-slate-900/60 px-3 py-1.5">
              <span className="text-slate-400">{day.date.slice(5)}</span>
              <span className="text-slate-300">
                {hoursFormat(day.totalMs)} · {hoursFormat(day.billableMs)} billable
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
