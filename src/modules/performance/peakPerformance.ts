import type { DebugSnapshot, PeakPerfReport, PerfSample } from '@/messaging/protocol';

export const PEAK_LIMITS = {
  /** Frame rate considered smooth for an Odoo web client. */
  targetFps: 50,
  /** p95 RPC latency considered acceptable, ms. */
  maxP95Ms: 1000,
  /** DOM size before layout cost dominates, nodes. */
  maxDomNodes: 12_000,
  /** Sustained JS-heap growth that indicates a leak, MB/min. */
  heapLeakMbPerMin: 4,
  minSamplesForGrowth: 3,
  /** Floor for the growth window to avoid divide-by-tiny-window spikes. */
  minGrowthWindowMin: 0.5,
  errorPenalty: 5,
  maxErrorPenalty: 15,
  maxRecommendations: 4
} as const;

/**
 * Peak Performance (Pro): turns a live Debug Watch session into a single
 * 0-100 score, flags memory leaks from sustained heap growth, and proposes
 * concrete reclaim actions (reload tab, reduce watcher overhead).
 */
export class PeakPerformanceService {
  buildReport(tabId: number, snapshot: DebugSnapshot, samples: PerfSample[]): PeakPerfReport {
    const heapSamples = samples.filter((sample) => sample.heapUsedMb > 0);
    const avgFps = snapshot.totals.avgFps;
    const p95 = snapshot.totals.p95RequestMs;
    const nodes = snapshot.totals.maxNodes;
    const errors = snapshot.totals.errorCount;
    const growth = this.heapGrowthMbPerMin(heapSamples);

    let penalty = 0;
    const recommendations: string[] = [];

    const fpsDeficit = PEAK_LIMITS.targetFps - avgFps;
    if (avgFps > 0 && fpsDeficit > 0) {
      penalty += Math.min(25, Math.round((fpsDeficit / PEAK_LIMITS.targetFps) * 50));
      recommendations.push('Frame rate is low: pause animations or shrink visible list rows to reduce Owl re-renders.');
    }
    if (p95 > PEAK_LIMITS.maxP95Ms) {
      penalty += Math.min(25, 5 + Math.round(((p95 - PEAK_LIMITS.maxP95Ms) / PEAK_LIMITS.maxP95Ms) * 20));
      recommendations.push('Slow RPCs dominate page feel: narrow the search domain or field list on the slowest call_kw endpoints.');
    }
    if (growth > PEAK_LIMITS.heapLeakMbPerMin) {
      penalty += 20;
      recommendations.push(
        `JS heap is growing ~${growth}MB/min — a leak pattern. Reload to reclaim now, then look for listeners/timers holding references.`
      );
    }
    if (nodes > PEAK_LIMITS.maxDomNodes) {
      penalty += 10;
      recommendations.push(`DOM peaked at ${nodes.toLocaleString()} nodes: paginate large list views to cut layout cost.`);
    }
    if (errors > 0) {
      penalty += Math.min(PEAK_LIMITS.maxErrorPenalty, errors * PEAK_LIMITS.errorPenalty);
      recommendations.push('Fix the first console error — client exceptions often stall Owl rendering loops.');
    }

    const score = Math.max(0, Math.min(100, 100 - penalty));
    const grade: PeakPerfReport['grade'] = score >= 85 ? 'excellent' : score >= 70 ? 'good' : score >= 50 ? 'fair' : 'poor';

    const actions: PeakPerfReport['actions'] = [];
    if (score < 85 || growth > PEAK_LIMITS.heapLeakMbPerMin) {
      actions.push({
        id: 'reloadTab',
        label: 'Reload tab',
        description: 'Reloads the Odoo tab to reclaim JS heap and drop leaked listeners. Restart monitoring afterwards.'
      });
    }
    actions.push({
      id: 'reduceWatch',
      label: 'Reduce watch overhead',
      description: 'Keeps only the performance watcher active, minimizing DevTools-protocol overhead on slower machines.'
    });

    return {
      tabId,
      generatedAt: Date.now(),
      score,
      grade,
      metrics: {
        avgFps,
        p95RequestMs: p95,
        heapUsedMb: heapSamples.at(-1)?.heapUsedMb ?? 0,
        heapGrowthMbPerMin: growth,
        domNodes: nodes,
        errorCount: errors
      },
      leakSuspected: growth > PEAK_LIMITS.heapLeakMbPerMin,
      recommendations: recommendations.slice(0, PEAK_LIMITS.maxRecommendations),
      actions
    };
  }

  private heapGrowthMbPerMin(samples: PerfSample[]): number {
    if (samples.length < PEAK_LIMITS.minSamplesForGrowth) return 0;
    const first = samples[0];
    const last = samples[samples.length - 1];
    const growth = last.heapUsedMb - first.heapUsedMb;
    if (growth <= 0) return 0;
    const minutes = Math.max((last.timestamp - first.timestamp) / 60_000, PEAK_LIMITS.minGrowthWindowMin);
    return Math.round((growth / minutes) * 10) / 10;
  }
}
