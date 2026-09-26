import type { DemoScenario, DemoStep } from '@/modules/demo/demoEngine';

export type ReplayContext = {
  route: string;
  model?: string;
  recordId?: number;
  user?: string;
};

export type ReplayPlanStep = DemoStep & {
  idempotencyKey: string;
};

export type ReplayResult = {
  ok: boolean;
  reason?: string;
  plan: ReplayPlanStep[];
};

export class ReplayEngine {
  private static sortSteps(steps: DemoStep[]): DemoStep[] {
    return [...steps].sort((a, b) => a.at - b.at);
  }

  private static ensureIdempotencyKey(step: DemoStep): string {
    return `${step.kind}:${step.selector ?? step.route ?? step.label ?? 'unknown'}:${step.at}`;
  }

  async execute(scenario: DemoScenario, context: ReplayContext): Promise<ReplayResult> {
    const ordered = ReplayEngine.sortSteps(scenario.steps);
    const plan = ordered.map((step) => ({
      ...step,
      idempotencyKey: ReplayEngine.ensureIdempotencyKey(step)
    }));

    const firstRoute = plan.find((step) => step.kind === 'route')?.route;

    if (firstRoute && context.route !== firstRoute) {
      return {
        ok: false,
        reason: `Route mismatch: expected ${firstRoute} but saw ${context.route}`,
        plan
      };
    }

    if (context.model && scenario.title.toLowerCase().includes('partner') && context.model !== 'res.partner') {
      return { ok: false, reason: `Model mismatch: expected res.partner but saw ${context.model}`, plan };
    }

    return { ok: true, plan };
  }
}
