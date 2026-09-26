import type {
  ConsoleEntry,
  DebugIssue,
  DebugSnapshot,
  DebugWatcher,
  NetworkEntry,
  PerfSample
} from '@/messaging/protocol';
import { isDebugWatcher } from '@/messaging/protocol';
import { redactSensitiveText, redactUrl } from '@/security/redaction';
import type { DebuggerApi, DebuggerTarget } from '@/debugger/debuggerApi';

export const DEBUG_LIMITS = {
  networkEntries: 200,
  consoleEntries: 100,
  perfSamples: 120,
  maxIssues: 20,
  maxConsoleText: 500,
  maxUrlLength: 300,
  longTaskMs: 50,
  slowRequestMs: 1500,
  largePayloadBytes: 1_000_000,
  cacheHeavyThreshold: 3,
  lowFps: 30,
  domBloatNodes: 15_000,
  perfIntervalMs: 1000
} as const;

export type WatcherCounts = { network: number; console: number; longTasks: number; samples: number };

type Session = {
  tabId: number;
  watchers: DebugWatcher[];
  startedAt: number;
  network: NetworkEntry[];
  pendingRequests: Map<string, { url: string; method: string; timestamp: number }>;
  console: ConsoleEntry[];
  perf: PerfSample[];
  maxNodes: number;
  fpsAccumulator: { frames: number; windowStart: number };
  longTasks: number;
  lastLayoutCount: number;
  perfTimer: ReturnType<typeof setInterval> | undefined;
};

const DEFAULT_WATCHERS: DebugWatcher[] = ['network', 'console', 'dom', 'performance'];

function safeUrl(rawUrl: unknown): string {
  const value = typeof rawUrl === 'string' ? rawUrl : '';
  const trimmed = value.length > DEBUG_LIMITS.maxUrlLength ? `${value.slice(0, DEBUG_LIMITS.maxUrlLength)}…` : value;
  return redactSensitiveText(redactUrl(trimmed));
}

function percentile95(sortedDurations: number[]): number {
  if (sortedDurations.length === 0) return 0;
  const index = Math.min(sortedDurations.length - 1, Math.ceil(sortedDurations.length * 0.95) - 1);
  return Math.round(sortedDurations[index]);
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function num(params: Record<string, unknown>, key: string): number | undefined {
  const value = params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function str(params: Record<string, unknown>, key: string): string | undefined {
  const value = params[key];
  return typeof value === 'string' ? value : undefined;
}

/** Extract readable text from a CDP console call or exception payload. */
function consoleText(params: Record<string, unknown>): string {
  const args = Array.isArray(params.args) ? params.args : [];
  const parts: string[] = [];
  for (const arg of args.slice(0, 5)) {
    if (arg && typeof arg === 'object') {
      const record = arg as Record<string, unknown>;
      const preview = record.preview as { properties?: Array<{ name: string; value: string }> } | undefined;
      const description = typeof record.description === 'string' ? record.description : undefined;
      const value = typeof record.value === 'string' ? record.value : undefined;
      parts.push(value ?? description ?? preview?.properties?.map((p) => `${p.name}: ${p.value}`).join(' ') ?? '[object]');
    }
  }
  const exception = params.exceptionDetails as
    | { text?: string; exception?: { description?: string } }
    | undefined;
  if (exception?.text) parts.push(exception.exception?.description ?? exception.text);
  return redactSensitiveText(parts.join(' ').slice(0, DEBUG_LIMITS.maxConsoleText));
}

export class DebugWatch {
  private readonly sessions = new Map<number, Session>();

  constructor(private readonly debuggerApi: DebuggerApi) {}

  get activeTabIds(): number[] {
    return [...this.sessions.keys()];
  }

  isAttached(tabId: number): boolean {
    return this.sessions.has(tabId);
  }

  watchersFor(tabId: number): DebugWatcher[] {
    return this.sessions.get(tabId)?.watchers ?? [];
  }

  /** Live perf samples (newest last). Empty when not attached. */
  perfSamples(tabId: number): PerfSample[] {
    return this.sessions.get(tabId)?.perf ?? [];
  }

  async start(tabId: number, watchers?: unknown): Promise<DebugWatcher[]> {
    const requested = Array.isArray(watchers) && watchers.length > 0
      ? watchers.filter(isDebugWatcher)
      : DEFAULT_WATCHERS;
    if (requested.length === 0) throw new Error('No valid watchers requested');

    if (this.sessions.has(tabId)) {
      await this.debuggerApi.detach({ tabId }).catch(() => undefined);
      this.stopInternal(tabId);
    }

    const session: Session = {
      tabId,
      watchers: requested,
      startedAt: Date.now(),
      network: [],
      pendingRequests: new Map(),
      console: [],
      perf: [],
      maxNodes: 0,
      fpsAccumulator: { frames: 0, windowStart: Date.now() },
      longTasks: 0,
      lastLayoutCount: 0,
      perfTimer: undefined
    };
    this.sessions.set(tabId, session);

    await this.debuggerApi.attach({ tabId }, requested);

    if (requested.includes('performance')) {
      session.perfTimer = setInterval(() => {
        void this.samplePerformance(tabId).catch(() => undefined);
      }, DEBUG_LIMITS.perfIntervalMs);
    }
    return requested;
  }

  async stop(tabId: number): Promise<DebugSnapshot | undefined> {
    const hadSession = this.sessions.has(tabId);
    const snapshot = hadSession ? this.buildSnapshot(tabId) : undefined;
    this.stopInternal(tabId);
    await this.debuggerApi.detach({ tabId }).catch(() => undefined);
    return snapshot;
  }

  /** Persisted-state restore (service worker restarts must not orphan sessions). */
  restore(tabId: number, watchers: DebugWatcher[], startedAt: number): void {
    if (this.sessions.has(tabId)) return;
    this.sessions.set(tabId, {
      tabId,
      watchers,
      startedAt,
      network: [],
      pendingRequests: new Map(),
      console: [],
      perf: [],
      maxNodes: 0,
      fpsAccumulator: { frames: 0, windowStart: Date.now() },
      longTasks: 0,
      lastLayoutCount: 0,
      perfTimer: undefined
    });
  }

  handleEvent(tabId: number, method: string, params: Record<string, unknown>): void {
    const session = this.sessions.get(tabId);
    if (!session) return;
    switch (method) {
      case 'Network.requestWillBeSent':
        this.onRequestWillBeSent(session, params);
        break;
      case 'Network.responseReceived':
        this.onResponseReceived(session, params);
        break;
      case 'Network.loadingFailed':
        this.onLoadingFailed(session, params);
        break;
      case 'Runtime.consoleAPICalled':
        this.onConsoleCalled(session, params);
        break;
      case 'Runtime.exceptionThrown':
        this.onExceptionThrown(session, params);
        break;
      default:
        break;
    }
  }

  handleExternalDetach(tabId: number): void {
    this.stopInternal(tabId);
  }

  // -------------------------------------------------------------------------
  // CDP event handlers
  // -------------------------------------------------------------------------

  private onRequestWillBeSent(session: Session, params: Record<string, unknown>): void {
    const requestId = str(params, 'requestId');
    const request = params.request as Record<string, unknown> | undefined;
    if (!requestId || !request) return;
    session.pendingRequests.set(requestId, {
      url: safeUrl(request.url),
      method: typeof request.method === 'string' ? request.method : 'GET',
      timestamp: Date.now()
    });
  }

  private onResponseReceived(session: Session, params: Record<string, unknown>): void {
    const requestId = str(params, 'requestId');
    if (!requestId) return;
    const pending = session.pendingRequests.get(requestId);
    const response = params.response as Record<string, unknown> | undefined;
    const entry: NetworkEntry = {
      url: pending?.url ?? safeUrl(response?.url),
      method: pending?.method ?? 'GET',
      status: num(response ?? {}, 'status'),
      durationMs: pending ? Date.now() - pending.timestamp : undefined,
      sizeBytes: num(response ?? {}, 'encodedDataLength'),
      mime: str(response ?? {}, 'mimeType')
    };
    session.pendingRequests.delete(requestId);
    session.network.push(entry);
    if (session.network.length > DEBUG_LIMITS.networkEntries) {
      session.network.splice(0, session.network.length - DEBUG_LIMITS.networkEntries);
    }
  }

  private onLoadingFailed(session: Session, params: Record<string, unknown>): void {
    const requestId = str(params, 'requestId');
    if (!requestId) return;
    const pending = session.pendingRequests.get(requestId);
    if (!pending) return;
    session.pendingRequests.delete(requestId);
    session.network.push({
      url: pending.url,
      method: pending.method,
      failed: true,
      durationMs: Date.now() - pending.timestamp,
      errorText: str(params, 'errorText')
    });
    if (session.network.length > DEBUG_LIMITS.networkEntries) {
      session.network.splice(0, session.network.length - DEBUG_LIMITS.networkEntries);
    }
  }

  private onConsoleCalled(session: Session, params: Record<string, unknown>): void {
    const levelRaw = str(params, 'type');
    const level = levelRaw === 'warning' || levelRaw === 'error' ? levelRaw : 'log';
    session.console.push({ level, text: consoleText(params), timestamp: Date.now() });
    if (session.console.length > DEBUG_LIMITS.consoleEntries) {
      session.console.splice(0, session.console.length - DEBUG_LIMITS.consoleEntries);
    }
  }

  private onExceptionThrown(session: Session, params: Record<string, unknown>): void {
    session.console.push({ level: 'error', text: consoleText(params), timestamp: Date.now() });
    if (session.console.length > DEBUG_LIMITS.consoleEntries) {
      session.console.splice(0, session.console.length - DEBUG_LIMITS.consoleEntries);
    }
  }

  // -------------------------------------------------------------------------
  // Performance sampling
  // -------------------------------------------------------------------------

  async samplePerformance(tabId: number): Promise<void> {
    const session = this.sessions.get(tabId);
    if (!session) return;

    let metrics: Array<{ name: string; value: number }> = [];
    try {
      const result = await this.debuggerApi.getMetrics({ tabId });
      metrics = (result.metrics as Array<{ name: string; value: number }> | undefined) ?? [];
    } catch {
      return;
    }

    const byName = (name: string) => metrics.find((metric) => metric.name === name)?.value;
    const nodes = byName('Nodes') ?? 0;
    const js = byName('ScriptDuration') ?? 0;
    const layoutCount = byName('LayoutCount') ?? 0;
    const frames = Math.max(0, (byName('Frames') ?? 0) - session.fpsAccumulator.frames);
    const heapUsedMb = Math.round(((byName('JSHeapUsedSize') ?? 0) / (1024 * 1024)) * 10) / 10;

    const now = Date.now();
    const windowStart = session.fpsAccumulator.windowStart;
    const windowSec = Math.max(0.25, (now - windowStart) / 1000);
    const fps = Math.min(60, Math.round(frames / windowSec));

    session.fpsAccumulator = { frames: byName('Frames') ?? 0, windowStart: now };
    session.maxNodes = Math.max(session.maxNodes, nodes);
    session.longTasks += Math.max(0, layoutCount - session.lastLayoutCount);
    session.lastLayoutCount = layoutCount;

    session.perf.push({
      timestamp: now,
      fps,
      scriptDurationMs: Math.round(js * 1000),
      layoutCount,
      nodes,
      heapUsedMb
    });
    if (session.perf.length > DEBUG_LIMITS.perfSamples) {
      session.perf.splice(0, session.perf.length - DEBUG_LIMITS.perfSamples);
    }
  }

  // -------------------------------------------------------------------------
  // Snapshot & issue detection
  // -------------------------------------------------------------------------

  buildSnapshot(tabId: number, odoo?: DebugSnapshot['odoo']): DebugSnapshot {
    const session = this.sessions.get(tabId);
    if (!session) {
      return {
        tabId,
        capturedAt: Date.now(),
        odoo,
        network: [],
        console: [],
        perf: [],
        dom: { nodes: 0, listeners: 0 },
        totals: {
          requestCount: 0, slowRequestCount: 0, failedRequestCount: 0, errorCount: 0,
          avgRequestMs: 0, p95RequestMs: 0, cacheBytes: 0, avgFps: 0, maxNodes: 0
        },
        issues: [],
        truncated: false
      };
    }

    const completed = session.network.filter((entry) => typeof entry.status === 'number' && entry.status >= 200 && entry.status < 300);
    const durations = completed
      .map((entry) => entry.durationMs ?? 0)
      .filter((value) => value > 0)
      .sort((a, b) => a - b);
    const slowRequests = completed.filter((entry) => (entry.durationMs ?? 0) >= DEBUG_LIMITS.slowRequestMs);
    const failed = session.network.filter((entry) => entry.failed);
    const bigPayloads = completed.filter((entry) => (entry.sizeBytes ?? 0) >= DEBUG_LIMITS.largePayloadBytes);
    const cacheBytes = completed.reduce((sum, entry) => sum + (entry.sizeBytes ?? 0), 0);
    const errorCount = session.console.filter((entry) => entry.level === 'error').length;
    const fpsValues = session.perf.map((sample) => sample.fps).filter((value) => value > 0);
    const totalDuration = (Date.now() - session.startedAt) / 1000;
    const avgFps = fpsValues.length > 0
      ? mean(fpsValues)
      : Math.min(60, Math.round((session.perf.length * DEBUG_LIMITS.perfIntervalMs / 1000) * 60 / Math.max(1, totalDuration)));

    const totals = {
      requestCount: session.network.length,
      slowRequestCount: slowRequests.length,
      failedRequestCount: failed.length,
      errorCount,
      avgRequestMs: mean(durations),
      p95RequestMs: percentile95(durations),
      cacheBytes,
      avgFps,
      maxNodes: session.maxNodes
    };

    const issues = this.rankIssues([
      ...this.slowRpcIssues(slowRequests),
      ...this.failedRequestIssues(failed),
      ...this.largePayloadIssues(bigPayloads),
      ...this.longTaskIssues(session),
      ...this.lowFpsIssues(session, avgFps),
      ...this.domBloatIssues(session),
      ...this.consoleErrorIssues(session),
      ...this.cacheHeavyIssues(completed)
    ]);

    return {
      tabId,
      capturedAt: Date.now(),
      odoo,
      network: session.network.slice(-DEBUG_LIMITS.networkEntries),
      console: session.console.slice(-DEBUG_LIMITS.consoleEntries),
      perf: session.perf.slice(-DEBUG_LIMITS.perfSamples),
      dom: { nodes: session.perf.at(-1)?.nodes ?? session.maxNodes, listeners: 0 },
      totals,
      issues,
      truncated: session.network.length > DEBUG_LIMITS.networkEntries || session.console.length > DEBUG_LIMITS.consoleEntries
    };
  }

  private rankIssues(issues: DebugIssue[]): DebugIssue[] {
    const weight = { critical: 0, warning: 1, info: 2 } as const;
    return issues
      .sort((a, b) => weight[a.severity] - weight[b.severity])
      .slice(0, DEBUG_LIMITS.maxIssues);
  }

  private slowRpcIssues(slowRequests: NetworkEntry[]): DebugIssue[] {
    return slowRequests.slice(0, 5).map((entry, index) => ({
      id: `slow-rpc-${index}`,
      severity: (entry.durationMs ?? 0) >= DEBUG_LIMITS.slowRequestMs * 4 ? 'critical' : 'warning',
      code: 'SLOW_RPC' as const,
      title: `Slow request: ${entry.method} ${entry.url.slice(0, 80)}`,
      detail: `Completed in ${entry.durationMs}ms (threshold ${DEBUG_LIMITS.slowRequestMs}ms). Odoo RPCs over 1.5s usually mean missing filters, an unindexed search domain, or a slow server worker.`,
      evidence: `${entry.status ?? '?'} · ${entry.durationMs}ms`
    }));
  }

  private failedRequestIssues(failed: NetworkEntry[]): DebugIssue[] {
    return failed.slice(0, 5).map((entry, index) => ({
      id: `failed-request-${index}`,
      severity: 'critical' as const,
      code: 'FAILED_REQUEST' as const,
      title: `Failed request: ${entry.method} ${entry.url.slice(0, 80)}`,
      detail: `Network error${entry.errorText ? `: ${entry.errorText}` : ''}. Check the server is reachable and the browser session is still valid.`,
      evidence: entry.errorText ?? 'network error'
    }));
  }

  private largePayloadIssues(bigPayloads: NetworkEntry[]): DebugIssue[] {
    return bigPayloads.slice(0, 5).map((entry, index) => ({
      id: `large-payload-${index}`,
      severity: 'warning' as const,
      code: 'LARGE_PAYLOAD' as const,
      title: `Large response: ${Math.round((entry.sizeBytes ?? 0) / 1000)}KB from ${entry.url.slice(0, 60)}`,
      detail: `Payload exceeds ${Math.round(DEBUG_LIMITS.largePayloadBytes / 1000)}KB. For Odoo JSON-RPC this usually means reading too many fields or records — narrow the domain or the field list.`,
      evidence: `${entry.mime ?? 'unknown type'} · ${Math.round((entry.sizeBytes ?? 0) / 1000)}KB`
    }));
  }

  private longTaskIssues(session: Session): DebugIssue[] {
    if (session.longTasks < 5) return [];
    return [{
      id: 'long-tasks',
      severity: 'warning' as const,
      code: 'LONG_TASK' as const,
      title: `Frequent layout work (${session.longTasks} cycles)`,
      detail: 'The page is forcing repeated re-layout. In Odoo this commonly comes from repeated DOM writes in Owl components or synchronous re-renders on large lists.',
      evidence: `${session.longTasks} layout cycles observed`
    }];
  }

  private lowFpsIssues(session: Session, avgFps: number): DebugIssue[] {
    const windowSec = (Date.now() - session.startedAt) / 1000;
    if (windowSec < 3 || session.perf.length < 2 || avgFps >= DEBUG_LIMITS.lowFps) return [];
    return [{
      id: 'low-fps',
      severity: 'warning' as const,
      code: 'LOW_FPS' as const,
      title: `Low frame rate (avg ${avgFps}fps)`,
      detail: 'Rendering is below 30fps while the debugger watches this tab. Heavy Owl re-renders, large lists, or CSS animations are the usual causes.',
      evidence: `${session.perf.length} samples over ${Math.round(windowSec)}s`
    }];
  }

  private domBloatIssues(session: Session): DebugIssue[] {
    if (session.maxNodes < DEBUG_LIMITS.domBloatNodes) return [];
    return [{
      id: 'dom-bloat',
      severity: 'warning' as const,
      code: 'DOM_BLOAT' as const,
      title: `Large DOM (${session.maxNodes.toLocaleString()} nodes)`,
      detail: `More than ${DEBUG_LIMITS.domBloatNodes.toLocaleString()} DOM nodes observed. Big DOM trees slow every layout and Owl re-render; consider limiting displayed list rows.`,
      evidence: `${session.maxNodes} nodes`
    }];
  }

  private consoleErrorIssues(session: Session): DebugIssue[] {
    const errors = session.console.filter((entry) => entry.level === 'error');
    if (errors.length === 0) return [];
    return [{
      id: 'console-errors',
      severity: 'critical' as const,
      code: 'CONSOLE_ERROR' as const,
      title: `${errors.length} console error${errors.length === 1 ? '' : 's'}`,
      detail: 'Errors in the page console often break Odoo client actions silently — inspect the first error to find the failing component or RPC.',
      evidence: errors[0]?.text.slice(0, 160)
    }];
  }

  private cacheHeavyIssues(completed: NetworkEntry[]): DebugIssue[] {
    const byUrl = new Map<string, number>();
    for (const entry of completed) byUrl.set(entry.url, (byUrl.get(entry.url) ?? 0) + 1);
    const heaviest = [...byUrl.entries()].find(([, count]) => count >= DEBUG_LIMITS.cacheHeavyThreshold);
    if (!heaviest) return [];
    return [{
      id: 'cache-heavy',
      severity: 'info' as const,
      code: 'CACHE_HEAVY_RESPONSE' as const,
      title: `Repeated requests to the same endpoint (${heaviest[1]}×)`,
      detail: 'The same URL was fetched many times. Repeated identical calls to web/dataset/call_kw usually mean missing request caching or an accidental polling loop.',
      evidence: heaviest[0].slice(0, 160)
    }];
  }

  private stopInternal(tabId: number): void {
    const session = this.sessions.get(tabId);
    if (!session) return;
    if (session.perfTimer) clearInterval(session.perfTimer);
    session.perfTimer = undefined;
    this.sessions.delete(tabId);
  }
}
