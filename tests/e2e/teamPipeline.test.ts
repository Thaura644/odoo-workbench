// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MessageRouter, ROUTER_KEYS } from '@/background/router';
import { DebugWatch } from '@/modules/debug/debugWatch';
import { DebuggerApi } from '@/debugger/debuggerApi';
import { EntitlementService } from '@/entitlements/entitlements';
import { DemoService } from '@/modules/demo/demoService';
import { MicroLogService } from '@/modules/microlog/microLogService';
import { TEAM_POLICY_KEY, isProtectedDatabase } from '@/team/teamClient';
import type { WorkbenchMessage } from '@/messaging/protocol';
import { createChromeMock, createFakeDebugger } from '../helpers/mocks';

function msg(type: WorkbenchMessage['type'], extra: Record<string, unknown> = {}): WorkbenchMessage {
  return { type, timestamp: Date.now(), ...extra } as WorkbenchMessage;
}

function setup(teamPlan = true) {
  const mock = createChromeMock(42);
  const store = { read: async (key: string, fallback: unknown) => (mock.localStore.get(key) as never) ?? fallback, write: async (key: string, value: unknown) => void mock.localStore.set(key, value) };
  const calls: Array<{ action: string; data?: unknown }> = [];
  const replies: Record<string, Record<string, unknown>> = {};
  const router = new MessageRouter({
    debugWatch: new DebugWatch(new DebuggerApi(createFakeDebugger().deps)),
    entitlements: teamPlan ? new EntitlementService(async () => true, async () => 'TEAM-KEY-123', async () => true) : new EntitlementService(),
    demoService: new DemoService(store as never),
    microLog: new MicroLogService(store as never),
    rpcViaTab: async () => ({ id: 1 }),
    team: {
      call: async (action, data) => {
        calls.push({ action, data });
        return { ok: true, ...(replies[action] ?? {}) };
      }
    },
    repository: {
      read: async (bucket, key, fallback) => ((bucket === 'local' ? mock.localStore : mock.sessionStore).get(key) as never) ?? fallback,
      write: async (bucket, key, value) => void (bucket === 'local' ? mock.localStore : mock.sessionStore).set(key, value),
      remove: async (bucket, key) => void (bucket === 'local' ? mock.localStore : mock.sessionStore).delete(key)
    },
    loadAiGateway: async () => ({ generate: async () => ({ summary: 'AI says hi' }) }) as never,
    getActiveTabId: async () => 42,
    sendMessageToTab: async () => undefined,
    duplicateActiveTab: async () => 43,
    reloadTab: async () => undefined,
    broadcast: async () => undefined
  });
  return { mock, router, calls, replies };
}

describe('team pipeline', () => {
  it('refuses team calls without a Team plan', async () => {
    const { router, calls } = setup(false);
    const response = (await router.route(msg('TEAM_CALL', { action: 'me' }))) as { ok: boolean; upgrade?: boolean };
    expect(response).toMatchObject({ ok: false, upgrade: true });
    expect(calls).toHaveLength(0);
  });

  it('caches the team policy and blocks demo replay on protected databases', async () => {
    const { router, replies, mock } = setup();
    replies.me = { policy: { protectedDatabases: ['*-prod'], allowAiDiagnosis: true } };
    await router.route(msg('TEAM_CALL', { action: 'me' }));
    expect(mock.localStore.get(TEAM_POLICY_KEY)).toMatchObject({ protectedDatabases: ['*-prod'] });

    await router.route(msg('CONTENT_CONTEXT', { url: 'https://acme/', title: 't', db: 'acme-prod', model: 'crm.lead', route: '/odoo/crm' }));
    await router.route(msg('DEMO_START_RECORDING', { title: 'Pipeline' }));
    await router.route(msg('STEP_CAPTURED', { kind: 'click', label: 'New', selector: 'button.o_list_button_add' }));
    const stop = (await router.route(msg('DEMO_STOP_RECORDING'))) as { scenario: { id: string } };
    const replay = (await router.route(msg('DEMO_REPLAY_START', { scenarioId: stop.scenario.id }))) as { ok: boolean; warnings?: Array<{ code: string }> };
    expect(replay.ok).toBe(false);
    expect(replay.warnings?.[0].code).toBe('PROTECTED_DATABASE');
  });

  it('shares a local demo to the library as a share payload', async () => {
    const { router, calls } = setup();
    await router.route(msg('CONTENT_CONTEXT', { url: 'https://acme/', title: 't', db: 'demo' }));
    await router.route(msg('DEMO_START_RECORDING', { title: 'Invoice flow' }));
    await router.route(msg('STEP_CAPTURED', { kind: 'click', label: 'Confirm', selector: 'button[name=action_post]' }));
    const stop = (await router.route(msg('DEMO_STOP_RECORDING'))) as { scenario: { id: string } };
    await router.route(msg('TEAM_CALL', { action: 'demos.share', data: { scenarioId: stop.scenario.id } }));
    const sent = calls.find((call) => call.action === 'demos.add')?.data as { title: string; payload: string; steps: number };
    expect(sent).toMatchObject({ title: 'Invoice flow', steps: 1 });
    expect(sent.payload).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('honours an admin switching AI diagnosis off', async () => {
    const { router, mock } = setup();
    mock.localStore.set(TEAM_POLICY_KEY, { protectedDatabases: [], allowAiDiagnosis: false });
    mock.localStore.set(ROUTER_KEYS.snapshots, [{ tabId: 42, capturedAt: Date.now(), network: [], console: [], perf: [], dom: {}, totals: { requestCount: 0, slowRequestCount: 0, failedRequestCount: 0, errorCount: 0, avgRequestMs: 0, p95RequestMs: 0, cacheBytes: 0, avgFps: 60, maxNodes: 0 }, issues: [], truncated: false }]);
    const response = (await router.route(msg('AI_DIAGNOSE_REQUEST'))) as { diagnosis: { source: string }; note?: string };
    expect(response.diagnosis.source).toBe('local');
    expect(response.note).toMatch(/admin/);
  });

  it('applies and withdraws a team AI gateway without touching a personal one', async () => {
    const { router, replies, mock } = setup();
    replies.me = { policy: { protectedDatabases: [], allowAiDiagnosis: true, aiGatewayUrl: 'https://team-ai/x' } };
    await router.route(msg('TEAM_CALL', { action: 'me' }));
    expect(mock.localStore.get(ROUTER_KEYS.aiConfig)).toEqual({ endpoint: 'https://team-ai/x', fromTeam: true });
    replies.me = { policy: { protectedDatabases: [], allowAiDiagnosis: true } };
    await router.route(msg('TEAM_CALL', { action: 'me' }));
    expect(mock.localStore.get(ROUTER_KEYS.aiConfig)).toBeUndefined();

    mock.localStore.set(ROUTER_KEYS.aiConfig, { endpoint: 'https://mine/x' });
    replies.me = { policy: { protectedDatabases: [], allowAiDiagnosis: true, aiGatewayUrl: 'https://team-ai/x' } };
    await router.route(msg('TEAM_CALL', { action: 'me' }));
    expect(mock.localStore.get(ROUTER_KEYS.aiConfig)).toEqual({ endpoint: 'https://mine/x' });
  });

  it('reports 7 days of usage totals', async () => {
    const { router, calls } = setup();
    await router.route(msg('TEAM_CALL', { action: 'usage.sync' }));
    const days = (calls.find((call) => call.action === 'usage.report')?.data as { days: unknown[] }).days;
    expect(days).toHaveLength(7);
  });
});

describe('isProtectedDatabase', () => {
  it('matches wildcards case-insensitively and escapes regex characters', () => {
    expect(isProtectedDatabase('ACME-prod', ['*-prod'])).toBe('*-prod');
    expect(isProtectedDatabase('acme.prod', ['acme.prod'])).toBe('acme.prod');
    expect(isProtectedDatabase('acmeXprod', ['acme.prod'])).toBeUndefined();
    expect(isProtectedDatabase('acme-staging', ['*-prod'])).toBeUndefined();
  });
});
