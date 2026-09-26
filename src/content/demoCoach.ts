/**
 * Guided replay coach: an in-page card that tells the presenter what to do
 * next, spotlights the exact element, advances automatically when the step is
 * done, and can perform the step on request ("Do it for me").
 */
import type { DemoStep } from '@/modules/demo/demoEngine';
import { defaultSay, resolveTarget } from '@/modules/demo/semanticSteps';

type Scenario = { id: string; title: string; steps: DemoStep[] };
/** `owner` is the tab instance running the coach; `pending` marks a fresh import any tab may claim. */
type ReplayState = { scenarioId: string; index: number; owner?: string; pending?: boolean };

/** Identifies this tab's coach so only one tab drives a replay. */
const TAB_TOKEN = crypto.randomUUID();

const REPLAY_KEY = 'owb.demo.replay';
const SCENARIOS_KEY = 'owb.demo.scenarios';

/** Compare two Odoo URLs by screen: path + action/model/id/view, ignoring debug & noise. */
export function sameScreen(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const key = (raw: string) => {
    const url = new URL(raw, location.origin);
    const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
    // The apps home screen appears as "#action=menu" or with no action at all.
    const action = hash.get('action') === 'menu' ? '' : hash.get('action') ?? '';
    const keep = [`action=${action}`, ...['model', 'id', 'view_type'].map((name) => `${name}=${hash.get(name) ?? ''}`)].join('&');
    return `${url.pathname.replace(/\/$/, '')}#${keep}`;
  };
  try {
    return key(a) === key(b);
  } catch {
    return false;
  }
}

const STYLE = `
:host{all:initial}
.spot{position:fixed;border-radius:8px;box-shadow:0 0 0 3px #f59e0b,0 0 0 9999px rgba(15,10,25,.28);transition:all .18s ease;pointer-events:none;display:none;z-index:1}
.spot.pulse{animation:ring 1.4s ease-out infinite}
@keyframes ring{0%{box-shadow:0 0 0 3px #f59e0b,0 0 0 3px #f59e0b88,0 0 0 9999px rgba(15,10,25,.28)}100%{box-shadow:0 0 0 3px #f59e0b,0 0 0 16px #f59e0b00,0 0 0 9999px rgba(15,10,25,.28)}}
.card{position:fixed;left:50%;bottom:78px;transform:translateX(-50%);width:min(460px,calc(100vw - 32px));background:#1e1b2e;color:#f4f1f8;border-radius:16px;box-shadow:0 18px 50px #0008;font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;z-index:2;overflow:hidden}
.card.top{bottom:auto;top:70px}
.bar{height:4px;background:#2d2840}.bar i{display:block;height:100%;background:linear-gradient(90deg,#b07aa1,#f59e0b);transition:width .25s}
.body{padding:14px 16px 12px}
.meta{display:flex;justify-content:space-between;align-items:center;font:600 11px system-ui;color:#a99fbb;text-transform:uppercase;letter-spacing:.08em}
.meta button{background:none;border:0;color:#a99fbb;font-size:16px;cursor:pointer;padding:0 2px}
h3{margin:6px 0 2px;font:700 17px/1.3 system-ui;color:#fff}
.hint{color:#cfc6dc;font-size:13px}
.say{margin-top:8px;padding:8px 10px;border-radius:10px;background:#2a2539;color:#e9dcf2;font-size:13px}
.say b{color:#f6c3e6;font-weight:600}
.warn{margin-top:8px;padding:8px 10px;border-radius:10px;background:#3b2a12;color:#fcd9a5;font-size:12.5px}
.actions{display:flex;gap:8px;margin-top:12px}
.actions button{flex:none;border:0;border-radius:10px;padding:8px 12px;font:600 13px system-ui;cursor:pointer;background:#2d2840;color:#e6e0ee}
.actions button.primary{flex:1;background:#714b67;color:#fff}
.actions button.primary:hover{background:#875a7b}
.actions button:disabled{opacity:.4;cursor:default}
.done{text-align:center;padding:10px 0 4px}.done div{font-size:34px}
`;

let host: HTMLElement | undefined;
let card: HTMLDivElement | undefined;
let spot: HTMLDivElement | undefined;
let scenario: Scenario | undefined;
let index = 0;
let target: HTMLElement | undefined;
let loop: number | undefined;
let lastAdvance = 0;

async function loadState(): Promise<{ state?: ReplayState; scenario?: Scenario }> {
  const stored = await chrome.storage.local.get([REPLAY_KEY, SCENARIOS_KEY]);
  const state = stored[REPLAY_KEY] as ReplayState | undefined;
  const scenarios = (stored[SCENARIOS_KEY] as Scenario[] | undefined) ?? [];
  return { state, scenario: state ? scenarios.find((item) => item.id === state.scenarioId) : undefined };
}

function persist(): void {
  if (!scenario) return;
  const state: ReplayState = { scenarioId: scenario.id, index, owner: TAB_TOKEN };
  void chrome.storage.local.set({ [REPLAY_KEY]: state }).catch(() => undefined);
}

// Another tab took over (or the replay ended elsewhere): stand down here.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !(REPLAY_KEY in changes) || !scenario) return;
  const next = changes[REPLAY_KEY].newValue as ReplayState | undefined;
  if (!next || next.owner !== TAB_TOKEN) hideCoach();
});

function ensureUi(): void {
  if (host) return;
  host = document.createElement('odoo-workbench-coach');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483645;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = STYLE;
  spot = document.createElement('div');
  spot.className = 'spot pulse';
  card = document.createElement('div');
  card.className = 'card';
  card.style.pointerEvents = 'auto';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Demo coach');
  shadow.append(style, spot, card);
  document.documentElement.append(host);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, children: Array<Node | string> = []): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/**
 * A step is already satisfied when it only leads to a screen we're on now:
 * "Start on X" / "Go to X", or opening a menu whose result screen is showing.
 * Field edits and buttons always need the presenter.
 */
function stepIsDone(step: DemoStep): boolean {
  if (!step.url || !sameScreen(step.url, location.href)) return false;
  return step.kind === 'navigate' || step.kind === 'menu';
}

function render(): void {
  if (!card || !scenario) return;
  const total = scenario.steps.length;
  card.replaceChildren();
  const bar = el('div', { className: 'bar' }, [el('i')]);
  (bar.firstChild as HTMLElement).style.width = `${Math.round((Math.min(index, total) / Math.max(1, total)) * 100)}%`;
  const close = el('button', { title: 'End demo', textContent: '✕', onclick: () => stopCoach() });
  close.setAttribute('aria-label', 'End demo');

  if (index >= total) {
    card.append(
      bar,
      el('div', { className: 'body' }, [
        el('div', { className: 'meta' }, [el('span', { textContent: scenario.title }), close]),
        el('div', { className: 'done' }, [el('div', { textContent: '🎉' }), el('h3', { textContent: 'Demo complete' }), el('div', { className: 'hint', textContent: `${total} steps, nicely done.` })]),
        el('div', { className: 'actions' }, [
          el('button', { textContent: '↺ Run again', onclick: () => go(0) }),
          el('button', { className: 'primary', textContent: 'Finish', onclick: () => stopCoach() })
        ])
      ])
    );
    placeSpot(undefined);
    return;
  }

  const step = scenario.steps[index];
  target = resolveTarget(step);
  const say = step.say ?? defaultSay(step);
  const missing = !target && step.kind !== 'navigate';

  const body = el('div', { className: 'body' }, [
    el('div', { className: 'meta' }, [el('span', { textContent: `${scenario.title} · Step ${index + 1} of ${total}` }), close]),
    el('h3', { textContent: step.title ?? step.label ?? 'Next step' })
  ]);
  if (step.hint) body.append(el('div', { className: 'hint', textContent: step.hint }));
  if (say) body.append(el('div', { className: 'say' }, [el('b', { textContent: '💬 Say: ' }), say]));
  if (missing) {
    body.append(
      el('div', {
        className: 'warn',
        textContent: step.breadcrumb
          ? `Can't see it on this screen. It was on “${step.breadcrumb}”. Go there, or skip this step.`
          : "Can't see it on this screen yet. Open the right screen, or skip this step."
      })
    );
  }

  const canDo = step.kind === 'navigate' ? Boolean(step.url) : Boolean(target);
  body.append(
    el('div', { className: 'actions' }, [
      el('button', { textContent: '◀', title: 'Previous step', disabled: index === 0, onclick: () => go(index - 1) }),
      el('button', { className: 'primary', textContent: canDo ? 'Do it for me ▶' : 'Next ▶', onclick: () => void (canDo ? perform(step) : go(index + 1)) }),
      el('button', { textContent: 'Skip', title: 'Skip this step', onclick: () => go(index + 1) })
    ])
  );
  card.append(bar, body);
  placeSpot(target);
}

function placeSpot(element: HTMLElement | undefined): void {
  if (!spot || !card) return;
  if (!element || !element.isConnected) {
    spot.style.display = 'none';
    card.classList.remove('top');
    return;
  }
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) {
    spot.style.display = 'none';
    return;
  }
  Object.assign(spot.style, { display: 'block', left: `${rect.left - 5}px`, top: `${rect.top - 5}px`, width: `${rect.width + 10}px`, height: `${rect.height + 10}px` });
  // Keep the card out of the way of the highlighted element.
  card.classList.toggle('top', rect.bottom > window.innerHeight - 240);
}

function go(next: number): void {
  if (!scenario) return;
  index = Math.max(0, Math.min(next, scenario.steps.length));
  lastAdvance = Date.now();
  persist();
  render();
  target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function advance(): void {
  if (Date.now() - lastAdvance < 500) return;
  window.setTimeout(() => go(index + 1), 350);
  lastAdvance = Date.now();
}

async function waitFor<T>(probe: () => T | undefined, timeout = 2500): Promise<T | undefined> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const found = probe();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return undefined;
}

function setNativeValue(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** "Do it for me": perform the step the way a user would. */
async function perform(step: DemoStep): Promise<void> {
  if (step.kind === 'navigate' && step.url) {
    if (sameScreen(step.url, location.href)) return advance();
    location.href = step.url;
    return;
  }
  const element = target ?? resolveTarget(step);
  if (!element) return;

  if ((step.kind === 'fill' || step.kind === 'search') && step.value && (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
    element.focus();
    if (element instanceof HTMLInputElement && element.type === 'checkbox') {
      if (element.checked !== (step.value === 'checked')) element.click();
    } else {
      setNativeValue(element, step.value);
      const field = element.closest('.o_field_many2one, .o_field_many2many_tags');
      if (field) {
        const wanted = step.value.toLowerCase();
        const option = await waitFor(() =>
          [...document.querySelectorAll<HTMLElement>('.o-autocomplete--dropdown-item')].find((node) => (node.textContent ?? '').toLowerCase().includes(wanted))
        );
        option?.querySelector<HTMLElement>('a')?.click() ?? option?.click();
      } else if (step.kind === 'search') {
        element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      } else {
        element.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    return advance();
  }
  if (element instanceof HTMLSelectElement && step.value) {
    const option = [...element.options].find((item) => item.textContent?.trim() === step.value);
    if (option) {
      element.value = option.value;
      element.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return advance();
  }
  element.click();
  advance();
}

// Auto-advance when the presenter does the step themselves.
const onClick = (event: MouseEvent) => {
  if (!scenario || !target || !(event.target instanceof Node)) return;
  const step = scenario.steps[index];
  if (!step || step.kind === 'fill' || step.kind === 'search') return;
  if (target.contains(event.target) || (event.target instanceof Element && event.target.closest('*') === target)) advance();
};
const onChange = (event: Event) => {
  if (!scenario || !target || !(event.target instanceof Node)) return;
  const step = scenario.steps[index];
  if (step?.kind === 'fill' && (target.contains(event.target) || target === event.target)) advance();
};
const onPick = (event: MouseEvent) => {
  // Many2one values are chosen from a dropdown outside the field.
  const step = scenario?.steps[index];
  if (step?.kind === 'fill' && event.target instanceof Element && event.target.closest('.o-autocomplete--dropdown-item')) advance();
};

function tick(): void {
  if (!scenario) return;
  const step = scenario.steps[index];
  if (!step) return;
  if (stepIsDone(step) && Date.now() - lastAdvance > 800) {
    advance();
    return;
  }
  // Odoo re-renders constantly: re-resolve and follow the element.
  const fresh = resolveTarget(step);
  if (fresh !== target) {
    target = fresh;
    render();
  } else {
    placeSpot(target);
  }
}

export async function startCoach(scenarioId: string, from = 0): Promise<boolean> {
  const stored = await chrome.storage.local.get(SCENARIOS_KEY);
  const found = ((stored[SCENARIOS_KEY] as Scenario[] | undefined) ?? []).find((item) => item.id === scenarioId);
  if (!found || found.steps.length === 0) return false;
  scenario = found;
  ensureUi();
  host!.style.display = '';
  document.addEventListener('click', onClick, true);
  document.addEventListener('click', onPick, true);
  document.addEventListener('change', onChange, true);
  window.clearInterval(loop);
  loop = window.setInterval(tick, 400);
  try {
    sessionStorage.setItem('owb.coach.owner', TAB_TOKEN);
  } catch {
    /* storage blocked */
  }
  go(from);
  return true;
}

/** Hide this tab's coach without touching the shared replay state. */
function hideCoach(): void {
  scenario = undefined;
  target = undefined;
  window.clearInterval(loop);
  document.removeEventListener('click', onClick, true);
  document.removeEventListener('click', onPick, true);
  document.removeEventListener('change', onChange, true);
  if (host) host.style.display = 'none';
}

export function stopCoach(): void {
  scenario = undefined;
  target = undefined;
  window.clearInterval(loop);
  document.removeEventListener('click', onClick, true);
  document.removeEventListener('click', onPick, true);
  document.removeEventListener('change', onChange, true);
  if (host) host.style.display = 'none';
  void chrome.storage.local.remove(REPLAY_KEY).catch(() => undefined);
}

export function isCoaching(): boolean {
  return Boolean(scenario);
}

/** Continue a replay after a full page reload (e.g. a "Do it for me" navigation). */
export async function resumeCoach(): Promise<void> {
  const { state, scenario: found } = await loadState().catch(() => ({ state: undefined, scenario: undefined }));
  if (!state || !found) return;
  // Resume only a fresh import (first tab to load claims it) or our own replay
  // after a reload in the same tab (sessionStorage survives reloads, not tabs).
  const mine = sessionStorage.getItem('owb.coach.owner') === state.owner;
  if (!state.pending && !mine) return;
  await startCoach(found.id, state.index);
}
