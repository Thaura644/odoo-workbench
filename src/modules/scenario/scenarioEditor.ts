import type { DemoScenario } from '@/modules/demo/demoEngine';

export class ScenarioEditor {
  static validate(scenario: Partial<DemoScenario>): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (!scenario.title || scenario.title.trim().length < 3) {
      errors.push('Title is required');
    }

    if (!Array.isArray(scenario.steps)) {
      errors.push('Steps must be an array');
    } else if (scenario.steps.length === 0) {
      errors.push('At least one step is required');
    }

    return { valid: errors.length === 0, errors };
  }

  static exportJson(scenario: DemoScenario): string {
    return JSON.stringify(scenario, null, 2);
  }

  static importJson(raw: string): DemoScenario {
    const parsed = JSON.parse(raw) as DemoScenario;
    const validation = this.validate(parsed);
    if (!validation.valid) {
      throw new Error(validation.errors.join(', '));
    }

    return {
      ...parsed,
      version: parsed.version ?? 1,
      createdAt: parsed.createdAt ?? Date.now()
    };
  }
}
