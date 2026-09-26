/**
 * Field inspector (free): hover any Odoo field, column or button to see its
 * technical name; click copies it. Works without Odoo developer mode and never
 * touches the record: clicks are swallowed while the inspector is on.
 */

export type InspectTarget = { kind: 'field' | 'column' | 'button' | 'label'; name: string; detail?: string };

const TARGET_SELECTOR = [
  '.o_field_widget[name]',
  'div[name].o_field_widget',
  'td.o_data_cell[name]',
  'th[data-name]',
  'button[name][type]',
  'label.o_form_label[for]'
].join(',');

/** Resolve the Odoo technical target under an element, if any. */
export function describeTarget(element: Element | null): InspectTarget | undefined {
  const target = element?.closest(TARGET_SELECTOR);
  if (!target) return undefined;

  if (target.matches('th[data-name]')) return { kind: 'column', name: target.getAttribute('data-name')! };

  if (target.matches('button[name][type]')) {
    const type = target.getAttribute('type');
    return { kind: 'button', name: target.getAttribute('name')!, detail: type === 'object' ? 'Python method' : type === 'action' ? 'Action' : type ?? undefined };
  }

  if (target.matches('label.o_form_label[for]')) {
    // Odoo 17+ suffixes label targets with "_<n>"; strip it back to the field name.
    const name = target.getAttribute('for')!.replace(/_\d+$/, '');
    return { kind: 'label', name };
  }

  const name = target.getAttribute('name')!;
  const widget = [...target.classList].find((cls) => cls.startsWith('o_field_') && cls !== 'o_field_widget' && cls !== 'o_field_cell');
  return { kind: target.matches('td') ? 'column' : 'field', name, detail: widget?.replace('o_field_', 'widget: ') };
}

let active = false;
let host: HTMLElement | undefined;
let tip: HTMLDivElement | undefined;
let outline: HTMLDivElement | undefined;
let current: InspectTarget | undefined;
let onChange: ((on: boolean) => void) | undefined;

function ensureOverlay(): void {
  if (host) return;
  host = document.createElement('odoo-workbench-inspector');
  host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    .outline{position:fixed;border:2px solid #b07aa1;background:#714b6714;border-radius:4px;transition:all .06s;display:none}
    .tip{position:fixed;max-width:360px;padding:6px 10px;border-radius:8px;background:#1e1b2e;color:#fff;font:600 12px ui-monospace,Menlo,monospace;box-shadow:0 6px 20px #0006;display:none;white-space:nowrap}
    .tip small{display:block;font:500 11px system-ui;color:#c9bfd6;margin-top:2px}
    .banner{position:fixed;top:10px;left:50%;transform:translateX(-50%);padding:6px 14px;border-radius:999px;background:#714b67;color:#fff;font:600 12px system-ui;box-shadow:0 4px 14px #0005}`;
  outline = document.createElement('div');
  outline.className = 'outline';
  tip = document.createElement('div');
  tip.className = 'tip';
  const banner = document.createElement('div');
  banner.className = 'banner';
  banner.textContent = '🔍 Field inspector: hover to see names · click to copy · Esc to exit';
  shadow.append(style, outline, tip, banner);
  document.documentElement.append(host);
}

function show(target: Element, info: InspectTarget, x: number, y: number): void {
  if (!outline || !tip) return;
  const rect = target.getBoundingClientRect();
  Object.assign(outline.style, { display: 'block', left: `${rect.left - 2}px`, top: `${rect.top - 2}px`, width: `${rect.width + 4}px`, height: `${rect.height + 4}px` });
  tip.innerHTML = '';
  tip.append(info.name);
  const small = document.createElement('small');
  small.textContent = `${info.kind}${info.detail ? ` · ${info.detail}` : ''} · click to copy`;
  tip.append(small);
  tip.style.display = 'block';
  const left = Math.min(x + 14, window.innerWidth - tip.offsetWidth - 8);
  const top = y + 18 + tip.offsetHeight > window.innerHeight ? y - tip.offsetHeight - 10 : y + 18;
  Object.assign(tip.style, { left: `${Math.max(8, left)}px`, top: `${top}px` });
}

function hide(): void {
  if (outline) outline.style.display = 'none';
  if (tip) tip.style.display = 'none';
}

const onMove = (event: MouseEvent) => {
  const element = event.target as Element | null;
  const info = describeTarget(element);
  current = info;
  if (!info || !element) return hide();
  show(element.closest(TARGET_SELECTOR)!, info, event.clientX, event.clientY);
};

const onClick = (event: MouseEvent) => {
  if (!current) return;
  event.preventDefault();
  event.stopPropagation();
  const copied = current.name;
  void navigator.clipboard.writeText(copied).then(
    () => tip && (tip.firstChild!.textContent = `✓ Copied ${copied}`),
    () => undefined
  );
};

const onKey = (event: KeyboardEvent) => {
  if (event.key === 'Escape') setFieldInspector(false);
};

export function isFieldInspectorOn(): boolean {
  return active;
}

export function onFieldInspectorChange(listener: (on: boolean) => void): void {
  onChange = listener;
}

export function setFieldInspector(on: boolean): void {
  if (on === active) return;
  active = on;
  if (on) {
    ensureOverlay();
    host!.style.display = '';
    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
  } else {
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    hide();
    if (host) host.style.display = 'none';
    current = undefined;
  }
  onChange?.(on);
}
