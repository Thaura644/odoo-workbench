import { describe, expect, it } from 'vitest';
import { PolicyChecks } from '@/modules/policy/policyChecks';

describe('PolicyChecks', () => {
  it('blocks writes without Odoo page context', () => {
    const result = PolicyChecks.validateWrite({ database: 'demo', user: 'admin' });
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/Odoo page/gi);
  });

  it('allows a scenario baseline with route and database', () => {
    const result = PolicyChecks.validateScenario({ database: 'demo', route: '/web#id=42' });
    expect(result.allowed).toBe(true);
  });
});
