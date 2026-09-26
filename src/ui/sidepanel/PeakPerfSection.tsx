import { useCallback, useEffect, useState } from 'react';
import type { PeakPerfReport } from '@/messaging/protocol';

async function send<T = Record<string, unknown>>(message: Record<string, unknown>): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

const GRADE_COLOR: Record<PeakPerfReport['grade'], string> = {
  excellent: 'text-emerald-300',
  good: 'text-cyan-300',
  fair: 'text-amber-300',
  poor: 'text-red-300'
};

export function PeakPerfSection({ proEnabled }: { proEnabled: boolean }) {
  const [live, setLive] = useState(false);
  const [report, setReport] = useState<PeakPerfReport | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!proEnabled) return;
    const listener = (message: unknown) => {
      if ((message as { type?: string })?.type === 'PEAK_PERF_LIVE_UPDATE') {
        setReport((message as { report: PeakPerfReport }).report);
        setLive(true);
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [proEnabled]);

  const start = useCallback(async () => {
    setBusy(true);
    setError(undefined);
    try {
      const response = await send<{ ok: boolean; error?: string }>({ type: 'PEAK_PERF_START', timestamp: Date.now() });
      if (!response.ok) setError(response.error ?? 'Could not start monitoring');
      else setLive(true);
    } finally {
      setBusy(false);
    }
  }, []);

  const stop = async () => {
    setBusy(true);
    try {
      await send({ type: 'PEAK_PERF_STOP', timestamp: Date.now() });
      setLive(false);
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (action: 'reloadTab' | 'reduceWatch') => {
    setBusy(true);
    setError(undefined);
    try {
      const response = await send<{ ok: boolean; error?: string }>({ type: 'PEAK_PERF_ACTION', action, timestamp: Date.now() });
      if (!response.ok) setError(response.error ?? 'Action failed');
      if (action === 'reloadTab') {
        setLive(false);
        setReport(undefined);
      }
    } finally {
      setBusy(false);
    }
  };

  if (!proEnabled) {
    return (
      <section className="rounded-xl border border-white/10 bg-slate-900 p-4 shadow-soft">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-300">Peak Performance</h2>
          <span className="rounded-full bg-brand-500/20 px-2 py-1 text-xs text-brand-100">Pro</span>
        </div>
        <p className="text-xs text-slate-400">
          🔒 Live performance monitoring with a 0–100 score, memory-leak detection, and one-click reclaim actions
          (reload tab, reduce watcher overhead). Included in Pro.
        </p>
      </section>
    );
  }

  const score = report?.score;
  const ring = score === undefined ? 0 : Math.max(4, Math.round((score / 100) * 44)); // out of 44 units of circumference

  return (
    <section className="rounded-xl border border-white/10 bg-slate-900 p-4 shadow-soft">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-300">Peak Performance</h2>
        <span className={`rounded-full px-2 py-1 text-xs ${live ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-700/60 text-slate-300'}`}>
          {live ? '● Live' : 'Idle'}
        </span>
      </div>

      {!live ? (
        <button onClick={start} disabled={busy} className="w-full rounded-lg bg-cyan-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
          Start live monitoring
        </button>
      ) : (
        <button onClick={stop} disabled={busy} className="w-full rounded-lg bg-amber-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
          Stop monitoring
        </button>
      )}

      {error ? <p className="mt-2 text-xs text-red-300">{error}</p> : null}

      {report ? (
        <div className="mt-4">
          <div className="flex items-center gap-4">
            <svg viewBox="0 0 36 36" className="h-16 w-16 -rotate-90">
              <circle cx="18" cy="18" r="15.9" fill="none" stroke="currentColor" strokeWidth="3" className="text-slate-800" strokeDasharray={`${ring} 100`} pathLength={100} />
              <circle cx="18" cy="18" r="15.9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" className={GRADE_COLOR[report.grade]} strokeDasharray={`${ring} 100`} pathLength={100} />
            </svg>
            <div>
              <div className="text-2xl font-semibold text-slate-100">{report.score}</div>
              <div className={`text-xs ${GRADE_COLOR[report.grade]}`}>{report.grade}</div>
            </div>
            <dl className="ml-auto grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-400">
              <dt>FPS</dt>
              <dd className="text-right text-slate-200">{report.metrics.avgFps}</dd>
              <dt>p95 RPC</dt>
              <dd className="text-right text-slate-200">{report.metrics.p95RequestMs}ms</dd>
              <dt>Heap</dt>
              <dd className="text-right text-slate-200">{report.metrics.heapUsedMb}MB</dd>
              <dt>Heap growth</dt>
              <dd className={`text-right ${report.leakSuspected ? 'text-red-300' : 'text-slate-200'}`}>
                {report.metrics.heapGrowthMbPerMin}MB/min
              </dd>
            </dl>
          </div>

          {report.leakSuspected ? (
            <p className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-200">
              ⚠ Memory leak suspected — heap is growing steadily. Use “Reload tab” to reclaim now.
            </p>
          ) : null}

          {report.recommendations.length > 0 ? (
            <ul className="mt-3 list-disc space-y-1 pl-4 text-xs text-slate-300">
              {report.recommendations.map((recommendation) => (
                <li key={recommendation}>{recommendation}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-xs text-emerald-300">Everything looks healthy — no action needed.</p>
          )}

          {report.actions.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {report.actions.map((action) => (
                <button
                  key={action.id}
                  onClick={() => void runAction(action.id)}
                  title={action.description}
                  disabled={busy}
                  className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-200 disabled:opacity-40"
                >
                  {action.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <p className="mt-4 text-xs text-slate-400">
          Start monitoring, use Odoo normally, and the score updates live. High heap growth or low FPS triggers
          concrete recommendations.
        </p>
      )}
    </section>
  );
}
