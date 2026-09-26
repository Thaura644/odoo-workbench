import { describe, expect, it } from 'vitest';
import { DebuggerApi } from '@/debugger/debuggerApi';
import { DebugWatch, DEBUG_LIMITS } from '@/modules/debug/debugWatch';
import { createFakeDebugger, type FakeDebugger } from '../helpers/mocks';

function setup() {
  const fake: FakeDebugger = createFakeDebugger();
  const api = new DebuggerApi(fake.deps);
  const watch = new DebugWatch(api);
  // Feed CDP events through the same path the service worker uses.
  api.onCdpEvent((source, event) => watch.handleEvent(source.tabId, event.method, event.params));
  api.onExternalDetach((source) => watch.handleExternalDetach(source.tabId));
  return { fake, api, watch };
}

const REQUEST_SENT = (requestId: string, url: string, method = 'POST') => ({
  method: 'Network.requestWillBeSent' as const,
  params: { requestId, request: { url, method } }
});

const RESPONSE = (requestId: string, status = 200, encoded = 1200, mime = 'application/json') => ({
  method: 'Network.responseReceived' as const,
  params: { requestId, response: { status, encodedDataLength: encoded, mimeType: mime, url: 'https://x/y' } }
});

const CONSOLE = (type: 'log' | 'warning' | 'error', text: string) => ({
  method: 'Runtime.consoleAPICalled' as const,
  params: { type, args: [{ type: 'string', value: text }] }
});

describe('DebuggerApi', () => {
  it('enables only the CDP domains required by the requested watchers', async () => {
    const { fake, api } = setup();
    await api.attach({ tabId: 1 }, ['network']);
    const methods = fake.deps.sendCommand.mock.calls.map((call) => call[1]);
    expect(methods).toContain('Network.enable');
    expect(methods).not.toContain('Runtime.enable');
    expect(methods).not.toContain('Performance.enable');
  });

  it('detaches when a domain enable fails (no half-attached state)', async () => {
    const { fake, api } = setup();
    fake.deps.sendCommand.mockRejectedValueOnce(new Error('enable failed'));
    await expect(api.attach({ tabId: 7 }, ['network', 'performance'])).rejects.toThrow('enable failed');
    expect(fake.deps.detach).toHaveBeenCalledWith({ tabId: 7 });
  });
});

describe('DebugWatch sessions', () => {
  it('starts and stops a session, enabling all watchers by default', async () => {
    const { fake, watch } = setup();
    await watch.start(42);
    expect(watch.isAttached(42)).toBe(true);
    expect(fake.deps.attach).toHaveBeenCalledWith({ tabId: 42 }, '1.3');
    await watch.stop(42);
    expect(watch.isAttached(42)).toBe(false);
    expect(fake.deps.detach).toHaveBeenCalledWith({ tabId: 42 });
  });

  it('rejects sessions with no valid watchers', async () => {
    const { watch } = setup();
    await expect(watch.start(1, ['bogus'])).rejects.toThrow(/watchers/i);
    expect(watch.isAttached(1)).toBe(false);
  });

  it('restarts cleanly when already attached', async () => {
    const { fake, watch } = setup();
    await watch.start(9, ['network']);
    await watch.start(9, ['console']);
    expect(watch.isAttached(9)).toBe(true);
    expect(fake.deps.detach).toHaveBeenCalledWith({ tabId: 9 });
    expect(watch.watchersFor(9)).toEqual(['console']);
  });

  it('drops all state on external detach (user cancels the banner)', async () => {
    const { fake, watch } = setup();
    await watch.start(5);
    fake.emitDetach(5);
    expect(watch.isAttached(5)).toBe(false);
  });
});

describe('DebugWatch capture', () => {
  it('pairs requests with responses into a redacted timeline', async () => {
    const { fake, watch } = setup();
    await watch.start(3, ['network', 'console']);
    fake.emit(3, REQUEST_SENT('r1', 'https://demo.com/web/dataset/call_kw?token=abc123'));
    fake.emit(3, RESPONSE('r1', 200, 2400));

    const snapshot = watch.buildSnapshot(3);
    expect(snapshot.network).toHaveLength(1);
    expect(snapshot.network[0].url).toContain('[redacted]');
    expect(snapshot.network[0].url).not.toContain('abc123');
    expect(snapshot.totals.requestCount).toBe(1);
    expect(snapshot.network[0].sizeBytes).toBe(2400);
  });

  it('records failed requests', async () => {
    const { fake, watch } = setup();
    await watch.start(3, ['network']);
    fake.emit(3, REQUEST_SENT('r2', 'https://demo.com/x'));
    fake.emit(3, { method: 'Network.loadingFailed', params: { requestId: 'r2', errorText: 'net::ERR_CONNECTION_REFUSED' } });

    const snapshot = watch.buildSnapshot(3);
    expect(snapshot.totals.failedRequestCount).toBe(1);
    expect(snapshot.network[0].failed).toBe(true);
  });

  it('captures console errors and exceptions', async () => {
    const { fake, watch } = setup();
    await watch.start(3, ['console']);
    fake.emit(3, CONSOLE('error', 'Owl error: cannot read id'));
    fake.emit(3, {
      method: 'Runtime.exceptionThrown',
      params: { exceptionDetails: { text: 'Uncaught', exception: { description: 'TypeError: x is not a function' } } }
    });

    const snapshot = watch.buildSnapshot(3);
    expect(snapshot.totals.errorCount).toBe(2);
    expect(snapshot.console.some((entry) => entry.text.includes('Owl error'))).toBe(true);
    expect(snapshot.console.some((entry) => entry.text.includes('TypeError'))).toBe(true);
  });

  it('redacts emails and tokens inside console text', async () => {
    const { fake, watch } = setup();
    await watch.start(3, ['console']);
    fake.emit(3, CONSOLE('warning', 'failed for user@example.com token=supersecret9'));
    const snapshot = watch.buildSnapshot(3);
    const text = snapshot.console.map((entry) => entry.text).join(' ');
    expect(text).not.toContain('user@example.com');
    expect(text).toContain('[redacted]');
  });

  it('computes performance samples from CDP metrics', async () => {
    const { fake, watch } = setup();
    fake.setMetrics([
      { name: 'Nodes', value: 500 },
      { name: 'ScriptDuration', value: 0.25 },
      { name: 'LayoutCount', value: 4 },
      { name: 'Frames', value: 60 }
    ]);
    await watch.start(3, ['performance']);
    await watch.samplePerformance(3);

    const snapshot = watch.buildSnapshot(3);
    expect(snapshot.perf).toHaveLength(1);
    expect(snapshot.perf[0].nodes).toBe(500);
    expect(snapshot.perf[0].scriptDurationMs).toBe(250);
    expect(snapshot.totals.maxNodes).toBe(500);
  });

  it('keeps buffers bounded', async () => {
    const { fake, watch } = setup();
    await watch.start(3, ['network']);
    for (let i = 0; i < DEBUG_LIMITS.networkEntries + 30; i++) {
      fake.emit(3, REQUEST_SENT(`k${i}`, `https://demo.com/${i}`));
      fake.emit(3, RESPONSE(`k${i}`));
    }
    const snapshot = watch.buildSnapshot(3);
    expect(snapshot.network.length).toBeLessThanOrEqual(DEBUG_LIMITS.networkEntries);
  });
});

describe('DebugWatch issue detection', () => {
  it('flags large payloads, console errors, and repeated endpoints', async () => {
    const { fake, watch } = setup();
    await watch.start(3, ['network', 'console']);
    const sameUrl = 'https://demo.com/web/dataset/call_kw/res.partner/search_read';
    for (let i = 0; i < 4; i++) {
      fake.emit(3, REQUEST_SENT(`s${i}`, sameUrl));
      fake.emit(3, RESPONSE(`s${i}`, 200, 1_500_000));
    }
    fake.emit(3, CONSOLE('error', 'boom'));

    const snapshot = watch.buildSnapshot(3);
    const codes = snapshot.issues.map((issue) => issue.code);
    expect(codes).toContain('LARGE_PAYLOAD');
    expect(codes).toContain('CONSOLE_ERROR');
    expect(codes).toContain('CACHE_HEAVY_RESPONSE');
    const critical = snapshot.issues.filter((issue) => issue.severity === 'critical');
    expect(critical.length).toBeGreaterThan(0);
  });

  it('reports a healthy page with no issues when nothing went wrong', async () => {
    const { fake, watch } = setup();
    await watch.start(3, ['network']);
    fake.emit(3, REQUEST_SENT('ok1', 'https://demo.com/menu'));
    fake.emit(3, RESPONSE('ok1', 200, 900));
    const snapshot = watch.buildSnapshot(3);
    expect(snapshot.issues).toHaveLength(0);
    expect(snapshot.totals.avgRequestMs).toBeGreaterThanOrEqual(0);
  });

  it('caps issues at the configured maximum', async () => {
    const { fake, watch } = setup();
    await watch.start(3, ['network']);
    for (let i = 0; i < 30; i++) {
      fake.emit(3, REQUEST_SENT(`big${i}`, `https://demo.com/blob/${i}`));
      fake.emit(3, RESPONSE(`big${i}`, 200, 2_000_000));
    }
    const snapshot = watch.buildSnapshot(3);
    expect(snapshot.issues.length).toBeLessThanOrEqual(DEBUG_LIMITS.maxIssues);
  });
});
