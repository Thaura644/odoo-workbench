import { vi } from 'vitest';
import type { CdpEvent } from '@/debugger/debuggerApi';

export type ChromeMock = {
  localStore: Map<string, unknown>;
  sessionStore: Map<string, unknown>;
  sentMessages: Array<{ tabId: number; message: unknown }>;
  chrome: {
    storage: {
      local: ReturnType<typeof makeStore>;
      session: ReturnType<typeof makeStore>;
    };
    tabs: {
      query: (query: { active?: boolean; currentWindow?: boolean }) => Promise<Array<{ id?: number; windowId?: number }>>;
      sendMessage: (tabId: number, message: unknown) => Promise<void>;
    };
  };
};

function makeStore(store: Map<string, unknown>) {
  return {
    get: async (key: string | null) => {
      if (key === null) return Object.fromEntries(store);
      return store.has(key) ? { [key]: store.get(key) } : {};
    },
    set: async (items: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(items)) store.set(key, value);
    },
    remove: async (key: string) => {
      store.delete(key);
    }
  };
}

export function createChromeMock(activeTabId = 42): ChromeMock {
  const localStore = new Map<string, unknown>();
  const sessionStore = new Map<string, unknown>();
  const sentMessages: Array<{ tabId: number; message: unknown }> = [];
  return {
    localStore,
    sessionStore,
    sentMessages,
    chrome: {
      storage: { local: makeStore(localStore), session: makeStore(sessionStore) },
      tabs: {
        query: async () => [{ id: activeTabId, windowId: 1 }],
        sendMessage: async (tabId: number, message: unknown) => {
          sentMessages.push({ tabId, message });
        }
      }
    }
  };
}

export type FakeDebugger = {
  deps: {
    attach: ReturnType<typeof vi.fn>;
    detach: ReturnType<typeof vi.fn>;
    sendCommand: ReturnType<typeof vi.fn>;
    onEvent: (handler: (source: { tabId: number }, event: CdpEvent) => void) => void;
    onDetach: (handler: (source: { tabId: number }) => void) => void;
  };
  emit: (tabId: number, event: { method: CdpEvent['method'] | string; params: Record<string, unknown> }) => void;
  emitDetach: (tabId: number) => void;
  setMetrics: (metrics: Array<{ name: string; value: number }>) => void;
};

export function createFakeDebugger(): FakeDebugger {
  let eventHandler: ((source: { tabId: number }, event: CdpEvent) => void) | undefined;
  let detachHandler: ((source: { tabId: number }) => void) | undefined;
  let metrics: Array<{ name: string; value: number }> = [];

  return {
    deps: {
      attach: vi.fn(async () => undefined),
      detach: vi.fn(async () => undefined),
      sendCommand: vi.fn(async (_target: { tabId: number }, method: string) => {
        if (method === 'Performance.getMetrics') return { metrics };
        return {};
      }),
      onEvent: (handler) => {
        eventHandler = handler;
      },
      onDetach: (handler) => {
        detachHandler = handler;
      }
    },
    emit: (tabId, event) => eventHandler?.({ tabId }, event as CdpEvent),
    emitDetach: (tabId) => detachHandler?.({ tabId }),
    setMetrics: (next) => {
      metrics = next;
    }
  };
}
