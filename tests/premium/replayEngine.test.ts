import { describe, expect, it } from 'vitest';
import { ReplayEngine } from '@/modules/replay/replayEngine';

describe('ReplayEngine', () => {
  it('stops on route mismatch and returns a clear failure reason', async () => {
    const engine = new ReplayEngine();
    const result = await engine.execute(
      {
        id: 'scenario-1',
        title: 'Demo',
        version: 1,
        createdAt: Date.now(),
        steps: [
          { id: 's1', kind: 'route', route: '/web#id=1', at: 1 },
          { id: 's2', kind: 'click', selector: 'button.save', label: 'Save', at: 2 }
        ]
      },
      { route: '/web#id=2', model: 'res.partner', recordId: 1 }
    );

    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/route/i);
  });

  it('keeps a deterministic step order and idempotency keys', async () => {
    const engine = new ReplayEngine();
    const result = await engine.execute(
      {
        id: 'scenario-2',
        title: 'Order',
        version: 1,
        createdAt: Date.now(),
        steps: [
          { id: 'b', kind: 'click', selector: 'button.b', label: 'B', at: 2 },
          { id: 'a', kind: 'click', selector: 'button.a', label: 'A', at: 1 }
        ]
      },
      { route: '/web', model: 'res.partner', recordId: 1 }
    );

    expect(result.ok).toBe(true);
    expect(result.plan.map((step) => step.id)).toEqual(['a', 'b']);
    expect(result.plan.every((step) => Boolean(step.idempotencyKey))).toBe(true);
  });
});
