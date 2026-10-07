import type { DemoScenario, DemoStep } from '@/modules/demo/demoEngine';
import { redactSensitiveText } from '@/security/redaction';
import { isProtectedDatabase } from '@/team/teamClient';

export type ScenarioBaseline = {
  db?: string;
  company?: string;
  model?: string;
  route?: string;
  recordId?: number;
};

/** Scenario as persisted: DemoScenario + presentation baseline for the safety rail. */
export type StoredScenario = DemoScenario & {
  baseline?: ScenarioBaseline;
  /** Imported from a share link (doesn't count toward the free demo limit). */
  shared?: boolean;
  /** Where the demo starts (share links). */
  startUrl?: string;
};

/** Free plan limits; Pro removes them. */
export const FREE_LIMITS = { demos: 5, shares: 3, shareWindowMs: 5 * 24 * 60 * 60 * 1000 } as const;
const SHARES_KEY = 'owb.demo.shares';

export type ReplayContext = {
  db?: string;
  company?: string;
  model?: string;
  recordId?: number;
  route?: string;
  /** Team policy: database name patterns demos must never run on (e.g. "*-prod"). */
  protectedDatabases?: string[];
};

export type SafetyWarning = {
  code: 'PROTECTED_DATABASE' | 'WRONG_DATABASE' | 'WRONG_COMPANY' | 'MODEL_MISMATCH' | 'RECORD_NOT_FOUND' | 'ROUTE_MISMATCH';
  message: string;
};

const SCENARIOS_KEY = 'owb.demo.scenarios';
const MAX_SCENARIOS = 50;
const MAX_STEPS = 300;

export type DemoStorage = {
  read: <T>(key: string, fallback: T) => Promise<T>;
  write: <T>(key: string, value: T) => Promise<void>;
};

/**
 * Presenter safety rail: compares the live Odoo context against the scenario
 * baseline. Replay must stop when the database or company changes.
 */
export function evaluateSafetyRail(baseline: ScenarioBaseline | undefined, context: ReplayContext): SafetyWarning[] {
  const warnings: SafetyWarning[] = [];
  const protectedBy = isProtectedDatabase(context.db, context.protectedDatabases ?? []);
  if (protectedBy) {
    warnings.push({ code: 'PROTECTED_DATABASE', message: `'${context.db}' is a protected database (team rule '${protectedBy}'). Open a test or demo database to replay.` });
  }
  if (!baseline) return warnings;

  if (baseline.db && context.db && baseline.db !== context.db) {
    warnings.push({ code: 'WRONG_DATABASE', message: `Wrong database open: scenario was recorded on '${baseline.db}' but this tab is on '${context.db}'.` });
  }
  if (baseline.company && context.company && baseline.company !== context.company) {
    warnings.push({ code: 'WRONG_COMPANY', message: `Wrong company selected: scenario expects '${baseline.company}' but the tab shows '${context.company}'.` });
  }
  if (baseline.model && context.model && baseline.model !== context.model) {
    warnings.push({ code: 'MODEL_MISMATCH', message: `Model mismatch: scenario expects '${baseline.model}' but the tab shows '${context.model}'.` });
  }
  if (baseline.recordId && context.recordId && baseline.recordId !== context.recordId) {
    warnings.push({ code: 'RECORD_NOT_FOUND', message: `Record mismatch: scenario expects record #${baseline.recordId} but the tab shows #${context.recordId}.` });
  }
  if (baseline.route && context.route && !context.route.startsWith(baseline.route.split('#')[0])) {
    warnings.push({ code: 'ROUTE_MISMATCH', message: `Route mismatch: expected '${baseline.route}' but the tab is on '${context.route}'.` });
  }
  return warnings;
}

export class DemoService {
  /** Replay cursors per scenario (service-worker lifetime). */
  private readonly cursors = new Map<string, number>();

  constructor(private readonly storage: DemoStorage) {}

  async startRecording(title: string, context: ReplayContext): Promise<StoredScenario> {
    const scenario: StoredScenario = {
      id: crypto.randomUUID(),
      title: redactSensitiveText(title).slice(0, 120) || 'Untitled scenario',
      version: 1,
      createdAt: Date.now(),
      steps: [],
      baseline: {
        db: context.db,
        company: context.company,
        model: context.model,
        route: context.route,
        recordId: context.recordId
      }
    };
    await this.storage.write(`owb.demo.recording`, scenario);
    return scenario;
  }

  /**
   * Append a step, folding noise into meaningful steps:
   * - repeated edits of the same field keep only the final value,
   * - a navigation right after an action becomes that action's result,
   * - identical consecutive steps are dropped.
   */
  async captureStep(step: Omit<DemoStep, 'id' | 'at'>, now = Date.now()): Promise<StoredScenario | undefined> {
    const recording = await this.storage.read<StoredScenario | undefined>('owb.demo.recording', undefined);
    if (!recording) return undefined;
    if (recording.steps.length >= MAX_STEPS) return recording;

    const clean = <T extends string | undefined>(value: T, max: number) => (value ? redactSensitiveText(value).slice(0, max) : undefined);
    const next: DemoStep = {
      ...step,
      id: crypto.randomUUID(),
      at: now,
      value: clean(step.value, 200),
      label: clean(step.label, 160),
      title: clean(step.title, 160),
      hint: clean(step.hint, 200),
      say: clean(step.say, 240),
      breadcrumb: clean(step.breadcrumb, 160)
    };
    const last = recording.steps[recording.steps.length - 1];

    if (last && next.kind === 'navigate') {
      // A screen change right after an action is that action's result. Slow
      // Odoo instances can take several seconds, so allow up to 8s as long as
      // the action hasn't already claimed a result.
      const mergeWindowMs = last.url ? 2500 : 8000;
      if (now - last.at < mergeWindowMs && last.kind !== 'navigate') {
        last.url = next.url;
        last.breadcrumb = next.breadcrumb ?? last.breadcrumb;
      } else if (last.kind === 'navigate' && now - last.at < 1500) {
        Object.assign(last, { url: next.url, breadcrumb: next.breadcrumb, title: next.title, at: now });
      } else {
        recording.steps.push(next);
      }
    } else if (last && next.kind === 'fill' && last.kind === 'fill' && last.target?.field && last.target.field === next.target?.field) {
      Object.assign(last, { value: next.value, title: next.title, at: now });
    } else if (last && last.title && last.title === next.title && now - last.at < 1000) {
      // double click / duplicate event
    } else {
      recording.steps.push(next);
    }
    await this.storage.write('owb.demo.recording', recording);
    return recording;
  }

  /** Demos the user recorded themselves (imports are free). */
  async ownDemoCount(): Promise<number> {
    return (await this.listScenarios()).filter((scenario) => !scenario.shared).length;
  }

  /** Free-plan share quota: timestamps of shares inside the rolling window. */
  async shareQuota(now = Date.now()): Promise<{ used: number; remaining: number; resetsAt?: number }> {
    const recent = (await this.storage.read<number[]>(SHARES_KEY, [])).filter((at) => now - at < FREE_LIMITS.shareWindowMs);
    return {
      used: recent.length,
      remaining: Math.max(0, FREE_LIMITS.shares - recent.length),
      resetsAt: recent.length ? Math.min(...recent) + FREE_LIMITS.shareWindowMs : undefined
    };
  }

  async recordShare(now = Date.now()): Promise<void> {
    const recent = (await this.storage.read<number[]>(SHARES_KEY, [])).filter((at) => now - at < FREE_LIMITS.shareWindowMs);
    await this.storage.write(SHARES_KEY, [...recent, now]);
  }

  /** Save a demo received through a share link. */
  async importScenario(demo: { title: string; startUrl?: string; createdAt: number; steps: Array<Omit<DemoStep, 'id' | 'at'>> }): Promise<StoredScenario> {
    const now = Date.now();
    const scenario: StoredScenario = {
      id: crypto.randomUUID(),
      title: redactSensitiveText(demo.title).slice(0, 120) || 'Shared demo',
      version: 1,
      createdAt: now,
      shared: true,
      startUrl: demo.startUrl,
      steps: demo.steps.map((step, index) => ({ ...step, id: crypto.randomUUID(), at: now + index })),
      baseline: {}
    };
    const scenarios = await this.listScenarios();
    await this.storage.write(SCENARIOS_KEY, [...scenarios.slice(-(MAX_SCENARIOS - 1)), scenario]);
    return scenario;
  }

  async recordingStepCount(): Promise<number> {
    const recording = await this.storage.read<StoredScenario | undefined>('owb.demo.recording', undefined);
    return recording?.steps.length ?? 0;
  }

  async renameScenario(scenarioId: string, title: string): Promise<void> {
    const scenarios = await this.listScenarios();
    await this.storage.write(
      SCENARIOS_KEY,
      scenarios.map((scenario) => (scenario.id === scenarioId ? { ...scenario, title: redactSensitiveText(title).slice(0, 120) || scenario.title } : scenario))
    );
  }

  /** Update presenter text of one step (title / hint / talk track). */
  async editStep(scenarioId: string, stepId: string, patch: Partial<Pick<DemoStep, 'title' | 'hint' | 'say'>>): Promise<void> {
    const scenarios = await this.listScenarios();
    await this.storage.write(
      SCENARIOS_KEY,
      scenarios.map((scenario) =>
        scenario.id !== scenarioId
          ? scenario
          : {
              ...scenario,
              steps: scenario.steps.map((step) =>
                step.id === stepId
                  ? {
                      ...step,
                      ...Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, value ? redactSensitiveText(value).slice(0, 240) : undefined]))
                    }
                  : step
              )
            }
      )
    );
  }

  async removeStep(scenarioId: string, stepId: string): Promise<void> {
    const scenarios = await this.listScenarios();
    await this.storage.write(
      SCENARIOS_KEY,
      scenarios.map((scenario) => (scenario.id === scenarioId ? { ...scenario, steps: scenario.steps.filter((step) => step.id !== stepId) } : scenario))
    );
  }

  async stopRecording(): Promise<StoredScenario | undefined> {
    const recording = await this.storage.read<StoredScenario | undefined>('owb.demo.recording', undefined);
    await this.storage.write('owb.demo.recording', undefined);
    if (!recording) return undefined;
    if (recording.steps.length === 0) return recording;

    // Replace rather than append if this recording was somehow saved before.
    const scenarios = (await this.listScenarios()).filter((scenario) => scenario.id !== recording.id);
    await this.storage.write(SCENARIOS_KEY, [...scenarios.slice(-(MAX_SCENARIOS - 1)), recording]);
    return recording;
  }

  async isRecording(): Promise<boolean> {
    const recording = await this.storage.read<StoredScenario | undefined>('owb.demo.recording', undefined);
    return Boolean(recording);
  }

  async listScenarios(): Promise<StoredScenario[]> {
    return this.storage.read<StoredScenario[]>(SCENARIOS_KEY, []);
  }

  async getScenario(scenarioId: string): Promise<StoredScenario | undefined> {
    const scenarios = await this.listScenarios();
    return scenarios.find((scenario) => scenario.id === scenarioId);
  }

  async deleteScenario(scenarioId: string): Promise<void> {
    const scenarios = await this.listScenarios();
    await this.storage.write(SCENARIOS_KEY, scenarios.filter((scenario) => scenario.id !== scenarioId));
  }

  /**
   * Guided replay: verify the live context against the baseline, then return
   * the next step to highlight. Stops (ok:false) on safety-rail violations
   * instead of continuing incorrectly.
   */
  async replayNext(scenarioId: string, context: ReplayContext): Promise<{ ok: boolean; step?: DemoStep; index?: number; done?: boolean; warnings?: SafetyWarning[]; reason?: string }> {
    const scenario = await this.getScenario(scenarioId);
    if (!scenario) return { ok: false, reason: 'Scenario not found' };

    const warnings = evaluateSafetyRail(scenario.baseline, context);
    const blocking = warnings.filter((warning) => warning.code === 'PROTECTED_DATABASE' || warning.code === 'WRONG_DATABASE' || warning.code === 'WRONG_COMPANY' || warning.code === 'ROUTE_MISMATCH');
    if (blocking.length > 0) {
      this.cursors.delete(scenarioId);
      return { ok: false, warnings: blocking, reason: blocking[0].message };
    }

    const index = (this.cursors.get(scenarioId) ?? 0);
    if (index >= scenario.steps.length) {
      this.cursors.delete(scenarioId);
      return { ok: true, done: true, warnings };
    }

    const step = scenario.steps[index];
    this.cursors.set(scenarioId, index + 1);
    return { ok: true, step, index, done: index + 1 >= scenario.steps.length, warnings };
  }

  resetReplay(scenarioId: string): void {
    this.cursors.delete(scenarioId);
  }
}
