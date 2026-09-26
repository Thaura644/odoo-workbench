import { describe, expect, it } from 'vitest';
import { ScenarioEditor } from '@/modules/scenario/scenarioEditor';

describe('ScenarioEditor', () => {
  it('validates a minimal scenario', () => {
    const result = ScenarioEditor.validate({
      id: 'demo',
      title: 'Customer demo',
      version: 1,
      createdAt: Date.now(),
      steps: [{ id: '1', kind: 'route', route: '/web#id=1', at: 1 }]
    });

    expect(result.valid).toBe(true);
  });

  it('rejects empty titles and empty steps', () => {
    const result = ScenarioEditor.validate({
      id: 'demo',
      title: '',
      version: 1,
      createdAt: Date.now(),
      steps: []
    });

    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });
});
