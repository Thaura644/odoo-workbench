// Typed wrapper around chrome.debugger + the subset of the Chrome DevTools
// Protocol used by Debug Watch. All Chrome APIs are injected so the module is
// unit-testable without a browser.

export type DebuggerTarget = { tabId: number };

export type CdpMethod =
  | 'Network.enable'
  | 'Network.disable'
  | 'Runtime.enable'
  | 'Runtime.disable'
  | 'Performance.enable'
  | 'Performance.disable'
  | 'Performance.getMetrics'
  | 'DOMDebugger.getEventListeners'
  | 'Runtime.evaluate';

export type CdpEventName =
  | 'Network.requestWillBeSent'
  | 'Network.responseReceived'
  | 'Network.loadingFailed'
  | 'Network.loadingFinished'
  | 'Runtime.consoleAPICalled'
  | 'Runtime.exceptionThrown';

export type CdpEvent = {
  method: CdpEventName;
  params: Record<string, unknown>;
};

const DEBUGGER_VERSION = '1.3';

export interface DebuggerDeps {
  attach: (target: DebuggerTarget, requiredVersion?: string) => Promise<void>;
  detach: (target: DebuggerTarget) => Promise<void>;
  sendCommand: (target: DebuggerTarget, method: CdpMethod, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  onEvent: (handler: (source: DebuggerTarget, event: CdpEvent) => void) => void;
  onDetach: (handler: (source: DebuggerTarget) => void) => void;
}

/** Chrome-backed implementation. Used only by the service worker. */
/**
 * `debugger` is an optional permission (asked for on the first performance
 * check), so chrome.debugger may not exist yet: attach listeners lazily.
 */
export function createChromeDebuggerDeps(): DebuggerDeps {
  const target = (t: DebuggerTarget) => ({ tabId: t.tabId });
  const api = () => {
    if (!chrome.debugger) throw new Error('DEBUGGER_PERMISSION_REQUIRED');
    return chrome.debugger;
  };
  const whenAvailable = (register: () => void) => {
    if (chrome.debugger) return register();
    let registered = false;
    chrome.permissions?.onAdded.addListener((permissions) => {
      if (registered || !permissions.permissions?.includes('debugger') || !chrome.debugger) return;
      registered = true;
      register();
    });
  };
  return {
    attach: (t, requiredVersion) => api().attach(target(t), requiredVersion ?? DEBUGGER_VERSION),
    detach: (t) => api().detach(target(t)),
    sendCommand: (t, method, params) => api().sendCommand(target(t), method, params ?? {}) as Promise<Record<string, unknown>>,
    onEvent: (handler) =>
      whenAvailable(() =>
        chrome.debugger.onEvent.addListener((source, method, params) => {
          if (typeof source.tabId !== 'number') return;
          handler({ tabId: source.tabId }, { method: method as CdpEventName, params: (params ?? {}) as Record<string, unknown> });
        })
      ),
    onDetach: (handler) =>
      whenAvailable(() =>
        chrome.debugger.onDetach.addListener((source) => {
          if (typeof source.tabId !== 'number') return;
          handler({ tabId: source.tabId });
        })
      )
  };
}

export type CdpEventConsumer = (source: DebuggerTarget, event: CdpEvent) => void;
export type DetachConsumer = (source: DebuggerTarget) => void;

export class DebuggerApi {
  private readonly eventConsumers: CdpEventConsumer[] = [];
  private readonly detachConsumers: DetachConsumer[] = [];

  constructor(private readonly deps: DebuggerDeps) {
    deps.onEvent((source, event) => {
      for (const consumer of this.eventConsumers) consumer(source, event);
    });
    deps.onDetach((source) => {
      for (const consumer of this.detachConsumers) consumer(source);
    });
  }

  /** Register a consumer for all CDP events (e.g. the DebugWatch engine). */
  onCdpEvent(consumer: CdpEventConsumer): void {
    this.eventConsumers.push(consumer);
  }

  /** Register a consumer for debugger sessions ended outside our control. */
  onExternalDetach(consumer: DetachConsumer): void {
    this.detachConsumers.push(consumer);
  }

  /** Attach and enable only the CDP domains required by the requested watchers. */
  async attach(target: DebuggerTarget, watchers: readonly string[]): Promise<void> {
    await this.deps.attach(target, DEBUGGER_VERSION);
    try {
      if (watchers.includes('network')) {
        await this.deps.sendCommand(target, 'Network.enable', { maxTotalBufferSize: 10_000_000, maxResourceBufferSize: 5_000_000 });
      }
      if (watchers.includes('console') || watchers.includes('dom')) {
        await this.deps.sendCommand(target, 'Runtime.enable');
      }
      if (watchers.includes('performance')) {
        await this.deps.sendCommand(target, 'Performance.enable');
      }
    } catch (error) {
      // Never leave a half-attached debugger behind.
      await this.deps.detach(target).catch(() => undefined);
      throw error;
    }
  }

  async detach(target: DebuggerTarget): Promise<void> {
    await this.deps.detach(target);
  }

  getMetrics(target: DebuggerTarget): Promise<Record<string, unknown>> {
    return this.deps.sendCommand(target, 'Performance.getMetrics');
  }

  countEventListeners(target: DebuggerTarget, objectId: string): Promise<Record<string, unknown>> {
    return this.deps.sendCommand(target, 'DOMDebugger.getEventListeners', { objectId });
  }

  evaluate(target: DebuggerTarget, expression: string): Promise<Record<string, unknown>> {
    return this.deps.sendCommand(target, 'Runtime.evaluate', { expression, returnByValue: true });
  }
}
