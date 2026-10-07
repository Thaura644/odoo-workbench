export type MessageType =
  | 'CONTENT_CONTEXT'
  | 'RECORD_START'
  | 'STEP_CAPTURED'
  | 'REPLAY_NEXT'
  | 'RPC_REQUEST'
  | 'RPC_RESULT'
  | 'OPEN_SIDE_PANEL'
  | 'ERROR'
  // Debug mode (free tier)
  | 'DEBUG_ATTACH'
  | 'DEBUG_DETACH'
  | 'DEBUG_GET_STATE'
  | 'DEBUG_STATE'
  | 'DEBUG_SNAPSHOT_REQUEST'
  | 'DEBUG_SNAPSHOT'
  // Entitlements
  | 'ENTITLEMENTS_GET'
  | 'ENTITLEMENTS_RESULT'
  | 'LICENSE_SET'
  | 'PAGE_INFO'
  | 'DEMO_RECORDING_STATUS'
  | 'DEMO_DELETE'
  | 'DEMO_RENAME'
  | 'DEMO_EDIT_STEP'
  | 'DEMO_REMOVE_STEP'
  | 'DEMO_SHARE'
  | 'DEMO_IMPORT'
  // AI (paid tier)
  | 'AI_CONFIGURE'
  | 'AI_DIAGNOSE_REQUEST'
  | 'AI_DIAGNOSE_RESULT'
  // Module registry
  | 'MODULE_GET_SETTINGS'
  | 'MODULE_TOGGLE'
  // Demo Flow
  | 'DEMO_START_RECORDING'
  | 'DEMO_STOP_RECORDING'
  | 'DEMO_SCENARIO_SAVED'
  | 'DEMO_LIST_SCENARIOS'
  | 'DEMO_SCENARIOS_RESULT'
  | 'DEMO_REPLAY_START'
  | 'DEMO_REPLAY_NEXT'
  | 'DEMO_REPLAY_STEP'
  | 'RECORDING_STATE'
  | 'TAB_DUPLICATE'
  // Peak Performance (Pro)
  | 'PEAK_PERF_START'
  | 'PEAK_PERF_STOP'
  | 'PEAK_PERF_LIVE'
  | 'PEAK_PERF_LIVE_UPDATE'
  | 'PEAK_PERF_ACTION'
  // MicroLog (Business)
  | 'MICROLOG_START'
  | 'MICROLOG_STOP'
  | 'MICROLOG_STATE'
  | 'MICROLOG_SET_TASK'
  | 'MICROLOG_MANUAL_ENTRY'
  | 'MICROLOG_ACTIVITY'
  | 'MICROLOG_DAILY_SUMMARY'
  | 'MICROLOG_CREATE_DRAFT'
  | 'MICROLOG_AI_SUMMARY'
  // Team workspace (Team plan)
  | 'TEAM_CALL';

export interface BaseMessage<TType extends MessageType> {
  type: TType;
  requestId?: string;
  /** Target tab; the router falls back to the active tab when omitted. */
  tabId?: number;
  timestamp: number;
}

export interface ContentContextMessage extends BaseMessage<'CONTENT_CONTEXT'> {
  url: string;
  title: string;
  db?: string;
  model?: string;
  recordId?: number;
  userName?: string;
  route?: string;
  /** Rich context (shared engine): */
  company?: string;
  odooVersion?: string;
  viewType?: 'form' | 'list' | 'kanban' | 'other';
  actionId?: number;
  menuId?: number;
  urlHash?: string;
}

export interface RecordStartMessage extends BaseMessage<'RECORD_START'> {
  title: string;
}

export interface StepCapturedMessage extends BaseMessage<'STEP_CAPTURED'> {
  kind: import('@/modules/demo/demoEngine').DemoStepKind;
  selector?: string;
  label?: string;
  value?: string;
  route?: string;
  title?: string;
  hint?: string;
  say?: string;
  target?: import('@/modules/demo/demoEngine').StepTarget;
  model?: string;
  viewType?: string;
  breadcrumb?: string;
  url?: string;
}

export interface ReplayNextMessage extends BaseMessage<'REPLAY_NEXT'> {
  scenarioId: string;
  nextStepIndex: number;
}

/**
 * Worker -> content script same-origin RPC bridge. The content script runs on
 * the Odoo origin, so it can POST JSON-RPC with the user's own session
 * (credentials: include) without the extension needing cookies or passwords.
 */
export interface RpcRequestMessage extends BaseMessage<'RPC_REQUEST'> {
  requestId: string;
  rpc: { path: string; params: Record<string, unknown> };
}

export interface RpcResultMessage extends BaseMessage<'RPC_RESULT'> {
  requestId: string;
  success: boolean;
  result?: unknown;
  error?: string;
}

export interface OpenSidePanelMessage extends BaseMessage<'OPEN_SIDE_PANEL'> {
  tabId?: number;
}

export interface ErrorMessage extends BaseMessage<'ERROR'> {
  code: 'SESSION_REQUIRED' | 'VALIDATION_ERROR' | 'INVALID_MESSAGE' | 'DEBUG_TARGET_CLOSED' | 'ALREADY_ATTACHED';
  message: string;
}

// ---------------------------------------------------------------------------
// Debug mode
// ---------------------------------------------------------------------------

export type DebugWatcher = 'network' | 'console' | 'dom' | 'performance';

export interface DebugAttachMessage extends BaseMessage<'DEBUG_ATTACH'> {
  tabId?: number;
  watchers?: DebugWatcher[];
}

export interface DebugDetachMessage extends BaseMessage<'DEBUG_DETACH'> {
  tabId?: number;
}

export interface DebugGetStateMessage extends BaseMessage<'DEBUG_GET_STATE'> {
  tabId?: number;
}

export interface DebugStateMessage extends BaseMessage<'DEBUG_STATE'> {
  tabId: number;
  attached: boolean;
  reason?: string;
}

export interface DebugSnapshotRequestMessage extends BaseMessage<'DEBUG_SNAPSHOT_REQUEST'> {
  tabId?: number;
}

export interface DebugSnapshotMessage extends BaseMessage<'DEBUG_SNAPSHOT'> {
  tabId: number;
  snapshot: DebugSnapshot;
}

// ---------------------------------------------------------------------------
// Entitlements
// ---------------------------------------------------------------------------

export interface EntitlementsGetMessage extends BaseMessage<'ENTITLEMENTS_GET'> {}

export interface LicenseSetMessage extends BaseMessage<'LICENSE_SET'> {
  /** Whop license key; empty or omitted removes the stored key. */
  licenseKey?: string;
}

export interface PageInfoMessage extends BaseMessage<'PAGE_INFO'> {}

/** Demo library management from the side panel. */
export interface DemoManageMessage extends BaseMessage<'DEMO_RECORDING_STATUS' | 'DEMO_DELETE' | 'DEMO_RENAME' | 'DEMO_EDIT_STEP' | 'DEMO_REMOVE_STEP' | 'DEMO_SHARE' | 'DEMO_IMPORT'> {
  /** DEMO_IMPORT: the share link or its `#d=` payload. */
  payload?: string;
  /** DEMO_IMPORT: open the demo on this Odoo site instead of the recorded one. */
  origin?: string;
  scenarioId?: string;
  stepId?: string;
  title?: string;
  hint?: string;
  say?: string;
}

/**
 * Team workspace call. `action` is a server action (see server/lib/team.ts),
 * plus two the worker assembles itself: 'demos.share' ({ scenarioId }) and
 * 'usage.sync' (report this browser's recent totals).
 */
export interface TeamCallMessage extends BaseMessage<'TEAM_CALL'> {
  action: string;
  data?: Record<string, unknown>;
}

export interface EntitlementsResultMessage extends BaseMessage<'ENTITLEMENTS_RESULT'> {
  entitlements: EntitlementSnapshot;
}

// ---------------------------------------------------------------------------
// AI
// ---------------------------------------------------------------------------

export interface AiConfigureMessage extends BaseMessage<'AI_CONFIGURE'> {
  endpoint?: string;
  apiKey?: string;
}

export interface AiDiagnoseRequestMessage extends BaseMessage<'AI_DIAGNOSE_REQUEST'> {
  tabId?: number;
}

export type AiDiagnosis = {
  summary: string;
  priority: 'low' | 'medium' | 'high';
  actions: string[];
  confidence: number;
  source: 'local' | 'gateway';
  generatedAt: number;
};

export interface AiDiagnoseResultMessage extends BaseMessage<'AI_DIAGNOSE_RESULT'> {
  ok: boolean;
  diagnosis?: AiDiagnosis;
  error?: string;
}

// ---------------------------------------------------------------------------
// Module registry
// ---------------------------------------------------------------------------

export interface ModuleGetSettingsMessage extends BaseMessage<'MODULE_GET_SETTINGS'> {}

export interface ModuleToggleMessage extends BaseMessage<'MODULE_TOGGLE'> {
  moduleId: string;
  enabled: boolean;
}

// ---------------------------------------------------------------------------
// Demo Flow
// ---------------------------------------------------------------------------

export interface DemoStartRecordingMessage extends BaseMessage<'DEMO_START_RECORDING'> {
  title?: string;
}

export interface DemoStopRecordingMessage extends BaseMessage<'DEMO_STOP_RECORDING'> {}

export interface DemoScenarioSavedMessage extends BaseMessage<'DEMO_SCENARIO_SAVED'> {
  ok: boolean;
  scenario?: unknown;
  error?: string;
}

export interface DemoListScenariosMessage extends BaseMessage<'DEMO_LIST_SCENARIOS'> {}

export interface DemoScenariosResultMessage extends BaseMessage<'DEMO_SCENARIOS_RESULT'> {
  scenarios: unknown[];
}

export interface DemoReplayStartMessage extends BaseMessage<'DEMO_REPLAY_START'> {
  scenarioId: string;
}

export interface DemoReplayNextMessage extends BaseMessage<'DEMO_REPLAY_NEXT'> {
  scenarioId: string;
  nextStepIndex: number;
}

export interface DemoReplayStepMessage extends BaseMessage<'DEMO_REPLAY_STEP'> {
  ok: boolean;
  step?: unknown;
  reason?: string;
  done?: boolean;
}

export interface TabDuplicateMessage extends BaseMessage<'TAB_DUPLICATE'> {}

export interface RecordingStateMessage extends BaseMessage<'RECORDING_STATE'> {
  recording: boolean;
  scenarioId?: string;
}

// ---------------------------------------------------------------------------
// Peak Performance (Pro)
// ---------------------------------------------------------------------------

export interface PeakPerfStartMessage extends BaseMessage<'PEAK_PERF_START'> {
  tabId?: number;
}

export interface PeakPerfStopMessage extends BaseMessage<'PEAK_PERF_STOP'> {
  tabId?: number;
}

export interface PeakPerfLiveMessage extends BaseMessage<'PEAK_PERF_LIVE'> {
  tabId?: number;
}

/** Pushed by the worker to the side panel on each sampling tick while live. */
export interface PeakPerfLiveUpdateMessage extends BaseMessage<'PEAK_PERF_LIVE_UPDATE'> {
  report: PeakPerfReport;
}

export interface PeakPerfActionMessage extends BaseMessage<'PEAK_PERF_ACTION'> {
  action: 'reloadTab' | 'reduceWatch';
  tabId?: number;
}

// ---------------------------------------------------------------------------
// MicroLog (Business)
// ---------------------------------------------------------------------------

export type MicroLogTaskSource = 'url' | 'view' | 'form' | 'manual';

export type MicroLogTask = {
  model: string;
  recordId: number;
  name?: string;
  source: MicroLogTaskSource;
  detectedAt: number;
};

export type MicroLogEntry = {
  id: string;
  /** Local calendar day (YYYY-MM-DD) the time belongs to. */
  date: string;
  startedAt: number;
  durationMs: number;
  model: string;
  recordId: number;
  taskName?: string;
  description?: string;
  billable: boolean;
  source: 'timer' | 'manual';
  /** Time spent inactive while this session was running. */
  idleMs?: number;
  /** Set once the entry has been pushed into Odoo as a timesheet line. */
  pushed?: boolean;
};

export type MicroLogDraft = {
  model: string;
  recordId: number;
  taskName?: string;
  hours: number;
  description: string;
  billable: boolean;
  entryIds: string[];
  /** One Odoo timesheet line per task record. */
  lines: Array<{ model: string; recordId: number; taskName?: string; hours: number; description: string; billable: boolean; entryIds: string[] }>;
};

export type MicroLogSummary = {
  date: string;
  totalMs: number;
  billableMs: number;
  idleMs: number;
  perTask: Array<{ key: string; name: string; ms: number }>;
  narrative: string;
  /** AI-generated summary (Pro) when a gateway is configured. */
  ai?: string;
};

export type MicroLogTimerState = {
  active: boolean;
  startedAt?: number;
  elapsedMs?: number;
  idleMs?: number;
  idleWarning?: boolean;
  task?: MicroLogTask;
};

export interface MicroLogStartMessage extends BaseMessage<'MICROLOG_START'> {
  task?: { model?: string; recordId?: number; name?: string; source?: MicroLogTaskSource };
}

export interface MicroLogStopMessage extends BaseMessage<'MICROLOG_STOP'> {
  description?: string;
  billable?: boolean;
}

export interface MicroLogStateMessage extends BaseMessage<'MICROLOG_STATE'> {}

export interface MicroLogSetTaskMessage extends BaseMessage<'MICROLOG_SET_TASK'> {
  model?: string;
  recordId?: number;
  name?: string;
  source?: MicroLogTaskSource;
}

export interface MicroLogManualEntryMessage extends BaseMessage<'MICROLOG_MANUAL_ENTRY'> {
  model: string;
  recordId: number;
  name?: string;
  description?: string;
  minutes: number;
  billable?: boolean;
}

export interface MicroLogActivityMessage extends BaseMessage<'MICROLOG_ACTIVITY'> {
  kind: MicroLogTaskSource;
  model?: string;
  recordId?: number;
  name?: string;
}

export interface MicroLogDailySummaryMessage extends BaseMessage<'MICROLOG_DAILY_SUMMARY'> {
  date?: string;
}

export interface MicroLogCreateDraftMessage extends BaseMessage<'MICROLOG_CREATE_DRAFT'> {
  date?: string;
}

export interface MicroLogAiSummaryMessage extends BaseMessage<'MICROLOG_AI_SUMMARY'> {
  date?: string;
}

export type PeakPerfReport = {
  tabId: number;
  generatedAt: number;
  /** 0-100. Higher is better. */
  score: number;
  grade: 'excellent' | 'good' | 'fair' | 'poor';
  metrics: {
    avgFps: number;
    p95RequestMs: number;
    heapUsedMb: number;
    heapGrowthMbPerMin: number;
    domNodes: number;
    errorCount: number;
  };
  /** Suspected memory leak when heapGrowthMbPerMin exceeds the threshold. */
  leakSuspected: boolean;
  recommendations: string[];
  actions: Array<{ id: 'reloadTab' | 'reduceWatch'; label: string; description: string }>;
};

export type WorkbenchMessage =
  | ContentContextMessage
  | RecordStartMessage
  | StepCapturedMessage
  | ReplayNextMessage
  | RpcRequestMessage
  | RpcResultMessage
  | OpenSidePanelMessage
  | ErrorMessage
  | DebugAttachMessage
  | DebugDetachMessage
  | DebugGetStateMessage
  | DebugStateMessage
  | DebugSnapshotRequestMessage
  | DebugSnapshotMessage
  | EntitlementsGetMessage
  | EntitlementsResultMessage
  | AiConfigureMessage
  | AiDiagnoseRequestMessage
  | AiDiagnoseResultMessage
  | ModuleGetSettingsMessage
  | ModuleToggleMessage
  | DemoStartRecordingMessage
  | DemoStopRecordingMessage
  | DemoScenarioSavedMessage
  | DemoListScenariosMessage
  | DemoScenariosResultMessage
  | DemoReplayStartMessage
  | DemoReplayNextMessage
  | DemoReplayStepMessage
  | TabDuplicateMessage
  | RecordingStateMessage
  | PeakPerfStartMessage
  | PeakPerfStopMessage
  | PeakPerfLiveMessage
  | PeakPerfLiveUpdateMessage
  | PeakPerfActionMessage
  | MicroLogStartMessage
  | MicroLogStopMessage
  | MicroLogStateMessage
  | MicroLogSetTaskMessage
  | MicroLogManualEntryMessage
  | MicroLogActivityMessage
  | MicroLogDailySummaryMessage
  | MicroLogCreateDraftMessage
  | MicroLogAiSummaryMessage
  | LicenseSetMessage
  | PageInfoMessage
  | DemoManageMessage
  | TeamCallMessage;

// ---------------------------------------------------------------------------
// Debug domain types
// ---------------------------------------------------------------------------

export type NetworkEntry = {
  url: string;
  method: string;
  status?: number;
  durationMs?: number;
  sizeBytes?: number;
  mime?: string;
  failed?: boolean;
  errorText?: string;
};

export type ConsoleEntry = {
  level: 'log' | 'warning' | 'error';
  text: string;
  timestamp: number;
};

export type DomCounters = {
  nodes: number;
  listeners: number;
};

export type PerfSample = {
  timestamp: number;
  fps: number;
  scriptDurationMs: number;
  layoutCount: number;
  nodes: number;
  /** JS heap in use, megabytes (from CDP JSHeapUsedSize). */
  heapUsedMb: number;
};

export type DebugIssue = {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  code:
    | 'SLOW_RPC'
    | 'FAILED_REQUEST'
    | 'LONG_TASK'
    | 'LOW_FPS'
    | 'DOM_BLOAT'
    | 'LARGE_PAYLOAD'
    | 'CONSOLE_ERROR'
    | 'CACHE_HEAVY_RESPONSE';
  title: string;
  detail: string;
  evidence?: string;
};

export type DebugSnapshot = {
  tabId: number;
  capturedAt: number;
  odoo?: { db?: string; model?: string; route?: string; version?: string };
  network: NetworkEntry[];
  console: ConsoleEntry[];
  perf: PerfSample[];
  dom: DomCounters;
  totals: {
    requestCount: number;
    slowRequestCount: number;
    failedRequestCount: number;
    errorCount: number;
    avgRequestMs: number;
    p95RequestMs: number;
    cacheBytes: number;
    avgFps: number;
    maxNodes: number;
  };
  issues: DebugIssue[];
  truncated: boolean;
};

// ---------------------------------------------------------------------------
// Entitlements domain types
// ---------------------------------------------------------------------------

export type FeatureKey =
  | 'debugMode'
  | 'aiDiagnosis'
  | 'replayEngine'
  | 'workspaces'
  | 'scenarioExport'
  | 'peakPerformance'
  | 'businessLicense';

export type LicenseTier = 'free' | 'pro' | 'business';

export type FeatureEntitlement = {
  key: FeatureKey;
  label: string;
  tier: LicenseTier;
  enabled: boolean;
};

export type EntitlementSnapshot = {
  tier: LicenseTier;
  features: FeatureEntitlement[];
  source: 'default' | 'license';
};

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

import type { DemoScenario, DemoStep } from '@/modules/demo/demoEngine';
export type { DemoScenario, DemoStep };

const DEBUG_WATCHERS: readonly DebugWatcher[] = ['network', 'console', 'dom', 'performance'];

export function isDebugWatcher(value: unknown): value is DebugWatcher {
  return typeof value === 'string' && (DEBUG_WATCHERS as readonly unknown[]).includes(value);
}

export function isWorkbenchMessage(value: unknown): value is WorkbenchMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as { type?: unknown; timestamp?: unknown };
  if (typeof message.type !== 'string' || typeof message.timestamp !== 'number') return false;
  const knownTypes: readonly string[] = [
    'CONTENT_CONTEXT', 'RECORD_START', 'STEP_CAPTURED', 'REPLAY_NEXT', 'RPC_REQUEST',
    'RPC_RESULT', 'OPEN_SIDE_PANEL', 'ERROR', 'DEBUG_ATTACH', 'DEBUG_DETACH', 'DEBUG_GET_STATE', 'DEBUG_STATE',
    'DEBUG_SNAPSHOT_REQUEST', 'DEBUG_SNAPSHOT', 'ENTITLEMENTS_GET', 'ENTITLEMENTS_RESULT', 'LICENSE_SET', 'PAGE_INFO', 'DEMO_RECORDING_STATUS', 'DEMO_DELETE', 'DEMO_RENAME', 'DEMO_EDIT_STEP', 'DEMO_REMOVE_STEP', 'DEMO_SHARE', 'DEMO_IMPORT',
    'AI_CONFIGURE', 'AI_DIAGNOSE_REQUEST', 'AI_DIAGNOSE_RESULT',
    'MODULE_GET_SETTINGS', 'MODULE_TOGGLE', 'DEMO_START_RECORDING', 'DEMO_STOP_RECORDING',
    'DEMO_SCENARIO_SAVED', 'DEMO_LIST_SCENARIOS', 'DEMO_SCENARIOS_RESULT', 'DEMO_REPLAY_START',
    'DEMO_REPLAY_NEXT', 'DEMO_REPLAY_STEP', 'RECORDING_STATE', 'TAB_DUPLICATE',
    'PEAK_PERF_START', 'PEAK_PERF_STOP', 'PEAK_PERF_LIVE', 'PEAK_PERF_LIVE_UPDATE', 'PEAK_PERF_ACTION',
    'MICROLOG_START', 'MICROLOG_STOP', 'MICROLOG_STATE', 'MICROLOG_SET_TASK', 'MICROLOG_MANUAL_ENTRY',
    'MICROLOG_ACTIVITY', 'MICROLOG_DAILY_SUMMARY', 'MICROLOG_CREATE_DRAFT', 'MICROLOG_AI_SUMMARY',
    'TEAM_CALL'
  ];
  return knownTypes.includes(message.type);
}
