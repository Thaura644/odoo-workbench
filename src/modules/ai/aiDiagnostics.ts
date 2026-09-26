import type { AiDiagnosis, DebugSnapshot } from '@/messaging/protocol';

const ISSUE_ADVICE: Record<string, string> = {
  SLOW_RPC: 'Narrow the search domain or field list on the slowest call_kw endpoint.',
  FAILED_REQUEST: 'Re-authenticate the Odoo session and verify the server is reachable.',
  LONG_TASK: 'Break up synchronous renders; paginate large Owl lists.',
  LOW_FPS: 'Reduce simultaneous Owl re-renders and heavy CSS animation on this screen.',
  DOM_BLOAT: 'Limit rows per list view; virtualize very large tables.',
  LARGE_PAYLOAD: 'Fetch fewer fields/records per RPC; enable server-side pagination.',
  CONSOLE_ERROR: 'Open the first console error and fix the failing client action or component.',
  CACHE_HEAVY_RESPONSE: 'Deduplicate repeated identical RPCs behind a short-lived request cache.'
};

/**
 * Deterministic, offline diagnosis built only from snapshot data.
 * Used as the free "smart summary" and as fallback when no AI gateway is configured.
 */
export function localDiagnose(snapshot: DebugSnapshot): AiDiagnosis {
  const hasCritical = snapshot.issues.some((issue) => issue.severity === 'critical');
  const priority: AiDiagnosis['priority'] = hasCritical ? 'high' : snapshot.issues.length > 0 ? 'medium' : 'low';

  const parts: string[] = [];
  if (snapshot.totals.requestCount > 0) {
    parts.push(
      `${snapshot.totals.requestCount} requests captured (avg ${snapshot.totals.avgRequestMs}ms, p95 ${snapshot.totals.p95RequestMs}ms)`
    );
  }
  if (snapshot.totals.slowRequestCount > 0) parts.push(`${snapshot.totals.slowRequestCount} slow request(s)`);
  if (snapshot.totals.failedRequestCount > 0) parts.push(`${snapshot.totals.failedRequestCount} failed request(s)`);
  if (snapshot.totals.errorCount > 0) parts.push(`${snapshot.totals.errorCount} console error(s)`);
  if (snapshot.totals.maxNodes > 0) parts.push(`DOM peaked at ${snapshot.totals.maxNodes.toLocaleString()} nodes`);
  if (snapshot.totals.avgFps > 0) parts.push(`average ${snapshot.totals.avgFps}fps`);

  const summary = parts.length > 0
    ? `Debug review: ${parts.join(', ')}. ${snapshot.issues.length} issue(s) detected, priority ${priority}.`
    : 'Debug review: no activity captured. Start Debug Watch, interact with Odoo, then stop to review.';

  const actions = [...new Set(snapshot.issues.map((issue) => ISSUE_ADVICE[issue.code]).filter(Boolean))].slice(0, 5);
  if (actions.length === 0) {
    actions.push('No fixes required — the capture window looked healthy.');
  }

  return {
    summary,
    priority,
    actions,
    confidence: 0.6,
    source: 'local',
    generatedAt: Date.now()
  };
}
