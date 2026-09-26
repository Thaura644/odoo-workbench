import { describe, expect, it } from 'vitest';
import { WriteGuard } from '@/modules/approval/writeGuard';

describe('WriteGuard', () => {
  it('requires a confirmation for writes in Odoo context', () => {
    const decision = WriteGuard.evaluate({ database: 'demo', user: 'admin', model: 'res.partner', route: '/web#id=1', recordId: 42 });
    expect(decision.allowed).toBe(true);
    expect(decision.requiresConfirmation).toBe(true);
  });

  it('blocks writes without a valid Odoo model context', () => {
    const decision = WriteGuard.evaluate({ database: 'demo', user: 'admin', route: '/web#id=1' });
    expect(decision.allowed).toBe(false);
  });
});
