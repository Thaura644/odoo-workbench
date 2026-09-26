import { describe, expect, it } from 'vitest';
import { PeakPerformanceService, PEAK_LIMITS } from '@/modules/performance/peakPerformance';
import type { DebugSnapshot, PerfSample } from '@/messaging/protocol';

function snapshot(overrides: Partial<DebugSnapshot['totals']> = {}): DebugSnapshot {
  return {
    tabId: 1,
    capturedAt: Date.now(),
    network: [],
    console: [],
    perf: [],
    dom: { nodes: 0, listeners: 0 },
    totals: {
      requestCount: 10,
      slowRequestCount: 0,
      failedRequestCount: 0,
      errorCount: 0,
      avgRequestMs: 120,
      p95RequestMs: 400,
      cacheBytes: 0,
      avgFps: 55,
      maxNodes: 3000,
      ...overrides
    },
    issues: [],
    truncated: false
  };
}

function samples(heaps: number[], stepMs = 60_000): PerfSample[] {
  return heaps.map((heapUsedMb, index) => ({
    timestamp: Date.now() + index * stepMs,
    fps: 55,
    scriptDurationMs: 20,
    layoutCount: 2,
    nodes: 3000,
    heapUsedMb
  }));
}

describe('PeakPerformanceService', () => {
  const service = new PeakPerformanceService();

  it('scores a healthy page as excellent with no recommendations', () => {
    const report = service.buildReport(1, snapshot(), samples([50, 50.5, 51]));
    expect(report.score).toBe(100);
    expect(report.grade).toBe('excellent');
    expect(report.recommendations).toHaveLength(0);
    expect(report.leakSuspected).toBe(false);
  });

  it('penalizes low FPS and slow RPCs', () => {
    const report = service.buildReport(1, snapshot({ avgFps: 20, p95RequestMs: 3000 }), samples([50, 50, 50]));
    expect(report.score).toBeLessThan(70);
    expect(report.grade).toBe('fair');
    expect(report.recommendations.length).toBeGreaterThanOrEqual(2);
  });

  it('detects a memory leak from sustained heap growth', () => {
    const report = service.buildReport(1, snapshot(), samples([50, 60, 70, 80]));
    expect(report.leakSuspected).toBe(true);
    expect(report.metrics.heapGrowthMbPerMin).toBeGreaterThanOrEqual(PEAK_LIMITS.heapLeakMbPerMin);
    expect(report.recommendations.join(' ')).toMatch(/leak|reload/i);
  });

  it('does not flag shrinking or flat heaps', () => {
    expect(service.buildReport(1, snapshot(), samples([80, 70, 60])).leakSuspected).toBe(false);
    expect(service.buildReport(1, snapshot(), samples([50, 50, 50])).leakSuspected).toBe(false);
  });

  it('caps the console-error penalty', () => {
    const report = service.buildReport(1, snapshot({ errorCount: 50 }), samples([50, 50, 50]));
    expect(report.score).toBe(100 - PEAK_LIMITS.maxErrorPenalty);
  });

  it('offers reload when unhealthy and always exposes reduceWatch', () => {
    const bad = service.buildReport(1, snapshot({ avgFps: 10 }), samples([50, 50, 50]));
    expect(bad.actions.some((action) => action.id === 'reloadTab')).toBe(true);
    expect(bad.actions.some((action) => action.id === 'reduceWatch')).toBe(true);

    const good = service.buildReport(1, snapshot(), samples([50, 50, 50]));
    expect(good.actions.some((action) => action.id === 'reloadTab')).toBe(false);
    expect(good.actions.some((action) => action.id === 'reduceWatch')).toBe(true);
  });

  it('guards against a divide-by-tiny-window growth spike', () => {
    // Two samples 100ms apart with a big jump must not report a huge rate.
    const report = service.buildReport(1, snapshot(), samples([50, 90], 100));
    expect(report.metrics.heapGrowthMbPerMin).toBeLessThan(PEAK_LIMITS.heapLeakMbPerMin * 3);
  });
});
