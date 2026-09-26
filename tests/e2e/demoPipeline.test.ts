import { beforeEach, describe, expect, it } from 'vitest';
import { MessageRouter, ROUTER_KEYS } from '@/background/router';
import { DebugWatch } from '@/modules/debug/debugWatch';
import { DebuggerApi } from '@/debugger/debuggerApi';
import { EntitlementService } from '@/entitlements/entitlements';
import { DemoService } from '@/modules/demo/demoService';
import { MicroLogService } from '@/modules/microlog/microLogService';
import type { WorkbenchMessage } from '@/messaging/protocol';
import { createChromeMock, createFakeDebugger, type ChromeMock } from '../helpers/mocks';

function msg(type: WorkbenchMessage['type'], extra: Record<string, unknown> = {}): WorkbenchMessage {
  return { type, timestamp: Date.now(), ...extra } as WorkbenchMessage;
}

function buildRouter(mock: ChromeMock) {
  const api = new DebuggerApi(createFakeDebugger().deps);
  const watch = new DebugWatch(api);
  const demoService = new DemoService({
    read: async (key, fallback) => (mock.localStore.get(key) as never) ?? fallback,
    write: async (key, value) => {
      mock.localStore.set(key, value);
    }
  });
  return new MessageRouter({
    debugWatch: watch,
    entitlements: new EntitlementService(),
    demoService,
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
    loadAiGateway: async () => undefined,
    getActiveTabId: async () => 42,
    sendMessageToTab: async (tabId, message) => {
      mock.sentMessages.push({ tabId, message });
    },
    duplicateActiveTab: async () => 43,
    reloadTab: async () => undefined,
    broadcast: async () => undefined
  });
}

describe('Demo Flow pipeline (end to end)', () => {
  let mock: ChromeMock;
  let router: MessageRouter;

  beforeEach(() => {
    mock = createChromeMock(42);
    router = buildRouter(mock);
  });

  async function recordScenario(): Promise<void> {
    // Content script reports the presenter's context (CRM on db 'demo').
    await router.route(msg('CONTENT_CONTEXT', { url: 'https://demo/', title: 't', db: 'demo', company: 'My Company', model: 'crm.lead', route: '/web#action=201' }));
    expect((await router.route(msg('DEMO_START_RECORDING', { title: 'Complete Sales Cycle' })) as { ok: boolean }).ok).toBe(true);

    await router.route(msg('STEP_CAPTURED', { kind: 'click', label: 'New', selector: 'button.o_form_button_create' }));
    await router.route(msg('STEP_CAPTURED', { kind: 'route', route: '/web#action=201&model=crm.lead&view_type=form' }));
    await router.route(msg('STEP_CAPTURED', { kind: 'filter', selector: 'o_searchview_input', value: 'Azure Interior' }));
    await router.route(msg('STEP_CAPTURED', { kind: 'view', label: 'kanban' }));

    const stop = (await router.route(msg('DEMO_STOP_RECORDING'))) as { ok: boolean; scenario?: { id: string; steps: unknown[]; baseline?: { db?: string; model?: string } } };
    expect(stop.ok).toBe(true);
    expect(stop.scenario?.steps).toHaveLength(4);
    expect(stop.scenario?.baseline?.db).toBe('demo');
    expect(stop.scenario?.baseline?.model).toBe('crm.lead');
  }

  it('records steps and stores the scenario with its baseline', async () => {
    await recordScenario();
    const list = (await router.route(msg('DEMO_LIST_SCENARIOS'))) as { ok: boolean; scenarios: Array<{ title: string }> };
    expect(list.ok).toBe(true);
    expect(list.scenarios).toHaveLength(1);
    expect(list.scenarios[0].title).toBe('Complete Sales Cycle');
  });

  it('replays step by step and finishes', async () => {
    await recordScenario();
    const first = (await router.route(msg('DEMO_REPLAY_START', { scenarioId: (mock.localStore.get('owb.demo.scenarios') as Array<{ id: string }>)[0].id }))) as { ok: boolean; step?: { kind: string }; index?: number };
    expect(first.ok).toBe(true);
    expect(first.step?.kind).toBe('click');
    expect(first.index).toBe(0);

    const second = (await router.route(msg('DEMO_REPLAY_NEXT', { scenarioId: (mock.localStore.get('owb.demo.scenarios') as Array<{ id: string }>)[0].id }))) as { ok: boolean; index?: number };
    expect(second.ok).toBe(true);
    expect(second.index).toBe(1);

    // Drain remaining steps; the last response reports done.
    let last: { ok: boolean; done?: boolean } = { ok: false };
    for (let i = 0; i < 5; i++) {
      last = (await router.route(msg('DEMO_REPLAY_NEXT', { scenarioId: (mock.localStore.get('owb.demo.scenarios') as Array<{ id: string }>)[0].id }))) as { ok: boolean; done?: boolean };
      if (last.done) break;
    }
    expect(last.ok).toBe(true);
    expect(last.done).toBe(true);
  });

  it('stops replay with WRONG_DATABASE when the presenter is on another database', async () => {
    await recordScenario();
    const scenarioId = (mock.localStore.get('owb.demo.scenarios') as Array<{ id: string }>)[0].id;

    // Presenter opens the wrong database before replaying.
    await router.route(msg('CONTENT_CONTEXT', { url: 'https://demo/', title: 't', db: 'production', company: 'My Company', model: 'crm.lead', route: '/web#action=201' }));

    const result = (await router.route(msg('DEMO_REPLAY_START', { scenarioId }))) as { ok: boolean; reason?: string; warnings?: Array<{ code: string }> };
    expect(result.ok).toBe(false);
    expect(result.warnings?.[0].code).toBe('WRONG_DATABASE');
    expect(result.reason).toMatch(/database/i);
  });

  it('rejects demo commands when the module is disabled', async () => {
    await router.route(msg('MODULE_TOGGLE', { moduleId: 'demoFlow', enabled: false }));
    const result = (await router.route(msg('DEMO_START_RECORDING', { title: 'X' }))) as { ok: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/disabled/i);
  });

  it('toggles modules and persists settings in the registry key', async () => {
    // Starter-tier license cannot enable a Business module; settings persist as-is.
    const gate = (await router.route(msg('MODULE_TOGGLE', { moduleId: 'fastApprove', enabled: true }))) as { ok: boolean; error?: string };
    expect(gate.ok).toBe(false);
    expect(gate.error).toMatch(/tier/i);

    const toggle = (await router.route(msg('MODULE_TOGGLE', { moduleId: 'fastApprove', enabled: false }))) as { ok: boolean };
    expect(toggle.ok).toBe(true);
    const settings = mock.localStore.get('owb.moduleSettings') as { modules: Record<string, { enabled: boolean }> };
    expect(settings.modules.fastApprove.enabled).toBe(false);
    expect(settings.modules.demoFlow.enabled).toBe(true);
  });

  it('duplicates the active tab via the worker', async () => {
    const result = (await router.route(msg('TAB_DUPLICATE'))) as { ok: boolean; newTabId?: number };
    expect(result.ok).toBe(true);
    expect(result.newTabId).toBe(43);
  });
});
