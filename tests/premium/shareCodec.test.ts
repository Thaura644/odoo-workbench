// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SHARE_BASE, decodeShare, encodeShare, rebaseDemo, safeUrl } from '@/modules/demo/shareCodec';
import { DemoService, FREE_LIMITS } from '@/modules/demo/demoService';

const demo = {
  title: 'Quote to invoice',
  startUrl: 'https://erp.example.com/odoo/sales',
  createdAt: 1_790_000_000_000,
  steps: [
    { kind: 'navigate' as const, title: 'Start on Quotations', url: 'https://erp.example.com/odoo/sales' },
    { kind: 'fill' as const, title: 'Set Customer to “Azure”', value: 'Azure', say: 'Pick the customer.', target: { field: 'partner_id', area: 'form' as const } },
    { kind: 'button' as const, title: 'Click “Confirm”', target: { button: 'action_confirm', buttonType: 'object', area: 'statusbar' as const } }
  ]
};

describe('share links', () => {
  it('round-trips a demo through a compact URL fragment', async () => {
    const link = await encodeShare(demo);
    expect(link.startsWith(`${SHARE_BASE}#d=`)).toBe(true);
    expect(link.length).toBeLessThan(1200);
    const decoded = await decodeShare(link);
    expect(decoded.title).toBe('Quote to invoice');
    expect(decoded.steps.map((step) => step.title)).toEqual(demo.steps.map((step) => step.title));
    expect(decoded.steps[1]).toMatchObject({ value: 'Azure', say: 'Pick the customer.', target: { field: 'partner_id', area: 'form' } });
  });

  it('treats imports as untrusted: drops unsafe or cross-site URLs and unknown kinds', async () => {
    const hostile = await encodeShare({
      ...demo,
      steps: [
        { kind: 'navigate', title: 'x', url: 'javascript:alert(1)' },
        { kind: 'navigate', title: 'y', url: 'https://evil.example.net/login' },
        { kind: 'nope' as never, title: 'z' },
        { kind: 'click', title: 'ok', target: { text: 'New', area: 'bogus' as never } }
      ]
    });
    const decoded = await decodeShare(hostile);
    expect(decoded.steps).toHaveLength(3);
    expect(decoded.steps[0].url).toBeUndefined();
    expect(decoded.steps[1].url).toBeUndefined();
    expect(decoded.steps[2].target).toEqual({ text: 'New' });
    await expect(decodeShare('https://odoo-workbench.vercel.app/s#d=garbage!!')).rejects.toThrow();
    expect(safeUrl('data:text/html,hi')).toBeUndefined();
  });

  it('can re-point a demo at another Odoo site', () => {
    const moved = rebaseDemo(demo, 'https://client.odoo.com');
    expect(moved.startUrl).toBe('https://client.odoo.com/odoo/sales');
    expect(moved.steps[0].url).toBe('https://client.odoo.com/odoo/sales');
  });
});

describe('free plan quotas', () => {
  it('allows 3 shares per rolling 5 days and counts only own demos', async () => {
    const store = new Map<string, unknown>();
    const service = new DemoService({ read: async (key, fallback) => (store.get(key) as never) ?? fallback, write: async (key, value) => void store.set(key, value) });
    const t0 = 1_000_000_000;
    for (let i = 0; i < FREE_LIMITS.shares; i++) await service.recordShare(t0 + i);
    expect((await service.shareQuota(t0 + 10)).remaining).toBe(0);
    expect((await service.shareQuota(t0 + FREE_LIMITS.shareWindowMs + 5)).remaining).toBe(FREE_LIMITS.shares);

    await service.importScenario({ ...demo, steps: demo.steps });
    expect(await service.ownDemoCount()).toBe(0);
    expect((await service.listScenarios())[0].shared).toBe(true);
  });
});
