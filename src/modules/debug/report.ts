/**
 * Shareable Debug Watch reports. Snapshots are already redacted when they are
 * built, so a report only reshapes what is stored locally: nothing new leaves
 * the browser unless the user copies or downloads it.
 */
import type { AiDiagnosis, DebugSnapshot } from '@/messaging/protocol';

const SEVERITY_ORDER = { critical: 0, warning: 1, info: 2 } as const;
const SEVERITY_LABEL = { critical: '🔴 Critical', warning: '🟠 Warning', info: '🔵 Info' } as const;
const MAX_REQUESTS = 15;
const MAX_CONSOLE = 10;

/** Pipes and newlines would break a Markdown table cell. */
const cell = (value: unknown): string => String(value ?? '—').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim() || '—';

function formatBytes(value: number | undefined): string {
  if (typeof value !== 'number' || value <= 0) return '0 KB';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(value / 1000))} KB`;
}

/** File name for a downloaded report, e.g. `workbench-report-mydb-2026-10-07-1430`. */
export function reportFileName(snapshot: DebugSnapshot): string {
  const at = new Date(snapshot.capturedAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}`;
  const db = (snapshot.odoo?.db ?? '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `workbench-report-${db ? `${db}-` : ''}${stamp}`;
}

export function buildMarkdownReport(snapshot: DebugSnapshot, diagnosis?: AiDiagnosis): string {
  const { totals, odoo } = snapshot;
  const lines: string[] = [];
  lines.push('# Odoo performance report');
  lines.push('');
  lines.push(`Captured ${new Date(snapshot.capturedAt).toLocaleString()} with Workbench for Odoo.`);
  const where = [odoo?.db && `database **${odoo.db}**`, odoo?.version && `Odoo ${odoo.version}`, odoo?.model && `model \`${odoo.model}\``]
    .filter(Boolean)
    .join(' · ');
  if (where) lines.push(`${where}`);
  if (odoo?.route) lines.push(`Page: \`${odoo.route}\``);
  lines.push('');

  lines.push('## Summary');
  lines.push('');
  lines.push('| Measure | Value |');
  lines.push('|---|---|');
  lines.push(`| Requests | ${totals.requestCount} |`);
  lines.push(`| Average server call | ${Math.round(totals.avgRequestMs)} ms (p95 ${Math.round(totals.p95RequestMs)} ms) |`);
  lines.push(`| Slow calls (>1.5 s) | ${totals.slowRequestCount} |`);
  lines.push(`| Failed requests | ${totals.failedRequestCount} |`);
  lines.push(`| Console errors | ${totals.errorCount} |`);
  lines.push(`| Average FPS | ${Math.round(totals.avgFps)} |`);
  lines.push(`| Most page elements | ${totals.maxNodes.toLocaleString()} |`);
  lines.push(`| Cached data | ${formatBytes(totals.cacheBytes)} |`);
  lines.push('');

  const issues = [...snapshot.issues].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  lines.push(`## Issues (${issues.length})`);
  lines.push('');
  if (issues.length === 0) lines.push('No issues found in this capture.');
  for (const issue of issues) {
    lines.push(`### ${SEVERITY_LABEL[issue.severity]}: ${issue.title}`);
    lines.push('');
    lines.push(issue.detail);
    if (issue.evidence) {
      lines.push('');
      lines.push(`Evidence: \`${issue.evidence.replace(/`/g, "'")}\``);
    }
    lines.push('');
  }

  if (diagnosis) {
    lines.push(`## Diagnosis (${diagnosis.source === 'gateway' ? 'AI' : 'offline'}, ${diagnosis.priority} priority)`);
    lines.push('');
    lines.push(diagnosis.summary);
    if (diagnosis.actions.length) {
      lines.push('');
      for (const action of diagnosis.actions) lines.push(`- ${action}`);
    }
    lines.push('');
  }

  const slowest = [...snapshot.network]
    .filter((entry) => typeof entry.durationMs === 'number' || entry.failed)
    .sort((a, b) => Number(Boolean(b.failed)) - Number(Boolean(a.failed)) || (b.durationMs ?? 0) - (a.durationMs ?? 0))
    .slice(0, MAX_REQUESTS);
  if (slowest.length) {
    lines.push('## Slowest and failed requests');
    lines.push('');
    lines.push('| Method | URL | Status | Time | Size |');
    lines.push('|---|---|---|---|---|');
    for (const entry of slowest) {
      const status = entry.failed ? `failed${entry.errorText ? ` (${entry.errorText})` : ''}` : entry.status;
      const time = typeof entry.durationMs === 'number' ? `${Math.round(entry.durationMs)} ms` : '—';
      lines.push(`| ${cell(entry.method)} | ${cell(entry.url)} | ${cell(status)} | ${time} | ${formatBytes(entry.sizeBytes)} |`);
    }
    lines.push('');
  }

  const errors = snapshot.console.filter((entry) => entry.level === 'error').slice(-MAX_CONSOLE);
  if (errors.length) {
    lines.push('## Console errors');
    lines.push('');
    for (const entry of errors) lines.push(`- ${cell(entry.text).slice(0, 300)}`);
    lines.push('');
  }

  if (snapshot.truncated) lines.push('_Some entries were dropped to keep the capture small._\n');
  lines.push('---');
  lines.push('URLs and text are redacted before they are stored. Not affiliated with Odoo S.A.');
  return lines.join('\n');
}

/** Machine-readable export: the redacted snapshot plus an optional diagnosis. */
export function buildJsonReport(snapshot: DebugSnapshot, diagnosis?: AiDiagnosis): string {
  return JSON.stringify({ format: 'workbench-debug-report', version: 1, snapshot, diagnosis }, null, 2);
}
