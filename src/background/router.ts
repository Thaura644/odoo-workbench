import type { PageProbe } from './pageProbe';
import { FREE_LIMITS } from '@/modules/demo/demoService';
import { decodeShare, encodeShare, rebaseDemo, startUrlOf } from '@/modules/demo/shareCodec';
import type { AiGateway } from '@/modules/ai/aiGateway';
import { localDiagnose } from '@/modules/ai/aiDiagnostics';
import type { EntitlementService } from '@/entitlements/entitlements';
import type { DebugWatch } from '@/modules/debug/debugWatch';
import type { DemoService, ReplayContext } from '@/modules/demo/demoService';
import {
  MODULE_SETTINGS_KEY,
  isModuleId,
  isModuleUsable,
  normalizeModuleSettings,
  type ModuleId,
  type ModuleSettings,
  type ModuleTier
} from '@/modules/registry/moduleRegistry';
import { PeakPerformanceService } from '@/modules/performance/peakPerformance';
import {
  MICROLOG_KEY,
  MicroLogService,
  localDate,
  type TaskContext
} from '@/modules/microlog/microLogService';
import type { DebugSnapshot, DebugWatcher, PeakPerfReport, WorkbenchMessage } from '@/messaging/protocol';
import { DEFAULT_TEAM_POLICY, TEAM_POLICY_KEY, type TeamPolicy, type TeamResult } from '@/team/teamClient';

export type SnapshotLike = DebugSnapshot;

export const ROUTER_KEYS = {
  context: 'owb.context',
  debugSessions: 'owb.debug.sessions',
  snapshots: 'owb.debug.snapshots',
  aiConfig: 'owb.ai.config',
  teamUsageSyncedAt: 'owb.team.usageSyncedAt'
} as const;

/** Team usage totals are pushed at most this often (after debug sessions and timer stops). */
const TEAM_USAGE_SYNC_MS = 10 * 60 * 1000;

export const SNAPSHOT_HISTORY_LIMIT = 20;

export type RouterDeps = {
  debugWatch: Pick<DebugWatch, 'start' | 'stop' | 'isAttached' | 'watchersFor' | 'activeTabIds' | 'buildSnapshot' | 'perfSamples'>;
  entitlements: Pick<EntitlementService, 'isAllowed' | 'snapshot' | 'setLicenseKey'>;
  demoService: Pick<DemoService, 'startRecording' | 'captureStep' | 'stopRecording' | 'isRecording' | 'listScenarios' | 'replayNext' | 'resetReplay' | 'deleteScenario' | 'renameScenario' | 'editStep' | 'removeStep' | 'recordingStepCount' | 'ownDemoCount' | 'shareQuota' | 'recordShare' | 'importScenario'>;
  microLog: Pick<
    MicroLogService,
    | 'startTimer'
    | 'stopTimer'
    | 'timerState'
    | 'setTask'
    | 'reportActivity'
    | 'addManualEntry'
    | 'dailySummary'
    | 'weeklySummary'
    | 'buildDraft'
    | 'markPushed'
    | 'aiDescription'
    | 'aiSummary'
    | 'entriesForDate'
    | 'updateDescription'
  >;
  /**
   * Same-origin JSON-RPC through the content script of an Odoo tab: the page's
   * own session authenticates, so no cookies or credentials are ever read.
   */
  rpcViaTab: (tabId: number, path: string, params: Record<string, unknown>) => Promise<unknown>;
  /** Read web-client state (model, record, version) from the tab's page world. */
  probePage?: (tabId: number) => Promise<PageProbe | undefined>;
  /** License server client: seat status and releasing a seat on key removal. */
  license?: {
    lastStatus: () => { valid: boolean; tier: string; seats?: { used: number; limit: number }; reason?: string } | undefined;
    release: (licenseKey: string) => Promise<void>;
    currentKey: () => Promise<string | undefined>;
  };
  /** Team plan workspace API (server/api/team.ts). */
  team?: { call: (action: string, data?: unknown) => Promise<TeamResult> };
  /** Whether Workbench may run on the site of this URL. */
  isSiteAllowed?: (url: string) => Promise<boolean>;
  /** Extension page that asks the user to allow a site, then opens `then`. */
  grantPageUrl?: (origin: string, then: string) => string;
  /** Ids of all open tabs (recording state is broadcast to each). */
  allTabIds?: () => Promise<number[]>;
  /** Open a URL in a new tab (shared demo imports). */
  openTab?: (url: string) => Promise<void>;
  repository: {
    read: <T>(bucket: 'local' | 'session', key: string, fallback: T) => Promise<T>;
    write: <T>(bucket: 'local' | 'session', key: string, value: T) => Promise<void>;
    remove: (bucket: 'local' | 'session', key: string) => Promise<void>;
  };
  loadAiGateway: () => Promise<AiGateway | undefined>;
  getActiveTabId: () => Promise<number>;
  sendMessageToTab: (tabId: number, message: unknown) => Promise<void>;
  duplicateActiveTab: () => Promise<number | undefined>;
  reloadTab: (tabId: number) => Promise<void>;
  broadcast: (message: unknown) => Promise<void>;
};

function errorResponse(error: unknown): { ok: false; error: string } {
  const message = error instanceof Error ? error.message : 'Unexpected worker error';
  return { ok: false, error: message };
}

/**
 * Framework-neutral message router. Owns every non-UI decision of the service
 * worker so the full message -> engine -> storage pipeline is testable without
 * a browser.
 */
export class MessageRouter {
  private readonly peakPerf = new PeakPerformanceService();
  private peakPerfTabId: number | undefined;
  private peakPerfLastReport: PeakPerfReport | undefined;

  /** Last record metadata, so side-panel polling doesn't repeat the RPC. */
  private pageMetaCache?: { key: string; value?: Record<string, unknown> };

  constructor(private readonly deps: RouterDeps) {}

  /** Push a live Peak Performance report to open extension surfaces. */
  private async pushPeakPerfUpdate(tabId: number): Promise<PeakPerfReport> {
    const snapshot = this.deps.debugWatch.buildSnapshot(tabId);
    const report = this.peakPerf.buildReport(tabId, snapshot, this.deps.debugWatch.perfSamples(tabId));
    this.peakPerfLastReport = report;
    await this.deps.broadcast({ type: 'PEAK_PERF_LIVE_UPDATE', report, timestamp: Date.now() }).catch(() => undefined);
    return report;
  }

  /** Sampling loop tick while Peak Performance live monitoring is active. */
  async peakPerfTick(): Promise<void> {
    if (this.peakPerfTabId === undefined) return;
    if (!this.deps.debugWatch.isAttached(this.peakPerfTabId)) {
      this.peakPerfTabId = undefined;
      return;
    }
    await this.deps.debugWatch.perfSamples(this.peakPerfTabId); // ensure session metrics fresh
    await this.pushPeakPerfUpdate(this.peakPerfTabId);
  }

  async persistSessions(): Promise<void> {
    const current = this.deps.debugWatch.activeTabIds.map((tabId) => ({
      tabId,
      watchers: this.deps.debugWatch.watchersFor(tabId),
      startedAt: Date.now()
    }));
    await this.deps.repository.write('session', ROUTER_KEYS.debugSessions, current);
  }

  private async resolveTabId(requested?: unknown): Promise<number> {
    if (typeof requested === 'number' && Number.isInteger(requested) && requested > 0) return requested;
    return this.deps.getActiveTabId();
  }

  private async saveSnapshot(snapshot: SnapshotLike): Promise<void> {
    const history = await this.deps.repository.read<SnapshotLike[]>('local', ROUTER_KEYS.snapshots, []);
    await this.deps.repository.write('local', ROUTER_KEYS.snapshots, [
      ...history.slice(-(SNAPSHOT_HISTORY_LIMIT - 1)),
      snapshot
    ]);
  }

  /** Latest Odoo page context reported by the content script. */
  private async pageContext(): Promise<ReplayContext> {
    const context = await this.deps.repository.read<ReplayContext | undefined>('session', ROUTER_KEYS.context, undefined);
    const policy = await this.teamPolicy();
    return { ...(context ?? {}), protectedDatabases: policy.protectedDatabases };
  }

  /** Last team policy fetched from the team server (defaults when not on a team). */
  private async teamPolicy(): Promise<TeamPolicy> {
    if (!(await this.deps.entitlements.isAllowed('businessLicense').catch(() => false))) return DEFAULT_TEAM_POLICY;
    return { ...DEFAULT_TEAM_POLICY, ...(await this.deps.repository.read<Partial<TeamPolicy>>('local', TEAM_POLICY_KEY, {})) };
  }

  /** This browser's totals for the last 7 days: tracked time and Debug Watch findings. No record names. */
  private async usageDays(now = Date.now()): Promise<Array<Record<string, unknown>>> {
    const snapshots = await this.deps.repository.read<SnapshotLike[]>('local', ROUTER_KEYS.snapshots, []);
    const days: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 7; i += 1) {
      const date = localDate(now - i * 86_400_000);
      const summary = await this.deps.microLog.dailySummary(date).catch(() => undefined);
      const sessions = snapshots.filter((snapshot) => snapshot && localDate(snapshot.capturedAt) === date);
      const issues = sessions.flatMap((snapshot) => snapshot.issues ?? []);
      days.push({
        date,
        trackedMinutes: Math.round((summary?.totalMs ?? 0) / 60_000),
        billableMinutes: Math.round((summary?.billableMs ?? 0) / 60_000),
        debugSessions: sessions.length,
        criticalIssues: issues.filter((issue) => issue.severity === 'critical').length,
        warningIssues: issues.filter((issue) => issue.severity === 'warning').length
      });
    }
    return days;
  }

  /** Push usage totals to the team dashboard (Team plan only, throttled). */
  async syncTeamUsage(force = false): Promise<TeamResult | undefined> {
    if (!this.deps.team || !(await this.deps.entitlements.isAllowed('businessLicense').catch(() => false))) return undefined;
    const last = await this.deps.repository.read<number>('local', ROUTER_KEYS.teamUsageSyncedAt, 0);
    if (!force && Date.now() - last < TEAM_USAGE_SYNC_MS) return undefined;
    const result = await this.deps.team.call('usage.report', { days: await this.usageDays() });
    if (result.ok) await this.deps.repository.write('local', ROUTER_KEYS.teamUsageSyncedAt, Date.now());
    return result;
  }

  private licenseTier(tier: 'free' | 'pro' | 'business'): ModuleTier {
    // Map the entitlement ladder onto the module-tier ladder.
    return tier === 'business' ? 'business' : tier === 'pro' ? 'pro' : 'starter';
  }

  private async moduleSettings(): Promise<ModuleSettings> {
    const raw = await this.deps.repository.read<unknown>('local', MODULE_SETTINGS_KEY, undefined);
    return normalizeModuleSettings(raw);
  }

  private async moduleEnabled(moduleId: ModuleId): Promise<boolean> {
    const snapshot = await this.deps.entitlements.snapshot();
    const settings = await this.moduleSettings();
    return isModuleUsable(moduleId, settings, this.licenseTier(snapshot.tier));
  }

  /**
   * Tell every Odoo tab (not just the active one) so a dock never keeps showing
   * "Stop" after the recording was stopped from the panel or another tab.
   */
  private async broadcastRecordingState(recording: boolean, startTabId?: number): Promise<void> {
    const message = { type: 'RECORDING_STATE', recording, timestamp: Date.now() };
    const tabIds = (await this.deps.allTabIds?.().catch(() => undefined)) ?? [];
    const startTab = startTabId ?? (await this.deps.getActiveTabId().catch(() => undefined));
    if (startTab !== undefined && !tabIds.includes(startTab)) tabIds.push(startTab);
    await Promise.all(
      tabIds.map((tabId) =>
        // Only the tab where recording starts announces the starting screen.
        this.deps.sendMessageToTab(tabId, { ...message, announce: recording && tabId === startTab }).catch(() => undefined)
      )
    );
  }

  async route(message: WorkbenchMessage): Promise<unknown> {
    switch (message.type) {
      // ------------------------------------------------------------------
      // Shared context
      // ------------------------------------------------------------------
      case 'CONTENT_CONTEXT': {
        await this.deps.repository.write('session', ROUTER_KEYS.context, { ...message, lastUpdated: Date.now() });
        return { ok: true };
      }

      case 'RECORD_START': {
        if (!(await this.moduleEnabled('demoFlow'))) return { ok: false, error: 'Demo Flow module is disabled' };
        if (!(await this.deps.entitlements.isAllowed('scenarioExport')) && (await this.deps.demoService.ownDemoCount()) >= FREE_LIMITS.demos) {
          return { ok: false, upgrade: true, error: `The free plan keeps ${FREE_LIMITS.demos} demos. Delete one, or upgrade to Pro for unlimited demos and sharing.` };
        }
        const scenario = await this.deps.demoService.startRecording(String((message as { title?: string }).title || `Demo ${new Date().toLocaleString()}`), await this.pageContext());
        await this.broadcastRecordingState(true);
        return { ok: true, scenario };
      }

      case 'STEP_CAPTURED': {
        if (!(await this.deps.demoService.isRecording())) return { ok: true, skipped: true };
        const { kind, selector, label, value, route, title, hint, say, target, model, viewType, breadcrumb, url } = message;
        const recording = await this.deps.demoService.captureStep({ kind, selector, label, value, route, title, hint, say, target, model, viewType, breadcrumb, url });
        return { ok: true, steps: recording?.steps.length ?? 0 };
      }

      // ------------------------------------------------------------------
      // Debug mode (free, DataGuard)
      // ------------------------------------------------------------------
      case 'DEBUG_ATTACH': {
        if (!(await this.deps.entitlements.isAllowed('debugMode'))) {
          return { ok: false, error: 'Debug mode is not enabled for this license' };
        }
        try {
          const tabId = await this.resolveTabId(message.tabId);
          const watchers = await this.deps.debugWatch.start(tabId, message.watchers);
          await this.persistSessions();
          await this.deps.sendMessageToTab(tabId, {
            type: 'DEBUG_STATE', tabId, attached: true, timestamp: Date.now()
          }).catch(() => undefined);
          return { ok: true, tabId, watchers };
        } catch (error) {
          return errorResponse(error);
        }
      }

      case 'DEBUG_GET_STATE': {
        try {
          const tabId = await this.resolveTabId(message.tabId);
          return { ok: true, tabId, attached: this.deps.debugWatch.isAttached(tabId), watchers: this.deps.debugWatch.watchersFor(tabId) };
        } catch (error) {
          return errorResponse(error);
        }
      }

      case 'DEBUG_DETACH': {
        try {
          const tabId = await this.resolveTabId(message.tabId);
          const snapshot = await this.deps.debugWatch.stop(tabId);
          await this.persistSessions();
          if (snapshot) await this.saveSnapshot(snapshot);
          await this.deps.sendMessageToTab(tabId, {
            type: 'DEBUG_STATE', tabId, attached: false, timestamp: Date.now()
          }).catch(() => undefined);
          void this.syncTeamUsage().catch(() => undefined);
          return { ok: true, tabId, attached: this.deps.debugWatch.isAttached(tabId), snapshot };
        } catch (error) {
          return errorResponse(error);
        }
      }

      case 'DEBUG_SNAPSHOT_REQUEST': {
        try {
          const tabId = await this.resolveTabId(message.tabId);
          if (!this.deps.debugWatch.isAttached(tabId)) {
            return { ok: false, error: 'Debug watch is not attached to this tab' };
          }
          const context = await this.deps.repository.read<{ model?: string; route?: string; db?: string } | undefined>(
            'session', ROUTER_KEYS.context, undefined
          );
          const snapshot = this.deps.debugWatch.buildSnapshot(tabId, {
            db: context?.db, model: context?.model, route: context?.route
          });
          await this.saveSnapshot(snapshot);
          return { ok: true, snapshot };
        } catch (error) {
          return errorResponse(error);
        }
      }

      // ------------------------------------------------------------------
      // Peak Performance (Pro)
      // ------------------------------------------------------------------
      case 'PEAK_PERF_START': {
        if (!(await this.deps.entitlements.isAllowed('peakPerformance'))) {
          return { ok: false, error: 'Peak Performance is a Pro feature' };
        }
        try {
          const tabId = await this.resolveTabId(message.tabId);
          // Reuse the debug-watch session if one is already attached.
          if (!this.deps.debugWatch.isAttached(tabId)) {
            await this.deps.debugWatch.start(tabId, ['performance', 'network', 'console']);
            await this.persistSessions();
          }
          this.peakPerfTabId = tabId;
          await this.pushPeakPerfUpdate(tabId);
          return { ok: true, tabId };
        } catch (error) {
          return errorResponse(error);
        }
      }

      case 'PEAK_PERF_STOP': {
        const tabId = await this.resolveTabId(message.tabId);
        this.peakPerfTabId = undefined;
        return { ok: true, tabId };
      }

      case 'PEAK_PERF_LIVE': {
        const tabId = await this.resolveTabId(message.tabId);
        if (!this.deps.debugWatch.isAttached(tabId)) {
          return { ok: false, error: 'Peak Performance monitoring is not running on this tab' };
        }
        await this.pushPeakPerfUpdate(tabId);
        return { ok: true, report: this.peakPerfLastReport };
      }

      case 'PEAK_PERF_ACTION': {
        if (!(await this.deps.entitlements.isAllowed('peakPerformance'))) {
          return { ok: false, error: 'Peak Performance is a Pro feature' };
        }
        const action = (message as { action?: string }).action;
        const tabId = await this.resolveTabId(message.tabId);
        if (action === 'reloadTab') {
          await this.deps.reloadTab(tabId);
          // Reload tears down the debugger session; clean up our side.
          await this.deps.debugWatch.stop(tabId).catch(() => undefined);
          this.peakPerfTabId = undefined;
          return { ok: true, applied: 'reloadTab' };
        }
        if (action === 'reduceWatch') {
          if (this.deps.debugWatch.isAttached(tabId)) {
            await this.deps.debugWatch.start(tabId, ['performance']);
            this.peakPerfTabId = tabId;
          }
          return { ok: true, applied: 'reduceWatch' };
        }
        return { ok: false, error: 'Unknown Peak Performance action' };
      }

      // ------------------------------------------------------------------
      // MicroLog (Business)
      // ------------------------------------------------------------------
      case 'MICROLOG_START': {
        if (!(await this.moduleEnabled('microLog'))) return { ok: false, error: 'MicroLog module is disabled' };
        try {
          const tabId = await this.resolveTabId(message.tabId);
          const context = await this.pageContext();
          const session = await this.deps.microLog.startTimer(tabId, context as TaskContext);
          return { ok: true, tabId, startedAt: session.startedAt, task: session.task };
        } catch (error) {
          return errorResponse(error);
        }
      }

      case 'MICROLOG_STOP': {
        if (!(await this.moduleEnabled('microLog'))) return { ok: false, error: 'MicroLog module is disabled' };
        const tabId = await this.resolveTabId(message.tabId);
        const entry = await this.deps.microLog.stopTimer(tabId, {
          description: (message as { description?: string }).description,
          billable: (message as { billable?: boolean }).billable
        });
        if (!entry) return { ok: true, stopped: true, recorded: false, reason: 'Session too short to record' };
        void this.syncTeamUsage().catch(() => undefined);
        return { ok: true, stopped: true, recorded: true, entry };
      }

      case 'MICROLOG_STATE': {
        const tabId = await this.resolveTabId(message.tabId);
        const today = localDate(Date.now());
        const summary = await this.deps.microLog.dailySummary(today);
        return { ok: true, tabId, timer: this.deps.microLog.timerState(tabId), today: summary };
      }

      case 'MICROLOG_SET_TASK': {
        const tabId = await this.resolveTabId(message.tabId);
        const override = (message as { model?: string; recordId?: number; name?: string }).recordId
          ? {
              model: String((message as { model?: string }).model ?? 'unknown'),
              recordId: Number((message as { recordId?: number }).recordId),
              name: (message as { name?: string }).name,
              source: 'manual' as const,
              detectedAt: Date.now()
            }
          : undefined;
        this.deps.microLog.setTask(tabId, override);
        return { ok: true, task: override };
      }

      case 'MICROLOG_ACTIVITY': {
        const tabId = await this.resolveTabId(message.tabId);
        const activity = message as { kind?: 'url' | 'view' | 'form' | 'manual'; model?: string; recordId?: number; name?: string };
        const context: TaskContext = { model: activity.model, recordId: activity.recordId, title: activity.name };
        const result = await this.deps.microLog.reportActivity(tabId, context, activity.kind ?? 'form');
        return { ok: true, ...result };
      }

      case 'MICROLOG_MANUAL_ENTRY': {
        if (!(await this.moduleEnabled('microLog'))) return { ok: false, error: 'MicroLog module is disabled' };
        const input = message as { model?: string; recordId?: number; name?: string; description?: string; minutes?: number; billable?: boolean };
        if (!input.model || !input.recordId || !(Number(input.minutes) > 0)) {
          return { ok: false, error: 'Manual entry needs model, recordId and minutes' };
        }
        const entry = await this.deps.microLog.addManualEntry({
          model: input.model,
          recordId: Number(input.recordId),
          name: input.name,
          description: input.description,
          minutes: Number(input.minutes),
          billable: input.billable
        });
        return { ok: true, entry };
      }

      case 'MICROLOG_DAILY_SUMMARY': {
        if (!(await this.moduleEnabled('microLog'))) return { ok: false, error: 'MicroLog module is disabled' };
        const date = typeof (message as { date?: string }).date === 'string' ? (message as { date?: string }).date! : localDate(Date.now());
        const summary = await this.deps.microLog.dailySummary(date);
        return { ok: true, summary, week: await this.deps.microLog.weeklySummary(date) };
      }

      case 'MICROLOG_CREATE_DRAFT': {
        if (!(await this.moduleEnabled('microLog'))) return { ok: false, error: 'MicroLog module is disabled' };
        if (!(await this.deps.entitlements.isAllowed('businessLicense'))) {
          return { ok: false, error: 'Pushing timesheets to Odoo is part of the Team plan', upgrade: true };
        }
        try {
          const date = typeof (message as { date?: string }).date === 'string' ? (message as { date?: string }).date! : localDate(Date.now());
          const draft = await this.deps.microLog.buildDraft(date);
          if (!draft) return { ok: true, created: false, reason: 'No unpushed time for this day' };

          const tabId = await this.resolveTabId(message.tabId);
          const timesheets: Array<Record<string, unknown>> = [];
          for (const line of draft.lines) {
            const result = (await this.deps.rpcViaTab(tabId, '/web/dataset/call_kw/account.analytic.line/create', {
              model: 'account.analytic.line',
              method: 'create',
              args: [
                [
                  {
                    name: line.description,
                    unit_amount: line.hours,
                    date,
                    ...(line.model === 'project.task' && line.recordId > 0 ? { task_id: line.recordId } : {}),
                    ...(line.model !== 'project.task' && line.model !== 'unknown' && line.recordId > 0
                      ? { [`${line.model.replace(/\./g, '_')}_id`]: line.recordId }
                      : {})
                  }
                ]
              ],
              kwargs: {}
            })) as { id?: number } | undefined;
            timesheets.push({ model: line.model, recordId: line.recordId, hours: line.hours, timesheetId: result?.id });
          }
          await this.deps.microLog.markPushed(draft.entryIds);
          return { ok: true, created: true, draft, timesheets };
        } catch (error) {
          return errorResponse(error);
        }
      }

      case 'MICROLOG_AI_SUMMARY': {
        if (!(await this.deps.entitlements.isAllowed('aiDiagnosis'))) {
          return { ok: false, error: 'AI summaries are a Pro feature' };
        }
        try {
          const date = typeof (message as { date?: string }).date === 'string' ? (message as { date?: string }).date! : localDate(Date.now());
          const summary = await this.deps.microLog.dailySummary(date);
          const entries = await this.deps.microLog.entriesForDate(date);
          const gateway = await this.deps.loadAiGateway();

          if (!gateway) {
            return { ok: true, summary: { ...summary, narrative: summary.narrative, ai: undefined }, note: 'Configure an HTTPS AI gateway for AI summaries.' };
          }

          const [daySummary, descriptions] = await Promise.all([
            this.deps.microLog.aiSummary(gateway, summary),
            this.deps.microLog.aiDescription(gateway, entries.filter((entry) => !entry.pushed))
          ]);

          // Persist AI descriptions on unpushed entries when unambiguous.
          if (descriptions) {
            const lines = descriptions
              .split('\n')
              .map((line) => line.replace(/^[-*\d.\s]+/, '').trim())
              .filter((line) => line.length >= 3);
            const pending = entries.filter((entry) => !entry.pushed && !entry.description);
            await Promise.all(
              pending.slice(0, lines.length).map((entry, index) => this.deps.microLog.updateDescription(entry.id, lines[index]))
            );
          }

          return { ok: true, summary: { ...summary, narrative: daySummary, ai: daySummary } };
        } catch (error) {
          return errorResponse(error);
        }
      }

      case 'DEBUG_STATE':
      case 'DEBUG_SNAPSHOT':
      case 'ENTITLEMENTS_RESULT':
      case 'AI_DIAGNOSE_RESULT':
      case 'DEMO_SCENARIO_SAVED':
      case 'DEMO_SCENARIOS_RESULT':
      case 'DEMO_REPLAY_STEP':
      case 'RECORDING_STATE':
      case 'PEAK_PERF_LIVE_UPDATE': {
        // Worker-originated informational messages are not routed here.
        return { ok: true };
      }

      // ------------------------------------------------------------------
      // Entitlements
      // ------------------------------------------------------------------
      case 'ENTITLEMENTS_GET': {
        const entitlements = await this.deps.entitlements.snapshot();
        return { ok: true, entitlements, license: this.deps.license?.lastStatus() };
      }

      case 'PAGE_INFO': {
        try {
          const tabId = await this.resolveTabId(message.tabId);
          const probe = await this.deps.probePage?.(tabId);
          if (!probe?.isOdoo) return { ok: true, page: probe ?? { isOdoo: false } };
          let metadata: Record<string, unknown> | undefined;
          const metaKey = `${tabId}:${probe.model}:${probe.recordId}`;
          if (this.pageMetaCache?.key === metaKey) {
            metadata = this.pageMetaCache.value;
          } else if (probe.model && probe.recordId) {
            // get_metadata is a standard ORM method: xmlid, create/write user and dates.
            const rows = (await this.deps
              .rpcViaTab(tabId, `/web/dataset/call_kw/${probe.model}/get_metadata`, {
                model: probe.model,
                method: 'get_metadata',
                args: [[probe.recordId]],
                kwargs: {}
              })
              .catch(() => undefined)) as Array<Record<string, unknown>> | undefined;
            metadata = rows?.[0];
            this.pageMetaCache = { key: metaKey, value: metadata };
          }
          return { ok: true, page: probe, metadata };
        } catch (error) {
          return errorResponse(error);
        }
      }

      case 'LICENSE_SET': {
        const key = typeof message.licenseKey === 'string' ? message.licenseKey.trim() : '';
        if (key && !/^[A-Za-z0-9-]{6,64}$/.test(key)) return { ok: false, error: 'That does not look like a license key' };
        if (!key) {
          // Removing the key frees this install's seat for a teammate.
          const previous = await this.deps.license?.currentKey();
          if (previous) await this.deps.license?.release(previous);
        }
        await this.deps.entitlements.setLicenseKey(key || undefined);
        const entitlements = await this.deps.entitlements.snapshot();
        const license = this.deps.license?.lastStatus();
        if (key && entitlements.source !== 'license') {
          const error =
            license?.reason === 'seat_limit'
              ? `This Team plan already has ${license.seats?.limit ?? 5} people using it. Ask a teammate to press “Remove key” in their Workbench to free a seat, or buy another plan.`
              : license?.reason === 'removed'
                ? 'Your team admin removed this browser from the Team plan. Ask them to add you back from the Team tab.'
              : license?.reason === 'offline'
                ? 'Could not reach the license server. Check your connection and try again.'
                : 'License key is not active. Check your Whop membership.';
          return { ok: false, error, entitlements, license };
        }
        return { ok: true, entitlements, license };
      }

      // ------------------------------------------------------------------
      // Module registry
      // ------------------------------------------------------------------
      case 'MODULE_GET_SETTINGS':
        return { ok: true, settings: await this.moduleSettings() };

      case 'MODULE_TOGGLE': {
        const moduleId = (message as { moduleId?: string }).moduleId;
        if (!isModuleId(moduleId)) return { ok: false, error: 'Unknown module' };
        const enabled = Boolean((message as { enabled?: boolean }).enabled);

        const snapshot = await this.deps.entitlements.snapshot();
        const settings = normalizeModuleSettings(await this.deps.repository.read<unknown>('local', MODULE_SETTINGS_KEY, undefined));
        if (enabled && !isModuleUsable(moduleId, { ...settings, modules: { ...settings.modules, [moduleId]: { enabled: true } } }, this.licenseTier(snapshot.tier))) {
          const required = moduleId === 'demoFlow' || moduleId === 'dataGuard' ? 'Starter' : 'Business';
          return { ok: false, error: `This module requires the ${required} tier` };
        }

        settings.modules[moduleId] = { enabled };
        await this.deps.repository.write('local', MODULE_SETTINGS_KEY, settings);
        return { ok: true, settings };
      }

      // ------------------------------------------------------------------
      // Demo Flow
      // ------------------------------------------------------------------
      case 'DEMO_START_RECORDING': {
        if (!(await this.moduleEnabled('demoFlow'))) return { ok: false, error: 'Demo Flow module is disabled' };
        if (!(await this.deps.entitlements.isAllowed('scenarioExport')) && (await this.deps.demoService.ownDemoCount()) >= FREE_LIMITS.demos) {
          return { ok: false, upgrade: true, error: `The free plan keeps ${FREE_LIMITS.demos} demos. Delete one, or upgrade to Pro for unlimited demos and sharing.` };
        }
        const title = String((message as { title?: string }).title ?? 'Untitled scenario');
        const scenario = await this.deps.demoService.startRecording(title, await this.pageContext());
        await this.broadcastRecordingState(true, typeof message.tabId === 'number' ? message.tabId : undefined);
        return { ok: true, scenario };
      }

      case 'DEMO_STOP_RECORDING': {
        const scenario = await this.deps.demoService.stopRecording();
        await this.broadcastRecordingState(false);
        if (!scenario) return { ok: false, error: 'No recording in progress' };
        return { ok: true, scenario };
      }

      case 'DEMO_RECORDING_STATUS':
        return { ok: true, recording: await this.deps.demoService.isRecording(), steps: await this.deps.demoService.recordingStepCount() };

      case 'DEMO_DELETE':
        if (message.scenarioId) await this.deps.demoService.deleteScenario(message.scenarioId);
        return { ok: true, scenarios: await this.deps.demoService.listScenarios() };

      case 'DEMO_RENAME':
        if (message.scenarioId && message.title) await this.deps.demoService.renameScenario(message.scenarioId, message.title);
        return { ok: true, scenarios: await this.deps.demoService.listScenarios() };

      case 'DEMO_EDIT_STEP':
        if (message.scenarioId && message.stepId) {
          await this.deps.demoService.editStep(message.scenarioId, message.stepId, { title: message.title, hint: message.hint, say: message.say });
        }
        return { ok: true, scenarios: await this.deps.demoService.listScenarios() };

      case 'DEMO_REMOVE_STEP':
        if (message.scenarioId && message.stepId) await this.deps.demoService.removeStep(message.scenarioId, message.stepId);
        return { ok: true, scenarios: await this.deps.demoService.listScenarios() };

      case 'DEMO_SHARE': {
        const scenario = (await this.deps.demoService.listScenarios()).find((item) => item.id === message.scenarioId);
        if (!scenario || scenario.steps.length === 0) return { ok: false, error: 'Demo not found' };
        const unlimited = await this.deps.entitlements.isAllowed('scenarioExport');
        const quota = await this.deps.demoService.shareQuota();
        if (!unlimited && quota.remaining === 0) {
          return {
            ok: false,
            upgrade: true,
            error: `Free plan: ${FREE_LIMITS.shares} shares every 5 days. Next free share ${quota.resetsAt ? new Date(quota.resetsAt).toLocaleString() : 'soon'}, or upgrade to Pro for unlimited sharing.`
          };
        }
        const url = await encodeShare({
          title: scenario.title,
          startUrl: scenario.startUrl ?? startUrlOf(scenario.steps),
          createdAt: scenario.createdAt,
          steps: scenario.steps.map(({ id: _id, at: _at, ...step }) => step)
        });
        if (!unlimited) await this.deps.demoService.recordShare();
        const after = unlimited ? undefined : await this.deps.demoService.shareQuota();
        return { ok: true, url, unlimited, remaining: after?.remaining, resetsAt: after?.resetsAt };
      }

      case 'DEMO_IMPORT': {
        try {
          let demo = await decodeShare(message.payload ?? '');
          if (message.origin) demo = rebaseDemo(demo, message.origin);
          const scenario = await this.deps.demoService.importScenario(demo);
          // The coach picks this up when the Odoo tab loads and starts at step 1.
          await this.deps.repository.write('local', 'owb.demo.replay', { scenarioId: scenario.id, index: 0, pending: true });
          const startUrl = demo.startUrl;
          if (startUrl) {
            // First time on this Odoo site: ask for access, then continue to the demo.
            const allowed = (await this.deps.isSiteAllowed?.(startUrl)) ?? true;
            const origin = new URL(startUrl).origin;
            await this.deps.openTab?.(allowed || !this.deps.grantPageUrl ? startUrl : this.deps.grantPageUrl(origin, startUrl));
          }
          return { ok: true, scenarioId: scenario.id, title: scenario.title, steps: scenario.steps.length, startUrl };
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : 'Could not open this demo link' };
        }
      }

      case 'DEMO_LIST_SCENARIOS':
        return { ok: true, scenarios: await this.deps.demoService.listScenarios() };

      case 'DEMO_REPLAY_START': {
        if (!(await this.moduleEnabled('demoFlow'))) return { ok: false, error: 'Demo Flow module is disabled' };
        const scenarioId = (message as { scenarioId?: string }).scenarioId ?? '';
        this.deps.demoService.resetReplay(scenarioId);
        const result = await this.deps.demoService.replayNext(scenarioId, await this.pageContext());
        return { ...result, ok: result.ok };
      }

      case 'DEMO_REPLAY_NEXT': {
        const scenarioId = (message as { scenarioId?: string }).scenarioId ?? '';
        const result = await this.deps.demoService.replayNext(scenarioId, await this.pageContext());
        try {
          const tabId = await this.deps.getActiveTabId();
          await this.deps.sendMessageToTab(tabId, {
            type: 'DEMO_REPLAY_STEP', ok: result.ok, step: result.step, reason: result.reason, timestamp: Date.now()
          });
        } catch {
          // Tab may be closed; the side panel still shows the state.
        }
        return { ...result, ok: result.ok };
      }

      case 'TAB_DUPLICATE': {
        try {
          const newTabId = await this.deps.duplicateActiveTab();
          return { ok: Boolean(newTabId), newTabId };
        } catch (error) {
          return errorResponse(error);
        }
      }

      // ------------------------------------------------------------------
      // AI (free offline summary / pro gateway)
      // ------------------------------------------------------------------
      case 'AI_CONFIGURE': {
        const endpoint = typeof message.endpoint === 'string' ? message.endpoint.trim() : undefined;
        if (endpoint && !/^https:\/\//.test(endpoint)) {
          return { ok: false, error: 'AI gateway endpoint must use HTTPS' };
        }
        if (endpoint) {
          await this.deps.repository.write('local', ROUTER_KEYS.aiConfig, { endpoint });
        } else {
          await this.deps.repository.remove('local', ROUTER_KEYS.aiConfig);
        }
        return { ok: true };
      }

      case 'AI_DIAGNOSE_REQUEST': {
        try {
          const tabId = await this.resolveTabId(message.tabId);
          const history = await this.deps.repository.read<SnapshotLike[]>('local', ROUTER_KEYS.snapshots, []);
          const snapshot = [...history].reverse().find((entry) => entry?.tabId === tabId);
          if (!snapshot) {
            return { ok: false, error: 'No debug snapshot available for this tab yet. Run Debug Watch first.' };
          }

          const proAllowed = await this.deps.entitlements.isAllowed('aiDiagnosis');
          // A team admin can switch AI off for the whole team; the offline summary still works.
          const teamAllowsAi = (await this.teamPolicy()).allowAiDiagnosis;
          const gateway = proAllowed && teamAllowsAi ? await this.deps.loadAiGateway() : undefined;

          if (gateway) {
            try {
              const response = await gateway.generate({
                prompt: 'Diagnose this Odoo debug snapshot.',
                context: snapshot as unknown as Record<string, unknown>
              });
              return {
                ok: true,
                diagnosis: {
                  summary: response.summary,
                  priority: snapshot.issues.some((issue) => issue.severity === 'critical') ? 'high' : 'medium',
                  actions: [],
                  confidence: 0.85,
                  source: 'gateway',
                  generatedAt: Date.now()
                }
              };
            } catch (error) {
              const fallback = localDiagnose(snapshot);
              const reason = error instanceof Error ? error.message : 'gateway unavailable';
              return { ok: true, diagnosis: { ...fallback, summary: `${fallback.summary} (AI gateway unavailable: ${reason})` } };
            }
          }

          return {
            ok: true,
            diagnosis: localDiagnose(snapshot),
            note: !teamAllowsAi
              ? 'Your team admin turned AI diagnosis off; this is the offline summary.'
              : proAllowed
              ? 'Configure an HTTPS AI gateway in the AI section for full AI diagnosis.'
              : 'Offline smart summary (free). Full AI diagnosis is a Pro feature.'
          };
        } catch (error) {
          return errorResponse(error);
        }
      }

      // ------------------------------------------------------------------
      // Team workspace (Team plan)
      // ------------------------------------------------------------------
      case 'TEAM_CALL': {
        if (!this.deps.team) return { ok: false, error: 'Team workspace unavailable' };
        if (!(await this.deps.entitlements.isAllowed('businessLicense'))) {
          return { ok: false, upgrade: true, error: 'Team features need a Team plan license.' };
        }
        const data = message.data ?? {};
        if (message.action === 'usage.sync') return (await this.syncTeamUsage(true)) ?? { ok: false, error: 'Team usage unavailable' };
        if (message.action === 'demos.share') {
          // Same compact payload as share links; stored in the team library instead of a URL.
          const scenario = (await this.deps.demoService.listScenarios()).find((item) => item.id === data.scenarioId);
          if (!scenario || scenario.steps.length === 0) return { ok: false, error: 'Demo not found' };
          const url = await encodeShare({
            title: scenario.title,
            startUrl: scenario.startUrl ?? startUrlOf(scenario.steps),
            createdAt: scenario.createdAt,
            steps: scenario.steps.map(({ id: _id, at: _at, ...step }) => step)
          });
          return this.deps.team.call('demos.add', { title: scenario.title, payload: url.replace(/^.*#d=/, ''), steps: scenario.steps.length });
        }
        const result = await this.deps.team.call(message.action, data);
        // Keep the policy locally so replay and AI checks work offline.
        const policy = result.ok ? (result.policy as Partial<TeamPolicy> | undefined) : undefined;
        if (policy) {
          await this.deps.repository.write('local', TEAM_POLICY_KEY, { ...DEFAULT_TEAM_POLICY, ...policy });
          // Team-wide AI gateway, unless this browser has its own.
          const ownAi = await this.deps.repository.read<{ endpoint?: string; fromTeam?: boolean } | undefined>('local', ROUTER_KEYS.aiConfig, undefined);
          if (policy.aiGatewayUrl && (!ownAi?.endpoint || ownAi.fromTeam)) {
            await this.deps.repository.write('local', ROUTER_KEYS.aiConfig, { endpoint: policy.aiGatewayUrl, fromTeam: true });
          } else if (!policy.aiGatewayUrl && ownAi?.fromTeam) {
            await this.deps.repository.remove('local', ROUTER_KEYS.aiConfig);
          }
        }
        return result;
      }

      default:
        return { ok: false, error: 'Unsupported message type' };
    }
  }
}

export type { DebugWatcher };
