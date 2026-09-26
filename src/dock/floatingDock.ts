export type DockCallbacks = {
  onRecord: () => void;
  onOpen: () => void;
  onDebug: () => void;
  /** Toggle the MicroLog timer; resolves to the new running state. */
  onTimer?: () => Promise<boolean>;
  /** Toggle the field inspector. */
  onInspect?: () => void;
  /** Reload the page in Odoo developer mode ('' = off, '1', 'assets'). */
  onDevMode?: (mode: '' | '1' | 'assets') => void;
  currentDevMode?: () => string;
};

export type ToastAction = { label: string; onClick: () => void };

type DockPrefs = { collapsed: boolean; side: 'left' | 'right'; bottom: number; hidden?: boolean; seenHint?: boolean };

const DEFAULT_PREFS: DockPrefs = { collapsed: true, side: 'right', bottom: 20 };
const prefsKey = () => `owb.dock.${location.origin}`;

async function readPrefs(): Promise<DockPrefs> {
  try {
    const result = await chrome.storage.local.get(prefsKey());
    return { ...DEFAULT_PREFS, ...(result[prefsKey()] as Partial<DockPrefs> | undefined) };
  } catch {
    return DEFAULT_PREFS;
  }
}

function writePrefs(prefs: DockPrefs): void {
  try {
    void chrome.storage.local.set({ [prefsKey()]: prefs });
  } catch {
    /* extension context invalidated after an update; ignore */
  }
}

/**
 * Odoo backend web client markers visible from the content-script world.
 * Asset URLs alone are not enough: /web/login and website pages load them too.
 */
export function isOdooPage(doc: Document = document): boolean {
  return Boolean(doc.querySelector('.o_web_client, .o_action_manager, .o_main_navbar'));
}

const STYLE = `
:host{all:initial}
.dock{display:flex;align-items:center;gap:6px;font:600 13px system-ui,sans-serif;user-select:none}
.dock.left{flex-direction:row-reverse}
button{border:0;border-radius:999px;background:#714b67;color:#fff;padding:10px 14px;font:inherit;box-shadow:0 4px 18px #0004;cursor:pointer;transition:transform .12s,background .12s}
button:hover{transform:translateY(-1px)}
button:focus-visible{outline:3px solid #f6c3e6;outline-offset:2px}
.nugget{width:44px;height:44px;padding:0;display:grid;place-items:center;font-size:18px;cursor:grab;position:relative}
.nugget:active{cursor:grabbing}
.badge{position:absolute;top:-6px;right:-6px;min-width:18px;padding:1px 5px;border-radius:999px;background:#16a34a;color:#fff;font:700 10px system-ui;box-shadow:0 1px 4px #0005}
.badge[hidden]{display:none}
.actions{display:flex;gap:6px}
.dock.collapsed .actions{display:none}
.debug{background:#0e7490}.debug.active{background:#b45309}
.timer.active{background:#15803d}
.rec{background:#9f1239}
.inspect.active{background:#b45309}
.rec.active{background:#dc2626;animation:blink 1.2s ease-in-out infinite}
@keyframes blink{50%{background:#991b1b}}
.menu{position:absolute;bottom:56px;right:0;min-width:250px;padding:6px;border-radius:14px;background:#1e1b2e;box-shadow:0 12px 32px #0007;display:none}
.dock.left .menu{right:auto;left:0}
.menu.open{display:block}
.menu h4{margin:6px 10px 4px;font:700 11px system-ui;letter-spacing:.08em;text-transform:uppercase;color:#a99fbb}
.menu button{display:flex;justify-content:space-between;align-items:center;width:100%;margin:0;padding:9px 10px;border-radius:9px;background:none;box-shadow:none;font:500 13px system-ui;text-align:left}
.menu button:hover{background:#2d2840;transform:none}
.menu button .check{color:#4ade80;font-weight:700}
.menu hr{border:0;border-top:1px solid #2d2840;margin:6px 4px}
.toast{position:absolute;bottom:56px;right:0;width:280px;padding:12px;border-radius:14px;background:#1e1b2e;color:#f4f1f8;font:500 13px/1.45 system-ui;box-shadow:0 12px 32px #0007}
.dock.left .toast{right:auto;left:0}
.toast .row{display:flex;gap:6px;margin-top:10px;flex-wrap:wrap}
.toast .row button{padding:7px 11px;font-size:12px;box-shadow:none}
.toast .row button + button{background:#2d2840}
.nugget.pulse{animation:pulse 1.6s ease-out 4}
@keyframes pulse{0%{box-shadow:0 0 0 0 #b07aa1cc}100%{box-shadow:0 0 0 18px #b07aa100}}
.hint{position:absolute;bottom:56px;right:0;width:230px;padding:10px 12px;border-radius:12px;background:#1e1b2e;color:#fff;font:500 12px/1.45 system-ui;box-shadow:0 8px 24px #0006}
.dock.left .hint{right:auto;left:0}
.hint b{display:block;font-size:13px;margin-bottom:2px}
.hint button{margin-top:8px;padding:5px 10px;font-size:12px;box-shadow:none}
`;

function formatElapsed(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}` : `${minutes}m`;
}

export function mountFloatingDock(callbacks: DockCallbacks): () => void {
  document.querySelector('odoo-workbench-dock')?.remove();
  const host = document.createElement('odoo-workbench-dock');
  host.style.cssText = 'all:initial; position:fixed; z-index:2147483647; right:20px; bottom:20px;';

  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = STYLE;

  const dock = document.createElement('div');
  dock.className = 'dock collapsed';
  dock.setAttribute('role', 'toolbar');
  dock.setAttribute('aria-label', 'Workbench for Odoo');

  const nugget = document.createElement('button');
  nugget.className = 'nugget';
  nugget.textContent = '⚙';
  nugget.title = 'Workbench: click to expand, drag to move';
  nugget.setAttribute('aria-label', 'Toggle Workbench dock');
  nugget.setAttribute('aria-expanded', 'false');
  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.hidden = true;
  nugget.append(badge);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const makeButton = (label: string, title: string, className: string, onClick: () => void) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.title = title;
    button.setAttribute('aria-label', title);
    if (className) button.className = className;
    button.onclick = onClick;
    actions.append(button);
    return button;
  };

  makeButton('☰ Panel', 'Open the Workbench side panel', '', callbacks.onOpen);
  const inspect = callbacks.onInspect ? makeButton('🔍 Fields', 'Show technical field names (click a field to copy)', 'inspect', callbacks.onInspect) : undefined;
  const debug = makeButton('🐞 Debug', 'Developer mode & performance check', 'debug', () => toggleMenu());
  const rec = makeButton('● Rec', 'Record a demo: click, then do your demo in Odoo', 'rec', callbacks.onRecord);

  // Debug menu: Odoo developer mode (reloads the page) + Chrome performance check.
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  let perfActive = false;
  const renderMenu = () => {
    const mode = callbacks.currentDevMode?.() ?? '';
    const current = mode.includes('assets') ? 'assets' : mode ? '1' : '';
    menu.replaceChildren();
    const heading = (text: string) => Object.assign(document.createElement('h4'), { textContent: text });
    const item = (label: string, active: boolean, onClick: () => void) => {
      const button = document.createElement('button');
      button.setAttribute('role', 'menuitem');
      button.append(label);
      if (active) button.append(Object.assign(document.createElement('span'), { className: 'check', textContent: '✓' }));
      button.onclick = () => {
        menu.classList.remove('open');
        onClick();
      };
      menu.append(button);
    };
    menu.append(heading('Odoo developer mode'));
    item('Developer mode  (?debug=1)', current === '1', () => callbacks.onDevMode?.('1'));
    item('With assets  (?debug=assets)', current === 'assets', () => callbacks.onDevMode?.('assets'));
    item('Turn off', current === '', () => callbacks.onDevMode?.(''));
    menu.append(document.createElement('hr'), heading('Performance'));
    item(perfActive ? '■ Stop performance check' : '▶ Start performance check', false, callbacks.onDebug);
  };
  const toggleMenu = () => {
    renderMenu();
    menu.classList.toggle('open');
  };

  let timerStartedAt: number | undefined;
  const timer = callbacks.onTimer
    ? makeButton('⏱', 'Start/stop MicroLog timer', 'timer', () => {
        void callbacks.onTimer!().then((running) => setDockTimer(running ? Date.now() : undefined));
      })
    : undefined;

  dock.append(nugget, actions, menu);
  document.addEventListener('pointerdown', (event) => {
    if (!event.composedPath().includes(host)) menu.classList.remove('open');
  });
  shadow.append(style, dock);
  document.documentElement.append(host);

  let prefs = DEFAULT_PREFS;
  const apply = () => {
    host.style.display = prefs.hidden ? 'none' : '';
    host.style.left = prefs.side === 'left' ? '20px' : '';
    host.style.right = prefs.side === 'right' ? '20px' : '';
    host.style.bottom = `${prefs.bottom}px`;
    dock.classList.toggle('left', prefs.side === 'left');
    dock.classList.toggle('collapsed', prefs.collapsed);
    nugget.setAttribute('aria-expanded', String(!prefs.collapsed));
  };
  const update = (patch: Partial<DockPrefs>) => {
    prefs = { ...prefs, ...patch };
    apply();
    writePrefs(prefs);
  };
  void readPrefs().then((saved) => {
    prefs = saved;
    apply();
    if (!prefs.seenHint) showHint();
  });

  // First visit: pulse the nugget and explain it once.
  const showHint = () => {
    nugget.classList.add('pulse');
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.setAttribute('role', 'note');
    const title = document.createElement('b');
    title.textContent = 'Workbench is here 👋';
    const text = document.createElement('span');
    text.textContent = 'Click ⚙ for tools: inspect fields, debug performance, record demos, track time. Drag it anywhere.';
    const ok = document.createElement('button');
    ok.textContent = 'Got it';
    const dismiss = () => {
      hint.remove();
      nugget.classList.remove('pulse');
      update({ seenHint: true });
    };
    ok.onclick = dismiss;
    nugget.addEventListener('pointerdown', dismiss, { once: true });
    hint.append(title, text, ok);
    dock.append(hint);
  };
  // The side panel's "show dock on this site" toggle writes the same key.
  const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    const change = changes[prefsKey()];
    if (area !== 'local' || !change) return;
    prefs = { ...DEFAULT_PREFS, ...(change.newValue as Partial<DockPrefs> | undefined) };
    apply();
  };
  try {
    chrome.storage.onChanged.addListener(onStorage);
  } catch {
    /* no extension context */
  }

  // Drag the nugget; a press without movement toggles expand/collapse.
  let drag: { startX: number; startY: number; moved: boolean } | undefined;
  nugget.addEventListener('pointerdown', (event) => {
    drag = { startX: event.clientX, startY: event.clientY, moved: false };
    nugget.setPointerCapture(event.pointerId);
  });
  nugget.addEventListener('pointermove', (event) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
    drag.moved = true;
    host.style.left = `${Math.max(0, event.clientX - 22)}px`;
    host.style.right = '';
    host.style.bottom = `${Math.max(0, window.innerHeight - event.clientY - 22)}px`;
  });
  nugget.addEventListener('pointerup', (event) => {
    if (!drag) return;
    const { moved } = drag;
    drag = undefined;
    if (!moved) {
      update({ collapsed: !prefs.collapsed });
      return;
    }
    // Snap to the nearest horizontal edge and keep the dock on screen.
    const bottom = Math.min(Math.max(8, window.innerHeight - event.clientY - 22), window.innerHeight - 60);
    update({ side: event.clientX < window.innerWidth / 2 ? 'left' : 'right', bottom });
  });
  // Keyboard users toggle with Enter/Space (click fires without pointer events).
  nugget.addEventListener('click', (event) => {
    if (event.detail === 0) update({ collapsed: !prefs.collapsed });
  });
  dock.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !prefs.collapsed) {
      update({ collapsed: true });
      nugget.focus();
    }
  });

  const tick = window.setInterval(() => {
    if (timerStartedAt) badge.textContent = formatElapsed(Date.now() - timerStartedAt);
  }, 15_000);

  const setDebugActive = (active: boolean): void => {
    perfActive = active;
    debug.classList.toggle('active', active);
    debug.textContent = active ? '🐞 Checking…' : '🐞 Debug';
  };
  const setRecording = (steps: number | undefined): void => {
    const on = steps !== undefined;
    rec.classList.toggle('active', on);
    rec.textContent = on ? `■ Stop · ${steps} step${steps === 1 ? '' : 's'}` : '● Rec';
    rec.title = on ? 'Stop recording and save the demo' : 'Record a demo: click, then do your demo in Odoo';
    if (on) update({ collapsed: false });
  };
  let toast: HTMLDivElement | undefined;
  let toastTimer: number | undefined;
  const showToast = (text: string, toastActions: ToastAction[] = []): void => {
    toast?.remove();
    window.clearTimeout(toastTimer);
    toast = document.createElement('div');
    toast.className = 'toast';
    toast.setAttribute('role', 'status');
    toast.append(text);
    if (toastActions.length) {
      const row = document.createElement('div');
      row.className = 'row';
      for (const action of toastActions) {
        const button = document.createElement('button');
        button.textContent = action.label;
        button.onclick = () => {
          toast?.remove();
          action.onClick();
        };
        row.append(button);
      }
      toast.append(row);
    }
    dock.append(toast);
    toastTimer = window.setTimeout(() => toast?.remove(), toastActions.length ? 15_000 : 5_000);
  };
  const setDockTimer = (startedAt: number | undefined): void => {
    timerStartedAt = startedAt;
    badge.hidden = !startedAt;
    badge.textContent = startedAt ? formatElapsed(Date.now() - startedAt) : '';
    timer?.classList.toggle('active', Boolean(startedAt));
    if (timer) timer.textContent = startedAt ? '⏱ Stop' : '⏱';
  };
  const setHidden = (hidden: boolean): void => update({ hidden });
  const setInspectorActive = (on: boolean): void => {
    inspect?.classList.toggle('active', on);
    if (inspect) inspect.textContent = on ? '🔍 Stop' : '🔍 Fields';
  };

  Object.assign(host as unknown as Record<string, unknown>, {
    __setDebugActive: setDebugActive,
    __setTimer: setDockTimer,
    __setHidden: setHidden,
    __setInspector: setInspectorActive,
    __setRecording: setRecording,
    __toast: showToast
  });

  return () => {
    window.clearInterval(tick);
    try {
      chrome.storage.onChanged.removeListener(onStorage);
    } catch {
      /* ignore */
    }
    host.remove();
  };
}

type DockHost = {
  __setDebugActive?: (active: boolean) => void;
  __setTimer?: (startedAt: number | undefined) => void;
  __setHidden?: (hidden: boolean) => void;
  __setInspector?: (on: boolean) => void;
  __setRecording?: (steps: number | undefined) => void;
  __toast?: (text: string, actions?: ToastAction[]) => void;
};

const dockHost = () => document.querySelector('odoo-workbench-dock') as unknown as DockHost | null;

export function setDockDebugActive(active: boolean): void {
  dockHost()?.__setDebugActive?.(active);
}

export function setDockTimer(startedAt: number | undefined): void {
  dockHost()?.__setTimer?.(startedAt);
}

export function setDockHidden(hidden: boolean): void {
  dockHost()?.__setHidden?.(hidden);
}

export function setDockInspector(on: boolean): void {
  dockHost()?.__setInspector?.(on);
}

/** Recording indicator: a step count while recording, undefined when idle. */
export function setDockRecording(steps: number | undefined): void {
  dockHost()?.__setRecording?.(steps);
}

export function showDockToast(text: string, actions?: ToastAction[]): void {
  dockHost()?.__toast?.(text, actions);
}
