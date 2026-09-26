/**
 * Demo recorder (content script): turns what the presenter does in Odoo into
 * semantic steps and streams them to the worker.
 */
import { describeClick, describeFill, readBreadcrumb, readViewType, type StepDraft } from '@/modules/demo/semanticSteps';

let recording = false;
let installed = false;
let lastUrl = location.href;
let onCountChange: ((count: number) => void) | undefined;

function modelFromUrl(): string | undefined {
  return new URLSearchParams(location.hash.replace(/^#/, '')).get('model') ?? undefined;
}

function send(step: StepDraft): void {
  const message = {
    type: 'STEP_CAPTURED',
    timestamp: Date.now(),
    ...step,
    model: step.model ?? modelFromUrl(),
    viewType: step.viewType ?? readViewType(),
    breadcrumb: step.breadcrumb ?? readBreadcrumb()
  };
  void chrome.runtime
    .sendMessage(message)
    .then((response: { steps?: number } | undefined) => {
      if (typeof response?.steps === 'number') onCountChange?.(response.steps);
    })
    .catch(() => undefined);
}

function screenStep(title: (crumb: string) => string, hint: string): void {
  // Give Odoo a moment to render the new breadcrumb.
  window.setTimeout(() => {
    const home = Boolean(document.querySelector('.o_home_menu, .o_apps, body.o_home_menu_background'));
    const crumb = readBreadcrumb() ?? (home ? 'the apps home screen' : document.title);
    send({ kind: 'navigate', title: title(crumb), hint, url: location.href });
  }, 600);
}

function install(): void {
  if (installed) return;
  installed = true;

  document.addEventListener(
    'click',
    (event) => {
      if (!recording || !(event.target instanceof Element)) return;
      const step = describeClick(event.target);
      if (step) send(step);
    },
    true
  );

  document.addEventListener(
    'change',
    (event) => {
      if (!recording || !(event.target instanceof Element)) return;
      const step = describeFill(event.target);
      if (step) send(step);
    },
    true
  );

  document.addEventListener(
    'keydown',
    (event) => {
      if (!recording || event.key !== 'Enter' || !(event.target instanceof Element)) return;
      if (!event.target.closest('.o_searchview')) return;
      const step = describeFill(event.target);
      if (step) send(step);
    },
    true
  );

  // Odoo navigates client-side: watch the URL for screen changes.
  window.setInterval(() => {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    if (recording) screenStep((crumb) => `Go to ${crumb}`, 'Use the menu or breadcrumb to get to this screen.');
  }, 700);
}

export function onRecorderCount(listener: (count: number) => void): void {
  onCountChange = listener;
}

export function isRecordingDemo(): boolean {
  return recording;
}

/** Start/stop capturing; starting records where the demo begins. */
export function setDemoRecording(on: boolean, { announceStart = false } = {}): void {
  install();
  if (on === recording) return;
  recording = on;
  lastUrl = location.href;
  if (on && announceStart) {
    screenStep((crumb) => `Start on ${crumb}`, 'Open this screen before you begin the demo.');
  }
}
