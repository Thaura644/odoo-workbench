import { isOdooPage, mountFloatingDock, setDockDebugActive, setDockInspector, setDockRecording, setDockTimer, showDockToast } from '@/dock/floatingDock';
import { isFieldInspectorOn, onFieldInspectorChange, setFieldInspector } from '@/content/fieldInspector';
import { onRecorderCount, setDemoRecording } from '@/content/demoRecorder';
import { resumeCoach, startCoach, stopCoach } from '@/content/demoCoach';
import { readBreadcrumb } from '@/modules/demo/semanticSteps';
import { markSiteSeen, setSiteDisabled } from '@/storage/sites';
import type { ContentContextMessage, WorkbenchMessage } from '@/messaging/protocol';

const messageHandler = (message: unknown, _sender?: chrome.runtime.MessageSender, sendResponse?: (response: unknown) => void) => {
  if (!message || typeof message !== 'object') return;
  // Side panel → page tools (not worker messages, so not in the protocol union).
  const tool = message as { type?: string; on?: boolean };
  if (tool.type === 'OWB_INSPECTOR') {
    setFieldInspector(typeof tool.on === 'boolean' ? tool.on : !isFieldInspectorOn());
    sendResponse?.({ ok: true, on: isFieldInspectorOn() });
    return;
  }
  if (tool.type === 'OWB_INSPECTOR_STATE') {
    sendResponse?.({ ok: true, on: isFieldInspectorOn() });
    return;
  }
  const cast = message as Partial<WorkbenchMessage>;
  if (cast.type === 'OPEN_SIDE_PANEL') {
    chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL', timestamp: Date.now() });
  }
  if (cast.type === 'DEBUG_STATE') {
    setDockDebugActive(Boolean(cast.attached));
  }
  if (tool.type === 'OWB_COACH_START') {
    const start = message as { scenarioId?: string; from?: number };
    void startCoach(start.scenarioId ?? '', start.from ?? 0).then((ok) => sendResponse?.({ ok }));
    return true;
  }
  if (tool.type === 'OWB_COACH_STOP') {
    stopCoach();
    sendResponse?.({ ok: true });
    return;
  }
  if (cast.type === 'RECORDING_STATE') {
    const on = Boolean(cast.recording);
    setDemoRecording(on, { announceStart: on && Boolean((message as { announce?: boolean }).announce) });
    setDockRecording(on ? 0 : undefined);
  }
  if (cast.type === 'TAB_DUPLICATE') {
    chrome.runtime.sendMessage({ type: 'TAB_DUPLICATE', timestamp: Date.now() });
  }
};

// ---------------------------------------------------------------------------
// Shared Odoo context engine (content half)
// ---------------------------------------------------------------------------

function detectViewType(): ContentContextMessage['viewType'] {
  if (document.querySelector('.o_form_view')) return 'form';
  if (document.querySelector('.o_list_view')) return 'list';
  if (document.querySelector('.o_kanban_view')) return 'kanban';
  return 'other';
}

function readUrlHashState(): { actionId?: number; menuId?: number; urlHash?: string } {
  const hash = window.location.hash;
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const actionId = Number(params.get('action'));
  const menuId = Number(params.get('menu_id'));
  return {
    urlHash: hash || undefined,
    actionId: Number.isFinite(actionId) && actionId > 0 ? actionId : undefined,
    menuId: Number.isFinite(menuId) && menuId > 0 ? menuId : undefined
  };
}

// ---------------------------------------------------------------------------
// Same-origin Odoo RPC bridge (used by MicroLog to write timesheets)
// ---------------------------------------------------------------------------

async function handleSameOriginRpc(path: string, params: Record<string, unknown>): Promise<{ ok: boolean; result?: unknown; error?: string }> {
  // Only Odoo endpoints — the content script must not become a generic proxy.
  if (!path.startsWith('/web/')) return { ok: false, error: 'Blocked non-Odoo RPC path' };
  const response = await fetch(new URL(path, window.location.origin), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params, id: Math.floor(Math.random() * 1e9) })
  });
  if (response.status === 401 || response.status === 403 || response.redirected || response.url.includes('/web/login')) {
    return { ok: false, error: 'SESSION_REQUIRED' };
  }
  const body = (await response.json().catch(() => undefined)) as { result?: unknown; error?: { message?: string; data?: { name?: string } } } | undefined;
  if (!body) return { ok: false, error: 'Malformed JSON-RPC response' };
  if (body.error) return { ok: false, error: body.error.data?.name ?? body.error.message ?? 'Odoo RPC error' };
  return { ok: true, result: body.result };
}

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const cast = message as { type?: string; rpc?: { path?: string; params?: Record<string, unknown> } };
  if (cast?.type !== 'RPC_REQUEST' || !cast.rpc?.path) return undefined;
  void handleSameOriginRpc(cast.rpc.path, cast.rpc.params ?? {})
    .then(sendResponse)
    .catch(() => sendResponse({ ok: false, error: 'RPC bridge failed' }));
  return true; // keep the channel open for the async response
});

// ---------------------------------------------------------------------------
// MicroLog activity feed (task detection + idle reset)
// ---------------------------------------------------------------------------

let lastActivitySentAt = 0;
let lastActivityKey = '';

function collectMicroLogTarget(): { model?: string; recordId?: number; name?: string } {
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const hashModel = hash.get('model') ?? undefined;
  const hashId = Number(hash.get('id'));
  const model = hashModel ?? document.querySelector('[data-oe-model]')?.getAttribute('data-oe-model') ?? undefined;
  const recordIdRaw = Number.isFinite(hashId) && hashId > 0 ? hashId : Number(document.querySelector('[data-oe-id]')?.getAttribute('data-oe-id'));
  return {
    model,
    recordId: Number.isFinite(recordIdRaw) && recordIdRaw > 0 ? recordIdRaw : undefined,
    name: document.title || undefined
  };
}

function reportMicroLogActivity(kind: 'url' | 'view' | 'form' | 'manual'): void {
  const target = collectMicroLogTarget();
  const key = `${kind}:${target.model ?? ''}#${target.recordId ?? 0}`;
  // Throttle: only resend when the target changed or every 30s (keeps the idle
  // clock fresh without flooding the worker).
  if (key === lastActivityKey && Date.now() - lastActivitySentAt < 30_000) return;
  lastActivityKey = key;
  lastActivitySentAt = Date.now();
  chrome.runtime.sendMessage({ type: 'MICROLOG_ACTIVITY', timestamp: Date.now(), kind, ...target });
}

function collectContext(): ContentContextMessage {
  const getMeta = (name: string) => document.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? undefined;
  const url = new URL(window.location.href);
  const model = document.querySelector('[data-oe-model]')?.getAttribute('data-oe-model') ?? undefined;
  const recordId = document.querySelector('[data-oe-id]')?.getAttribute('data-oe-id');
  const { urlHash, actionId, menuId } = readUrlHashState();

  return {
    type: 'CONTENT_CONTEXT',
    timestamp: Date.now(),
    url: url.href,
    title: document.title,
    db: getMeta('database'),
    model,
    recordId: recordId ? Number(recordId) : undefined,
    userName: getMeta('user-name') ?? getMeta('user'),
    company: getMeta('company-name') ?? document.querySelector('.o_switch_company_menu button')?.textContent?.trim() ?? undefined,
    odooVersion: (globalThis as typeof globalThis & { odoo?: { version?: string } }).odoo?.version,
    viewType: detectViewType(),
    actionId,
    menuId,
    urlHash,
    route: url.pathname
  };
}

// ---------------------------------------------------------------------------
// Activity tracking for MicroLog (demo capture lives in demoRecorder.ts)
// ---------------------------------------------------------------------------

function attachListeners(): void {
  document.addEventListener('click', (event) => {
    if ((event.target as Element | null)?.closest?.('button, a, input, select, textarea, [role="button"]')) reportMicroLogActivity('form');
  });

  // Navigation / view changes: refresh context for MicroLog and the safety rail.
  let lastUrl = window.location.href;
  setInterval(() => {
    if (window.location.href === lastUrl) return;
    lastUrl = window.location.href;
    reportMicroLogActivity('url');
    chrome.runtime.sendMessage(collectContext());
  }, 1200);
}

async function sendDebugToggle(): Promise<void> {
  const state = (await chrome.runtime.sendMessage({ type: 'DEBUG_GET_STATE', timestamp: Date.now() }).catch(() => undefined)) as { attached?: boolean } | undefined;
  const response = (await chrome.runtime
    .sendMessage({ type: state?.attached ? 'DEBUG_DETACH' : 'DEBUG_ATTACH', timestamp: Date.now() })
    .catch(() => undefined)) as { ok?: boolean; error?: string } | undefined;
  if (response?.ok === false && response.error) {
    showDockToast(response.error);
  }
}


async function toggleMicroLogTimer(): Promise<boolean> {
  const state = (await chrome.runtime.sendMessage({ type: 'MICROLOG_STATE', timestamp: Date.now() })) as { timer?: { active?: boolean } };
  if (state?.timer?.active) {
    await chrome.runtime.sendMessage({ type: 'MICROLOG_STOP', timestamp: Date.now() });
    return false;
  }
  const started = (await chrome.runtime.sendMessage({ type: 'MICROLOG_START', timestamp: Date.now() })) as { ok?: boolean; error?: string };
  if (!started?.ok) {
    // Module disabled or not licensed: point the user at the side panel.
    chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL', timestamp: Date.now() });
    return false;
  }
  return true;
}

async function toggleDemoRecording(): Promise<void> {
  const status = (await chrome.runtime.sendMessage({ type: 'DEMO_RECORDING_STATUS', timestamp: Date.now() })) as { recording?: boolean };
  if (!status?.recording) {
    const crumb = readBreadcrumb() ?? document.title;
    const started = (await chrome.runtime.sendMessage({ type: 'DEMO_START_RECORDING', title: `Demo: ${crumb}`, timestamp: Date.now() })) as { ok?: boolean; error?: string };
    if (!started?.ok) showDockToast(started?.error ?? 'Could not start recording');
    return;
  }
  const stopped = (await chrome.runtime.sendMessage({ type: 'DEMO_STOP_RECORDING', timestamp: Date.now() })) as {
    ok?: boolean;
    scenario?: { id: string; title: string; steps: unknown[] };
  };
  setDemoRecording(false);
  setDockRecording(undefined);
  const scenario = stopped?.scenario;
  if (!scenario || scenario.steps.length === 0) {
    showDockToast('Nothing was recorded. Click Rec, then do your demo in Odoo.');
    return;
  }
  showDockToast(`Saved “${scenario.title}” with ${scenario.steps.length} steps.`, [
    { label: '▶ Replay now', onClick: () => void startCoach(scenario.id) },
    { label: 'Edit steps', onClick: () => void chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL', timestamp: Date.now() }) }
  ]);
}

/** First visit to this Odoo instance: say hello and offer to stay off it. */
async function greetIfNewSite(unmountDock: () => void): Promise<boolean> {
  const db = document.querySelector('meta[name="database"]')?.getAttribute('content') ?? undefined;
  if (!(await markSiteSeen(location.origin, db))) return false;
  showDockToast(`Workbench is ready on ${location.host}. Click ⚙ for demos, performance checks and timesheets.`, [
    { label: 'Open panel', onClick: () => void chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL', timestamp: Date.now() }) },
    {
      label: 'Not on this site',
      onClick: () => {
        void setSiteDisabled(location.origin, true);
        unmountDock();
      }
    }
  ]);
  return true;
}

/** Several tabs on this instance: offer to keep them in one tab group. */
async function offerTabGroup(): Promise<void> {
  const check = (await chrome.runtime.sendMessage({ type: 'OWB_GROUP_CHECK' })) as { offer?: { title: string; count: number } } | undefined;
  const offer = check?.offer;
  if (!offer) return;
  const answer = (type: string, extra: Record<string, unknown> = {}) => void chrome.runtime.sendMessage({ type, ...extra }).catch(() => undefined);
  showDockToast(`You have ${offer.count} tabs open on ${location.host}. Group them as “${offer.title}” to keep them together?`, [
    { label: 'Group tabs', onClick: () => answer('OWB_GROUP_APPLY') },
    { label: 'Not now', onClick: () => answer('OWB_GROUP_DECLINE', { never: false }) },
    { label: 'Never for this site', onClick: () => answer('OWB_GROUP_DECLINE', { never: true }) }
  ]);
}

let initialized = false;

function init(): void {
  if (initialized) return;
  initialized = true;
  chrome.runtime.sendMessage(collectContext());
  attachListeners();
  const unmountDock = mountFloatingDock({
    onRecord: () => void toggleDemoRecording(),
    onDebug: () => {
      void sendDebugToggle();
    },
    onDevMode: (mode) => {
      const url = new URL(window.location.href);
      if (mode) url.searchParams.set('debug', mode);
      else url.searchParams.delete('debug');
      window.location.href = url.toString();
    },
    currentDevMode: () => new URL(window.location.href).searchParams.get('debug') ?? '',
    onOpen: () => {
      chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL', timestamp: Date.now() });
    },
    onTimer: () => toggleMicroLogTimer().catch(() => false),
    onInspect: () => setFieldInspector(!isFieldInspectorOn())
  });
  void greetIfNewSite(unmountDock)
    .then((greeted) => (greeted ? undefined : offerTabGroup()))
    .catch(() => undefined);
  onFieldInspectorChange((on) => setDockInspector(on));
  onRecorderCount((count) => setDockRecording(count));
  // Resume a recording or a guided replay that survived a page reload.
  void chrome.runtime
    .sendMessage({ type: 'DEMO_RECORDING_STATUS', timestamp: Date.now() })
    .then((status: { recording?: boolean; steps?: number }) => {
      if (status?.recording) {
        setDemoRecording(true);
        setDockRecording(status.steps ?? 0);
      }
    })
    .catch(() => undefined);
  void resumeCoach();
  void chrome.runtime
    .sendMessage({ type: 'MICROLOG_STATE', timestamp: Date.now() })
    .then((state: { timer?: { active?: boolean; startedAt?: number } }) => {
      if (state?.timer?.active) setDockTimer(state.timer.startedAt);
    })
    .catch(() => undefined);
}

/** Only activate on real Odoo pages; the web client may render after load. */
function initWhenOdoo(): void {
  if (isOdooPage()) return init();
  const observer = new MutationObserver(() => {
    if (!isOdooPage()) return;
    observer.disconnect();
    init();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  // Slow servers (cold Odoo.sh builds, big asset bundles) can take a while.
  window.setTimeout(() => observer.disconnect(), 60_000);
}

// The worker injects this when the detector finds Odoo; a re-detection (e.g.
// after an extension update) can inject it again: only the first copy runs.
const contentWindow = window as unknown as { __owbContentLoaded?: boolean };
if (!contentWindow.__owbContentLoaded) {
  contentWindow.__owbContentLoaded = true;
  chrome.runtime.onMessage.addListener(messageHandler);
  // run_at document_idle may fire after `load`, so don't rely on the event alone.
  if (document.readyState === 'complete') initWhenOdoo();
  else window.addEventListener('load', initWhenOdoo, { once: true });
}
