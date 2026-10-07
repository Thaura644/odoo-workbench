import { WorkbenchRepository } from '@/storage/repository';
import { DebuggerApi, createChromeDebuggerDeps } from '@/debugger/debuggerApi';
import { DebugWatch } from '@/modules/debug/debugWatch';
import { EntitlementService, readLicenseKeyFromChrome } from '@/entitlements/entitlements';
import { WhopLicenseClient, installId } from '@/entitlements/whopLicense';
import { BILLING } from '@/config/billing';
import { AiGateway } from '@/modules/ai/aiGateway';
import { DemoService } from '@/modules/demo/demoService';
import { MicroLogService } from '@/modules/microlog/microLogService';
import { probeOdooPage, type PageProbe } from '@/background/pageProbe';
import { injectIntoOpenTabs, isSiteAllowed, startWorkbenchInTab, syncContentScripts } from '@/background/sitePermissions';
import { handleGroupMessage, isGroupMessage } from '@/background/tabGroups';
import { MessageRouter, ROUTER_KEYS, type RouterDeps } from '@/background/router';
import { TeamClient } from '@/team/teamClient';
import { isWorkbenchMessage, type DebugWatcher, type WorkbenchMessage } from '@/messaging/protocol';

const debuggerApi = new DebuggerApi(createChromeDebuggerDeps());
const debugWatch = new DebugWatch(debuggerApi);
debuggerApi.onCdpEvent((source, event) => debugWatch.handleEvent(source.tabId, event.method, event.params));
debuggerApi.onExternalDetach((source) => debugWatch.handleExternalDetach(source.tabId));
const licenseClient = new WhopLicenseClient(BILLING.verifyUrl);
const teamClient = new TeamClient(BILLING.teamUrl, readLicenseKeyFromChrome, installId);
const { licenseVerifier, businessVerifier } = licenseClient.verifiers();
const entitlements = new EntitlementService(licenseVerifier, readLicenseKeyFromChrome, businessVerifier);

const demoService = new DemoService({
  read: async (key, fallback) => WorkbenchRepository.read('local', key, fallback),
  write: async (key, value) => WorkbenchRepository.write('local', key, value)
});

const microLogService = new MicroLogService(
  {
    read: async (key, fallback) => WorkbenchRepository.read('local', key, fallback),
    write: async (key, value) => WorkbenchRepository.write('local', key, value)
  },
  {
    read: async (key, fallback) => WorkbenchRepository.read('session', key, fallback),
    write: async (key, value) => WorkbenchRepository.write('session', key, value)
  }
);
// Running timers live in chrome.storage.session so they survive worker restarts.
const microLogReady = microLogService.restoreSessions().catch(() => undefined);

async function loadAiGateway(): Promise<AiGateway | undefined> {
  // Read config each time so AI_CONFIGURE takes effect immediately; the
  // AiGateway object is cheap to construct.
  const config = await WorkbenchRepository.read<{ endpoint?: string } | undefined>('local', ROUTER_KEYS.aiConfig, undefined);
  if (!config?.endpoint || typeof config.endpoint !== 'string' || !/^https:\/\//.test(config.endpoint)) return undefined;
  return new AiGateway(config.endpoint);
}

const deps: RouterDeps = {
  debugWatch,
  entitlements,
  demoService,
  microLog: microLogService,
  repository: {
    read: (bucket, key, fallback) => WorkbenchRepository.read(bucket, key, fallback),
    write: (bucket, key, value) => WorkbenchRepository.write(bucket, key, value),
    remove: (bucket, key) => WorkbenchRepository.remove(bucket, key)
  },
  loadAiGateway,
  getActiveTabId: async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab available');
    return tab.id;
  },
  sendMessageToTab: async (tabId, message) => {
    await chrome.tabs.sendMessage(tabId, message);
  },
  duplicateActiveTab: async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return undefined;
    const duplicated = await chrome.tabs.duplicate(tab.id);
    return duplicated?.id;
  },
  license: {
    lastStatus: () => licenseClient.lastStatus(),
    release: (key) => licenseClient.release(key),
    currentKey: readLicenseKeyFromChrome
  },
  team: teamClient,
  allTabIds: async () => (await chrome.tabs.query({})).flatMap((tab) => (typeof tab.id === 'number' ? [tab.id] : [])),
  isSiteAllowed,
  grantPageUrl: (origin, then) =>
    `${chrome.runtime.getURL('src/ui/popup/index.html')}?grant=${encodeURIComponent(origin)}&then=${encodeURIComponent(then)}`,
  openTab: async (url) => {
    await chrome.tabs.create({ url });
  },
  probePage: async (tabId) => {
    const [result] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: probeOdooPage });
    return result?.result as PageProbe | undefined;
  },
  rpcViaTab: async (tabId, path, params) => {
    const response = (await chrome.tabs.sendMessage(tabId, { type: 'RPC_REQUEST', timestamp: Date.now(), rpc: { path, params } })) as {
      ok: boolean;
      result?: unknown;
      error?: string;
    };
    if (!response?.ok) throw new Error(response?.error ?? 'Odoo RPC failed');
    return response.result;
  },
  reloadTab: async (tabId) => {
    await chrome.tabs.reload(tabId);
  },
  broadcast: async (message) => {
    await chrome.runtime.sendMessage(message).catch(() => undefined);
  }
};

const router = new MessageRouter(deps);

// Peak Performance live monitoring: push a fresh report every few seconds
// while a session is active. The service worker wakes only for these ticks.
const PEAK_PERF_TICK_MS = 4000;
setInterval(() => {
  void router.peakPerfTick().catch(() => undefined);
}, PEAK_PERF_TICK_MS);

async function restoreSessions(): Promise<void> {
  const saved = await WorkbenchRepository.read<Array<{ tabId: number; watchers: DebugWatcher[]; startedAt: number }>>(
    'session', ROUTER_KEYS.debugSessions, []
  );
  for (const entry of saved) {
    if (typeof entry?.tabId !== 'number' || !Array.isArray(entry.watchers)) continue;
    debugWatch.restore(entry.tabId, entry.watchers, entry.startedAt);
  }
}

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    void chrome.tabs.create({ url: 'https://odoo-workbench.vercel.app/#start' }).catch(() => undefined);
  }
  // Start Workbench in Odoo tabs that were already open, without a reload.
  void syncContentScripts()
    .then(() => injectIntoOpenTabs())
    .catch(() => undefined);
  void WorkbenchRepository.write('session', ROUTER_KEYS.context, {
    lastUpdated: Date.now(),
    active: true,
    modules: ['demo-flow', 'data-guard', 'debug-watch']
  });
  void restoreSessions().then(() => router.persistSessions());
});

// A small detector runs on every site; the full script starts only where it finds Odoo.
void syncContentScripts().catch(() => undefined);
chrome.permissions.onAdded.addListener((added) => {
  // Site access granted back after the user restricted it in Chrome's settings.
  if (added.origins?.length) void injectIntoOpenTabs(added.origins).catch(() => undefined);
});
chrome.runtime.onStartup.addListener(() => {
  void restoreSessions();
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  // From the detector (not a protocol message): Odoo found in this tab.
  if ((message as { type?: string } | undefined)?.type === 'OWB_ODOO_DETECTED') {
    if (typeof sender.tab?.id === 'number' && sender.url) {
      void startWorkbenchInTab(sender.tab.id, sender.url, sender.frameId).catch(() => undefined);
    }
    sendResponse({ ok: true });
    return false;
  }
  // Same-site tab grouping (popup and page), outside the protocol like the detector.
  if (isGroupMessage(message)) {
    handleGroupMessage(message, sender)
      .then(sendResponse)
      .catch((error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }
  // sidePanel.open() needs the user gesture from the dock click, so call it
  // synchronously before any await.
  if (isWorkbenchMessage(message) && message.type === 'OPEN_SIDE_PANEL') {
    if (typeof sender.tab?.windowId === 'number') {
      chrome.sidePanel.open({ windowId: sender.tab.windowId }).catch(() => undefined);
    }
    sendResponse({ ok: true });
    return false;
  }
  void (async () => {
    if (!isWorkbenchMessage(message)) {
      sendResponse({ ok: false, error: 'INVALID_MESSAGE' });
      return;
    }
    await microLogReady;
    // Messages from a content script target their own tab.
    const routed = typeof sender.tab?.id === 'number' && message.tabId === undefined ? { ...message, tabId: sender.tab.id } : message;
    sendResponse(await router.route(routed as WorkbenchMessage));
  })();
  return true; // keep the channel open for the async response
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'open-workbench-panel') {
    // Must be called synchronously to keep the shortcut's user gesture.
    if (typeof tab?.windowId === 'number') chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => undefined);
    return;
  }
  if (command === 'toggle-debug' && typeof tab?.id === 'number') {
    const tabId = tab.id;
    void (async () => {
      const type = debugWatch.isAttached(tabId) ? 'DEBUG_DETACH' : 'DEBUG_ATTACH';
      await router.route({ type, tabId, timestamp: Date.now() } as WorkbenchMessage).catch(() => undefined);
    })();
  }
});
