import { describe, expect, it, vi } from 'vitest';
import { DebuggerApi } from '@/debugger/debuggerApi';
import { DebugWatch } from '@/modules/debug/debugWatch';
import { EntitlementService } from '@/entitlements/entitlements';
import { MessageRouter, ROUTER_KEYS } from '@/background/router';
import { localDiagnose } from '@/modules/ai/aiDiagnostics';
import { DemoService } from '@/modules/demo/demoService';
import { MicroLogService } from '@/modules/microlog/microLogService';
import type { AiGateway } from '@/modules/ai/aiGateway';
import type { WorkbenchMessage } from '@/messaging/protocol';
import { createChromeMock, createFakeDebugger, type ChromeMock } from '../helpers/mocks';

function msg(type: WorkbenchMessage['type'], extra: Record<string, unknown> = {}): WorkbenchMessage {
  return { type, timestamp: Date.now(), ...extra } as WorkbenchMessage;
}

function buildWorld(opts?: { pro?: boolean; gatewayEndpoint?: string; activeTabId?: number }) {
  const activeTabId = opts?.activeTabId ?? 42;
  const fake = createFakeDebugger();
  const api = new DebuggerApi(fake.deps);
  const watch = new DebugWatch(api);
  api.onCdpEvent((source, event) => watch.handleEvent(source.tabId, event.method, event.params));
  api.onExternalDetach((source) => watch.handleExternalDetach(source.tabId));

  const mock: ChromeMock = createChromeMock(activeTabId);
  const entitlements = new EntitlementService(
    opts?.pro ? async () => true : undefined,
    opts?.pro ? async () => 'test-license-key' : async () => undefined
  );
  const gateway: AiGateway | undefined = opts?.gatewayEndpoint
    ? ({ generate: vi.fn(async () => ({ summary: 'AI says: shrink your search_read domain', approved: true })) } as unknown as AiGateway)
    : undefined;

  const demoService = new DemoService({
    read: async (key, fallback) => (mock.localStore.get(key) as never) ?? fallback,
    write: async (key, value) => {
      mock.localStore.set(key, value);
    }
  });

  const deps = {
    debugWatch: watch,
    entitlements,
    demoService,
    repository: {
      read: async (bucket: 'local' | 'session', key: string, fallback: unknown) => {
        const store = bucket === 'local' ? mock.localStore : mock.sessionStore;
        return (store.get(key) as never) ?? fallback;
      },
      write: async (bucket: 'local' | 'session', key: string, value: unknown) => {
        (bucket === 'local' ? mock.localStore : mock.sessionStore).set(key, value);
      },
      remove: async (bucket: 'local' | 'session', key: string) => {
        (bucket === 'local' ? mock.localStore : mock.sessionStore).delete(key);
      }
    },
    loadAiGateway: async () => gateway,
    getActiveTabId: async () => activeTabId,
    sendMessageToTab: async (tabId: number, message: unknown) => {
      mock.sentMessages.push({ tabId, message });
    },
    duplicateActiveTab: async () => 43,
    reloadTab: async () => undefined,
    broadcast: async () => undefined
  };

  const router = new MessageRouter(deps as never);

  return { fake, watch, router, mock, gateway, entitlements, demoService, deps };
}

const REQUEST_SENT = (requestId: string, url: string, method = 'POST') => ({
  method: 'Network.requestWillBeSent' as const,
  params: { requestId, request: { url, method } }
});

const RESPONSE = (requestId: string, status = 200, encoded = 1200) => ({
  method: 'Network.responseReceived' as const,
  params: { requestId, response: { status, encodedDataLength: encoded, mimeType: 'application/json', url: 'https://demo/x' } }
});

describe('Debug pipeline (end to end)', () => {
  it('attach → capture → snapshot → detach persists a reviewable snapshot', async () => {
    const { fake, router, mock } = buildWorld();

    const attach = (await router.route(msg('DEBUG_ATTACH'))) as { ok: boolean; tabId: number; watchers: string[] };
    expect(attach.ok).toBe(true);
    expect(attach.tabId).toBe(42);
    expect(attach.watchers).toEqual(['network', 'console', 'dom', 'performance']);

    // Simulated Odoo activity on the watched tab.
    fake.emit(42, REQUEST_SENT('e1', 'https://demo.odoo.com/web/dataset/call_kw/res.partner/search_read?token=abc'));
    fake.emit(42, RESPONSE('e1', 200, 1_600_000));
    fake.emit(42, { method: 'Runtime.consoleAPICalled', params: { type: 'error', args: [{ type: 'string', value: 'Owl crash' }] } });

    const snap = (await router.route(msg('DEBUG_SNAPSHOT_REQUEST'))) as {
      ok: boolean;
      snapshot: { totals: Record<string, number>; issues: Array<{ code: string }>; network: Array<{ url: string }> };
    };
    expect(snap.ok).toBe(true);
    expect(snap.snapshot.totals.requestCount).toBe(1);
    expect(snap.snapshot.network[0].url).toContain('[redacted]');
    expect(snap.snapshot.issues.length).toBeGreaterThan(0);
    expect(snap.snapshot.issues.map((issue) => issue.code)).toContain('LARGE_PAYLOAD');

    const detach = (await router.route(msg('DEBUG_DETACH'))) as { ok: boolean; attached: boolean };
    expect(detach.ok).toBe(true);

    // Snapshot history survives after detach.
    const stored = mock.localStore.get(ROUTER_KEYS.snapshots) as unknown[];
    expect(stored.length).toBeGreaterThan(0);
    // The DEBUG_STATE broadcast reached the tab.
    expect(mock.sentMessages.some(({ message }) => (message as { type?: string }).type === 'DEBUG_STATE')).toBe(true);
  });

  it('free tier gets offline diagnosis; pro tier with a gateway gets AI diagnosis', async () => {
    const free = buildWorld();
    await free.router.route(msg('DEBUG_ATTACH'));
    free.fake.emit(42, REQUEST_SENT('f1', 'https://demo.odoo.com/web/dataset/call_kw'));
    free.fake.emit(42, RESPONSE('f1', 200, 900));
    await free.router.route(msg('DEBUG_SNAPSHOT_REQUEST'));

    const freeDiagnosis = (await free.router.route(msg('AI_DIAGNOSE_REQUEST'))) as {
      ok: boolean;
      diagnosis: { source: string };
      note?: string;
    };
    expect(freeDiagnosis.ok).toBe(true);
    expect(freeDiagnosis.diagnosis.source).toBe('local');
    expect(freeDiagnosis.note).toMatch(/free/i);
    expect(free.gateway).toBeUndefined();

    const pro = buildWorld({ pro: true, gatewayEndpoint: 'https://ai.example.com' });
    await pro.router.route(msg('DEBUG_ATTACH'));
    pro.fake.emit(42, REQUEST_SENT('p1', 'https://demo.odoo.com/web/dataset/call_kw'));
    pro.fake.emit(42, RESPONSE('p1', 200, 900));
    await pro.router.route(msg('DEBUG_SNAPSHOT_REQUEST'));

    const proDiagnosis = (await pro.router.route(msg('AI_DIAGNOSE_REQUEST'))) as {
      ok: boolean;
      diagnosis: { source: string; summary: string };
    };
    expect(proDiagnosis.ok).toBe(true);
    expect(proDiagnosis.diagnosis.source).toBe('gateway');
    expect(proDiagnosis.diagnosis.summary).toContain('search_read');
  });

  it('surfaces debugger attach failures as ok:false instead of throwing', async () => {
    const { fake, router } = buildWorld();
    fake.deps.attach.mockRejectedValueOnce(new Error('Another debugger is already attached'));
    const result = (await router.route(msg('DEBUG_ATTACH'))) as { ok: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/debugger/i);
  });

  it('falls back to the local summary when the AI gateway fails (pro tier)', async () => {
    const fake = createFakeDebugger();
    const api = new DebuggerApi(fake.deps);
    const watch = new DebugWatch(api);
    api.onCdpEvent((source, event) => watch.handleEvent(source.tabId, event.method, event.params));
    const mock: ChromeMock = createChromeMock(42);

    const failingGateway = {
      generate: vi.fn(async () => {
        throw new Error('gateway 503');
      })
    } as unknown as AiGateway;

    const router = new MessageRouter({
      debugWatch: watch,
      entitlements: new EntitlementService(async () => true, async () => 'test-license-key'),
      demoService: new DemoService({
        read: async (key, fallback) => (mock.localStore.get(key) as never) ?? fallback,
        write: async (key, value) => {
          mock.localStore.set(key, value);
        }
      }),
      microLog: new MicroLogService({
        read: async (key, fallback) => (mock.localStore.get(key) as never) ?? fallback,
        write: async (key, value) => {
          mock.localStore.set(key, value);
        }
      }),
      rpcViaTab: async () => ({ id: 1 }),
      repository: {
        read: async (bucket, key, fallback) => ((bucket === 'local' ? mock.localStore : mock.sessionStore).get(key) as never) ?? fallback,
        write: async (bucket, key, value) => {
          (bucket === 'local' ? mock.localStore : mock.sessionStore).set(key, value);
        },
        remove: async (bucket, key) => {
          (bucket === 'local' ? mock.localStore : mock.sessionStore).delete(key);
        }
      },
      loadAiGateway: async () => failingGateway,
      getActiveTabId: async () => 42,
      sendMessageToTab: async () => undefined,
      duplicateActiveTab: async () => 43,
      reloadTab: async () => undefined,
      broadcast: async () => undefined
    });

    await router.route(msg('DEBUG_ATTACH'));
    fake.emit(42, REQUEST_SENT('g1', 'https://demo/x'));
    fake.emit(42, RESPONSE('g1', 200, 2_000_000));
    await router.route(msg('DEBUG_SNAPSHOT_REQUEST'));

    const diagnosis = (await router.route(msg('AI_DIAGNOSE_REQUEST'))) as {
      ok: boolean;
      diagnosis: { source: string; summary: string };
    };
    expect(diagnosis.ok).toBe(true);
    expect(diagnosis.diagnosis.source).toBe('local');
    expect(diagnosis.diagnosis.summary).toContain('503');
  });

  it('local diagnosis produces actionable advice for detected issues', async () => {
    const { fake, watch } = buildWorld();
    await watch.start(42, ['network']);
    fake.emit(42, REQUEST_SENT('a1', 'https://demo/x'));
    fake.emit(42, RESPONSE('a1', 200, 2_000_000));
    const snapshot = watch.buildSnapshot(42);
    const diagnosis = localDiagnose(snapshot);
    expect(diagnosis.actions.length).toBeGreaterThan(0);
    expect(diagnosis.priority).toBe('medium');
    expect(diagnosis.source).toBe('local');
  });

  it('rejects invalid messages at the boundary', async () => {
    const { router } = buildWorld();
    const result = (await router.route(msg('TOTALLY_UNKNOWN' as WorkbenchMessage['type']))) as { ok: boolean };
    expect(result.ok).toBe(false);
  });

  it('gates Peak Performance behind the pro entitlement and runs live monitoring', async () => {
    const free = buildWorld();
    const blocked = (await free.router.route(msg('PEAK_PERF_START'))) as { ok: boolean; error?: string };
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/pro/i);

    const pro = buildWorld({ pro: true });
    const updates: unknown[] = [];
    (pro.deps as { broadcast: (message: unknown) => Promise<void> }).broadcast = async (message) => {
      updates.push(message);
    };

    // Attach + simulate a leak pattern via perf samples.
    const started = (await pro.router.route(msg('PEAK_PERF_START'))) as { ok: boolean; tabId: number };
    expect(started.ok).toBe(true);

    pro.fake.setMetrics([
      { name: 'Nodes', value: 4000 },
      { name: 'ScriptDuration', value: 0.2 },
      { name: 'LayoutCount', value: 3 },
      { name: 'Frames', value: 120 },
      { name: 'JSHeapUsedSize', value: 60 * 1024 * 1024 }
    ]);
    await pro.watch.samplePerformance(42);

    const live = (await pro.router.route(msg('PEAK_PERF_LIVE'))) as { ok: boolean; report?: { score: number; metrics: { heapUsedMb: number } } };
    expect(live.ok).toBe(true);
    expect(live.report).toBeDefined();
    expect(live.report?.metrics.heapUsedMb).toBe(60);
    expect(updates.length).toBeGreaterThan(0);

    // reduceWatch keeps only the performance watcher.
    const reduced = (await pro.router.route(msg('PEAK_PERF_ACTION', { action: 'reduceWatch' }))) as { ok: boolean; applied?: string };
    expect(reduced.ok).toBe(true);
    expect(reduced.applied).toBe('reduceWatch');

    const stopped = (await pro.router.route(msg('PEAK_PERF_STOP'))) as { ok: boolean };
    expect(stopped.ok).toBe(true);
  });

  it('reloads the tab through the Peak Performance action and cleans the session', async () => {
    const pro = buildWorld({ pro: true });
    let reloaded: number | undefined;
    (pro.deps as { reloadTab: (tabId: number) => Promise<void> }).reloadTab = async (tabId) => {
      reloaded = tabId;
    };

    await pro.router.route(msg('PEAK_PERF_START'));
    const result = (await pro.router.route(msg('PEAK_PERF_ACTION', { action: 'reloadTab' }))) as { ok: boolean; applied?: string };
    expect(result.ok).toBe(true);
    expect(result.applied).toBe('reloadTab');
    expect(reloaded).toBe(42);
    expect(pro.watch.isAttached(42)).toBe(false);
  });
});
