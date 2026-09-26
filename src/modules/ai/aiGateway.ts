import type { DebugSnapshot } from '@/messaging/protocol';
import { sanitizeForStorage } from '@/security/redaction';

export type AiRequest = {
  prompt: string;
  context: Record<string, unknown>;
};

export type AiResponse = {
  summary: string;
  approved: boolean;
};

const REDACTED_KEYS = new Set(['user', 'email', 'userName', 'user_name', 'password', 'token', 'apiKey', 'api_key', 'session', 'csrf']);

/** Deep sanitize: redact PII by pattern and by key name, then bound the size. */
export function prepareAiContext(context: Record<string, unknown>, maxChars = 8_000): Record<string, unknown> {
  const cleanKeys = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.slice(0, 25).map(cleanKeys);
    if (value && typeof value === 'object') {
      const output: Record<string, unknown> = {};
      for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
        output[key] = REDACTED_KEYS.has(key.toLowerCase()) ? '[redacted]' : cleanKeys(nested);
      }
      return output;
    }
    return value;
  };
  const serialized = JSON.stringify(sanitizeForStorage(cleanKeys(context)));
  if (serialized.length <= maxChars) return JSON.parse(serialized) as Record<string, unknown>;
  // Never slice JSON text (invalid JSON); instead ship the redacted prefix as a
  // string field so the gateway still receives bounded, useful context.
  return { truncated: true, truncatedChars: serialized.length, sample: serialized.slice(0, maxChars) };
}

export function buildDiagnosisRequest(snapshot: DebugSnapshot): AiRequest {
  const context = {
    capturedAt: snapshot.capturedAt,
    odoo: snapshot.odoo ?? {},
    totals: snapshot.totals,
    issues: snapshot.issues.map((issue) => ({ code: issue.code, severity: issue.severity, title: issue.title, detail: issue.detail })),
    slowestRequests: snapshot.network
      .filter((entry) => typeof entry.durationMs === 'number')
      .sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0))
      .slice(0, 5)
      .map((entry) => ({ url: entry.url, method: entry.method, status: entry.status, durationMs: entry.durationMs })),
    consoleErrors: snapshot.console.filter((entry) => entry.level === 'error').slice(0, 5).map((entry) => entry.text),
    perfTrend: snapshot.perf.slice(-10).map((sample) => ({ fps: sample.fps, scriptDurationMs: sample.scriptDurationMs, nodes: sample.nodes }))
  };
  return {
    prompt:
      'You are a senior Odoo performance engineer. A browser debug watch captured this data from an Odoo tab. ' +
      'Diagnose the likely root causes (slow RPC, cache, DOM size, client errors) and give concrete, actionable fixes. ' +
      'Never request credentials and never propose actions that write to Odoo.',
    context: prepareAiContext(context)
  };
}

export class AiGateway {
  constructor(
    private readonly endpoint: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly timeoutMs = 20_000
  ) {}

  async generate(request: AiRequest): Promise<AiResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetcher(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: request.prompt,
          context: prepareAiContext(request.context)
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        throw new Error(`AI gateway request failed: HTTP ${response.status}`);
      }

      const payload = (await response.json()) as { summary?: unknown; error?: unknown };
      if (payload.error) throw new Error(String(payload.error));
      const summary = typeof payload.summary === 'string' && payload.summary.trim().length > 0
        ? payload.summary.trim()
        : 'No summary returned';
      return { summary, approved: summary !== 'No summary returned' };
    } finally {
      clearTimeout(timer);
    }
  }
}
