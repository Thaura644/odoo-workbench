import type { AiGateway } from '@/modules/ai/aiGateway';
import type { MicroLogEntry, MicroLogDraft, MicroLogSummary, MicroLogTask } from '@/messaging/protocol';
import { redactSensitiveText } from '@/security/redaction';

export const MICROLOG_KEY = 'owb.microlog.entries';
export const MAX_MICROLOG_ENTRIES = 500;
export const MICROLOG_SESSIONS_KEY = 'owb.microlog.sessions';

export const MICROLOG_LIMITS = {
  /** Minutes of inactivity before the timer is flagged as idle. */
  idleAfterMin: 10,
  /** Smallest session kept after rounding, minutes. */
  minSessionMin: 1,
  /** Round every duration to this many minutes (quarter-hour for Odoo timesheets). */
  roundToMin: 15,
  /** Maximum entries retained in local storage. */
  maxEntries: MAX_MICROLOG_ENTRIES,
  /** Maximum tasks listed in a daily summary. */
  maxSummaryTasks: 10
} as const;

export const MICROLOG_MODEL = 'account.analytic.line';

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Local calendar day (YYYY-MM-DD) for a timestamp. */
export function localDate(timestamp: number): string {
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Parse 'HH:MM' into minutes since midnight; NaN when malformed. */
export function parseClock(value: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return Number.NaN;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return Number.NaN;
  return hours * 60 + minutes;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// ---------------------------------------------------------------------------
// Task detection: derive the Odoo task the user is working on from context.
// ---------------------------------------------------------------------------

export type TaskContext = {
  model?: string;
  recordId?: number;
  title?: string;
  route?: string;
};

const NON_TASK_MODELS = new Set(['res.users', 'res.company', 'ir.ui.view', 'ir.actions.act_window']);

function inferModel(route: string | undefined): string | undefined {
  // Odoo web-client hashes look like #action=..&model=crm.lead&view_type=form
  const match = route?.match(/model=([a-z0-9_.]+)/i);
  return match?.[1];
}

export function detectTask(context: TaskContext): MicroLogTask | undefined {
  const model = context.model ?? inferModel(context.route);
  if (!model || !context.recordId || context.recordId <= 0) return undefined;
  if (NON_TASK_MODELS.has(model)) return undefined;

  // Prefer the Odoo breadcrumb/document title ("Partner - #12 - Odoo").
  const name = context.title
    ?.replace(/[-–|]?\s*Odoo\s*$/i, '')
    .replace(/\s*#\d+\s*$/, '')
    .trim();
  return {
    model,
    recordId: context.recordId,
    name: name && name.length > 0 ? redactSensitiveText(name).slice(0, 160) : undefined,
    source: context.model ? 'form' : 'url',
    detectedAt: Date.now()
  };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export type MicroLogStorage = {
  read: <T>(key: string, fallback: T) => Promise<T>;
  write: <T>(key: string, value: T) => Promise<void>;
};

export type TimerSession = {
  startedAt: number;
  task?: MicroLogTask;
  /** Last observed user activity, used for the idle warning. */
  lastActivityAt: number;
  /** Total inactive time folded into the session. */
  idleMs: number;
};

/** Readable description shown in the side panel before pushing to Odoo. */
export function describeTask(task: MicroLogTask | undefined): string {
  if (!task) return 'No Odoo task detected';
  return task.name ? `${task.model} #${task.recordId} — ${task.name}` : `${task.model} #${task.recordId}`;
}

export class MicroLogService {
  /** One active timer session per browser tab. */
  private readonly sessions = new Map<number, TimerSession>();

  /**
   * @param sessionStorage optional store (chrome.storage.session in the worker) so
   * running timers survive MV3 service-worker shutdowns.
   */
  constructor(
    private readonly storage: MicroLogStorage,
    private readonly sessionStorage?: MicroLogStorage
  ) {}

  /** Reload running timers after a service-worker restart. */
  async restoreSessions(): Promise<void> {
    if (!this.sessionStorage) return;
    const saved = await this.sessionStorage.read<Array<[number, TimerSession]>>(MICROLOG_SESSIONS_KEY, []);
    for (const [tabId, session] of saved) {
      if (!this.sessions.has(tabId)) this.sessions.set(tabId, session);
    }
  }

  private async persistSessions(): Promise<void> {
    await this.sessionStorage?.write(MICROLOG_SESSIONS_KEY, [...this.sessions.entries()]);
  }

  private async appendEntry(entry: MicroLogEntry): Promise<MicroLogEntry[]> {
    const entries = await this.storage.read<MicroLogEntry[]>(MICROLOG_KEY, []);
    const next = [...entries, entry].slice(-MICROLOG_LIMITS.maxEntries);
    await this.storage.write(MICROLOG_KEY, next);
    return next;
  }

  // -- Timer ----------------------------------------------------------------

  async startTimer(tabId: number, context: TaskContext): Promise<TimerSession> {
    const task = detectTask(context);
    const session: TimerSession = { startedAt: Date.now(), task, lastActivityAt: Date.now(), idleMs: 0 };
    this.sessions.set(tabId, session);
    await this.persistSessions();
    return session;
  }

  async stopTimer(tabId: number, options: { description?: string; billable?: boolean } = {}): Promise<MicroLogEntry | undefined> {
    const session = this.sessions.get(tabId);
    if (!session) return undefined;
    this.sessions.delete(tabId);
    await this.persistSessions();

    const durationMs = Date.now() - session.startedAt;
    const idleMs = Math.max(session.idleMs, Math.max(0, Date.now() - session.lastActivityAt));
    const billable = options.billable ?? true;

    if (durationMs < MICROLOG_LIMITS.minSessionMin * 60_000) {
      // Too short to matter — drop instead of cluttering the log.
      return undefined;
    }

    const entry: MicroLogEntry = {
      id: crypto.randomUUID(),
      date: localDate(session.startedAt),
      startedAt: session.startedAt,
      durationMs,
      model: session.task?.model ?? 'unknown',
      recordId: session.task?.recordId ?? 0,
      taskName: session.task?.name,
      description: options.description ? redactSensitiveText(options.description).slice(0, 400) : undefined,
      billable,
      source: 'timer',
      idleMs
    };
    await this.appendEntry(entry);
    return entry;
  }

  timerState(tabId: number, now = Date.now()): {
    active: boolean;
    startedAt?: number;
    elapsedMs?: number;
    idleMs?: number;
    idleWarning?: boolean;
    task?: MicroLogTask;
  } {
    const session = this.sessions.get(tabId);
    if (!session) return { active: false };
    const idleForMs = now - session.lastActivityAt;
    return {
      active: true,
      startedAt: session.startedAt,
      elapsedMs: now - session.startedAt,
      idleMs: session.idleMs + (idleForMs > 0 ? idleForMs : 0),
      idleWarning: idleForMs > MICROLOG_LIMITS.idleAfterMin * 60_000,
      task: session.task
    };
  }

  /** Report user activity: refreshes the idle clock and optionally re-targets the session. */
  async reportActivity(tabId: number, context?: TaskContext, kind: 'url' | 'view' | 'form' | 'manual' = 'form'): Promise<{ switched: boolean; task?: MicroLogTask }> {
    const session = this.sessions.get(tabId);
    const detected = context ? detectTask(context) : undefined;
    if (!session) return { switched: false, task: detected };

    session.lastActivityAt = Date.now();
    if (detected && kind !== 'manual') session.task = detected;
    await this.persistSessions();
    return { switched: Boolean(detected), task: session.task };
  }

  /** Manual task override while the timer runs. */
  setTask(tabId: number, task: MicroLogTask | undefined): void {
    const session = this.sessions.get(tabId);
    if (!session) return;
    session.task = task;
    session.lastActivityAt = Date.now();
    void this.persistSessions();
  }

  // -- Manual entries ---------------------------------------------------------

  async addManualEntry(input: {
    model: string;
    recordId: number;
    name?: string;
    description?: string;
    minutes: number;
    fromClock?: string;
    toClock?: string;
    billable?: boolean;
  }): Promise<MicroLogEntry> {
    const minutes = clamp(Math.round(input.minutes), 1, 24 * 60);
    let durationMs = minutes * 60_000;
    let startedAt = Date.now() - durationMs;

    if (input.fromClock && input.toClock) {
      const from = parseClock(input.fromClock);
      const to = parseClock(input.toClock);
      if (!Number.isNaN(from) && !Number.isNaN(to)) {
        durationMs = (to >= from ? to - from : 24 * 60 - from + to) * 60_000;
        startedAt = Date.now() - durationMs;
      }
    }

    const entry: MicroLogEntry = {
      id: crypto.randomUUID(),
      date: localDate(startedAt),
      startedAt,
      durationMs,
      model: input.model,
      recordId: input.recordId,
      taskName: input.name ? redactSensitiveText(input.name).slice(0, 160) : undefined,
      description: input.description ? redactSensitiveText(input.description).slice(0, 400) : undefined,
      billable: input.billable ?? true,
      source: 'manual'
    };
    await this.appendEntry(entry);
    return entry;
  }

  // -- Summaries & drafts ------------------------------------------------------

  entriesForDate(date: string): Promise<MicroLogEntry[]> {
    return this.storage.read<MicroLogEntry[]>(MICROLOG_KEY, []).then((entries) => entries.filter((entry) => entry.date === date));
  }

  async dailySummary(date: string): Promise<MicroLogSummary> {
    const entries = (await this.entriesForDate(date)).filter((entry) => entry.source !== undefined);
    const perTask = new Map<string, { name: string; ms: number }>();
    let totalMs = 0;
    let billableMs = 0;
    let idleMs = 0;

    for (const entry of entries) {
      totalMs += entry.durationMs;
      if (entry.billable) billableMs += entry.durationMs;
      idleMs += entry.idleMs ?? 0;
      const key = `${entry.model}#${entry.recordId}`;
      const current = perTask.get(key) ?? { name: entry.taskName ?? key, ms: 0 };
      current.ms += entry.durationMs;
      perTask.set(key, current);
    }

    const tasks = [...perTask.entries()]
      .map(([key, value]) => ({ key, name: value.name, ms: value.ms }))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, MICROLOG_LIMITS.maxSummaryTasks);

    const hours = (ms: number) => (ms / 3_600_000).toFixed(1).replace(/\.0$/, '');
    const narrativeParts = tasks.slice(0, 3).map((task) => `${hours(task.ms)}h on ${task.name}`);
    const narrative =
      tasks.length === 0
        ? 'No tracked time for this day yet.'
        : `${hours(totalMs)}h tracked: ${narrativeParts.join(', ')}${tasks.length > 3 ? ` (+${tasks.length - 3} more)` : ''}.`;

    return { date, totalMs, billableMs, idleMs, perTask: tasks, narrative };
  }

  /** Weekly rollup (Pro): last 7 days including the given date. */
  async weeklySummary(date: string): Promise<Array<{ date: string; totalMs: number; billableMs: number }>> {
    const entries = await this.storage.read<MicroLogEntry[]>(MICROLOG_KEY, []);
    const end = new Date(`${date}T12:00:00`);
    const days: Array<{ date: string; totalMs: number; billableMs: number }> = [];
    for (let offset = 6; offset >= 0; offset--) {
      const day = new Date(end);
      day.setDate(day.getDate() - offset);
      const key = localDate(day.getTime());
      const dayEntries = entries.filter((entry) => entry.date === key);
      days.push({
        date: key,
        totalMs: dayEntries.reduce((sum, entry) => sum + entry.durationMs, 0),
        billableMs: dayEntries.filter((entry) => entry.billable).reduce((sum, entry) => sum + entry.durationMs, 0)
      });
    }
    return days;
  }

  /**
   * Build a pending Odoo timesheet draft from the day's unpushed entries,
   * merging consecutive rows for the same Odoo record.
   */
  async buildDraft(date: string): Promise<MicroLogDraft | undefined> {
    const entries = (await this.entriesForDate(date)).filter((entry) => !entry.pushed);
    if (entries.length === 0) return undefined;

    // Group by Odoo record; keep the first task name as the label.
    const byRecord = new Map<string, MicroLogEntry[]>();
    for (const entry of entries) {
      const key = `${entry.model}#${entry.recordId}`;
      byRecord.set(key, [...(byRecord.get(key) ?? []), entry]);
    }

    const lines = [...byRecord.entries()].map(([key, group]) => {
      const rawMinutes = group.reduce((sum, entry) => sum + entry.durationMs / 60_000, 0);
      const roundedMinutes = Math.max(MICROLOG_LIMITS.roundToMin, Math.round(rawMinutes / MICROLOG_LIMITS.roundToMin) * MICROLOG_LIMITS.roundToMin);
      const [model, recordId] = key.split('#');
      return {
        model,
        recordId: Number(recordId) || 0,
        taskName: group[0].taskName,
        hours: Math.round((roundedMinutes / 60) * 100) / 100,
        billable: group.some((entry) => entry.billable),
        description: group
          .map((entry) => entry.description ?? (entry.source === 'timer' ? `Worked on ${entry.taskName ?? model}` : undefined))
          .filter(Boolean)
          .slice(0, 5)
          .join('; '),
        group
      };
    });

    const draftLines = lines.map((line) => ({ ...line, entryIds: line.group.map((entry) => entry.id) }));
    const draft: MicroLogDraft = {
      model: draftLines[0].model,
      recordId: draftLines[0].recordId,
      taskName: draftLines[0].taskName,
      hours: Math.round(draftLines.reduce((sum, line) => sum + line.hours, 0) * 100) / 100,
      description: draftLines.map((line) => `${line.taskName ?? `${line.model}#${line.recordId}`}: ${line.hours}h`).join(' | '),
      billable: draftLines.some((line) => line.billable),
      entryIds: draftLines.flatMap((line) => line.entryIds),
      lines: draftLines.map(({ group: _group, ...line }) => line)
    };
    return draft;
  }

  /** Replace the description of a stored entry (used for AI-generated text). */
  async updateDescription(entryId: string, description: string): Promise<MicroLogEntry | undefined> {
    const entries = await this.storage.read<MicroLogEntry[]>(MICROLOG_KEY, []);
    const updated = entries.map((entry) =>
      entry.id === entryId ? { ...entry, description: redactSensitiveText(description).slice(0, 400) } : entry
    );
    await this.storage.write(MICROLOG_KEY, updated);
    return updated.find((entry) => entry.id === entryId);
  }

  /** Mark entries as pushed once the draft reached Odoo. */
  async markPushed(entryIds: string[]): Promise<void> {
    if (entryIds.length === 0) return;
    const entries = await this.storage.read<MicroLogEntry[]>(MICROLOG_KEY, []);
    const pushed = new Set(entryIds);
    await this.storage.write(
      MICROLOG_KEY,
      entries.map((entry) => (pushed.has(entry.id) ? { ...entry, pushed: true } : entry))
    );
  }

  // -- AI (Pro) -------------------------------------------------------------

  /** Ask the configured gateway for polished timesheet descriptions. */
  async aiDescription(gateway: AiGateway, entries: MicroLogEntry[]): Promise<string | undefined> {
    if (!gateway || entries.length === 0) return undefined;
    try {
      const response = await gateway.generate({
        prompt:
          'Write 3-5 concise professional timesheet descriptions for these Odoo work sessions. ' +
          'Each line: what was done, suitable for a client-facing timesheet. No private data, no invented work.',
        context: {
          sessions: entries.map((entry) => ({
            task: entry.taskName ?? `${entry.model}#${entry.recordId}`,
            minutes: Math.round(entry.durationMs / 60_000),
            notes: entry.description ?? ''
          }))
        }
      });
      return response.approved ? response.summary : undefined;
    } catch {
      return undefined;
    }
  }

  /** AI day summary: falls back to the deterministic narrative when unavailable. */
  async aiSummary(gateway: AiGateway, summary: MicroLogSummary): Promise<string> {
    if (!gateway) return summary.narrative;
    try {
      const response = await gateway.generate({
        prompt:
          'Summarize this Odoo work day in 2-3 sentences for a team lead: focus, billable share, and any task worth follow-up. ' +
          'No private data.',
        context: {
          date: summary.date,
          totalMs: summary.totalMs,
          billableMs: summary.billableMs,
          idleMs: summary.idleMs,
          perTask: summary.perTask
        }
      });
      return response.approved ? response.summary : summary.narrative;
    } catch {
      return summary.narrative;
    }
  }
}
