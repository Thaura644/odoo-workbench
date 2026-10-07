import { describe, expect, it } from 'vitest';
import { buildJsonReport, buildMarkdownReport, reportFileName } from '@/modules/debug/report';
import type { DebugSnapshot } from '@/messaging/protocol';

const snapshot: DebugSnapshot = {
  tabId: 1,
  capturedAt: new Date(2026, 9, 7, 14, 30).getTime(),
  odoo: { db: 'acme prod', model: 'sale.order', version: '18.0' },
  network: [
    { url: '/web/dataset/call_kw/sale.order/web_search_read', method: 'POST', status: 200, durationMs: 2400, sizeBytes: 50_000 },
    { url: '/web/action/load', method: 'POST', failed: true, errorText: 'net::ERR_FAILED' },
    { url: '/web/a|b', method: 'GET', status: 200, durationMs: 40 }
  ],
  console: [{ level: 'error', text: 'TypeError: x is undefined', timestamp: 1 }],
  perf: [],
  dom: {} as DebugSnapshot['dom'],
  totals: { requestCount: 3, slowRequestCount: 1, failedRequestCount: 1, errorCount: 1, avgRequestMs: 1220, p95RequestMs: 2400, cacheBytes: 0, avgFps: 58, maxNodes: 4200 },
  issues: [
    { id: 'a', severity: 'info', code: 'DOM_BLOAT', title: 'Many elements', detail: 'd1' },
    { id: 'b', severity: 'critical', code: 'SLOW_RPC', title: 'Slow search', detail: 'd2', evidence: 'web_search_read 2400ms' }
  ],
  truncated: false
};

describe('debug report', () => {
  it('ranks issues by severity and lists failed requests first', () => {
    const md = buildMarkdownReport(snapshot);
    expect(md.indexOf('Slow search')).toBeLessThan(md.indexOf('Many elements'));
    expect(md).toContain('database **acme prod**');
    const table = md.slice(md.indexOf('## Slowest'));
    expect(table.indexOf('/web/action/load')).toBeLessThan(table.indexOf('web_search_read'));
    expect(md).toContain('/web/a\\|b');
    expect(md).toContain('TypeError: x is undefined');
  });

  it('includes a diagnosis when given', () => {
    const md = buildMarkdownReport(snapshot, { summary: 'Index the field', actions: ['Add index'], priority: 'high', source: 'local' } as never);
    expect(md).toContain('## Diagnosis (offline, high priority)');
    expect(md).toContain('- Add index');
  });

  it('names files safely and exports JSON', () => {
    expect(reportFileName(snapshot)).toBe('workbench-report-acme-prod-2026-10-07-1430');
    expect(JSON.parse(buildJsonReport(snapshot)).snapshot.tabId).toBe(1);
  });
});
