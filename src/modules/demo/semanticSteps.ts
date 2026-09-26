/**
 * Turns raw DOM events in the Odoo web client into presenter-friendly steps
 * ("Open Sales › Orders", "Set Customer to 'Azure Interior'") and resolves
 * them back to live elements during guided replay. Pure DOM, no chrome.*.
 */
import type { DemoStep, StepTarget } from './demoEngine';

export type StepDraft = Omit<DemoStep, 'id' | 'at'>;

const clean = (value: string | null | undefined, max = 80): string =>
  (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const quote = (value: string) => `“${value}”`;

// ---------------------------------------------------------------------------
// Screen context
// ---------------------------------------------------------------------------

export function readBreadcrumb(doc: Document = document): string | undefined {
  const items = [...doc.querySelectorAll('.o_breadcrumb .breadcrumb-item, .o_breadcrumb .o_last_breadcrumb_item, ol.breadcrumb li')]
    .map((node) => clean(node.textContent, 60))
    .filter(Boolean);
  const unique = items.filter((item, index) => items.indexOf(item) === index);
  return unique.length ? unique.join(' › ') : undefined;
}

export function readViewType(doc: Document = document): string | undefined {
  const view = doc.querySelector('.o_action_manager .o_view_controller, .o_action_manager > .o_action .o_content > div, .o_view_controller');
  const match = [...(view?.classList ?? [])].join(' ').match(/o_(form|list|kanban|calendar|pivot|graph|activity|gantt|map)_view/);
  return match?.[1];
}

/** Current app name from the navbar ("Sales"). */
export function readAppName(doc: Document = document): string | undefined {
  return clean(doc.querySelector('.o_main_navbar .o_menu_brand')?.textContent, 40) || undefined;
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

/** Human label of a form field or list column by technical name. */
export function fieldLabel(name: string, from: Element): string {
  const scope = from.closest('.modal-content, .o_form_view, .o_list_view, .o_content') ?? from.ownerDocument;
  const byFor =
    scope.querySelector(`label.o_form_label[for="${name}_0"], label.o_form_label[for="${name}"], label[for^="${name}_"]`) ??
    // Odoo 16 renders ids like "o_field_input_12": use the label in the same row.
    from.closest('.o_wrap_field, .o_cell, tr')?.querySelector('label.o_form_label, label');
  const header = scope.querySelector(`th[data-name="${name}"]`);
  const text = clean(byFor?.textContent, 50) || clean(header?.textContent, 50);
  return text.replace(/[?:]$/, '') || humanize(name);
}

export function humanize(technical: string): string {
  return technical
    .replace(/_ids?$/, '')
    .replace(/^x_studio_/, '')
    .split('_')
    .filter(Boolean)
    .map((part, index) => (index === 0 ? part[0].toUpperCase() + part.slice(1) : part))
    .join(' ');
}

function elementText(element: Element): string {
  return (
    clean(element.getAttribute('aria-label'), 60) ||
    clean(element.getAttribute('title'), 60) ||
    clean(element.textContent, 60) ||
    clean(element.getAttribute('data-tooltip'), 60)
  );
}

// ---------------------------------------------------------------------------
// Click → step
// ---------------------------------------------------------------------------

const HOOKS: Array<[string, string, string]> = [
  // [css hook, title, hint]
  ['o_list_button_add', 'Click “New”', 'Top-left of the list, next to the view title.'],
  ['o-kanban-button-new', 'Click “New”', 'Top-left, above the kanban columns.'],
  ['o_form_button_create', 'Click “New”', 'Top-left of the form.'],
  ['o_form_button_save', 'Save the record', 'The cloud/save icon next to the breadcrumb.'],
  ['o_form_button_cancel', 'Discard changes', 'The discard icon next to the breadcrumb.'],
  ['o_list_button_save', 'Save the line', 'Top-left of the list.'],
  ['o_menu_toggle', 'Open the apps menu', 'The grid icon at the top-left.'],
  ['o_pager_next', 'Go to the next record', 'The › arrow at the top-right.'],
  ['o_pager_previous', 'Go to the previous record', 'The ‹ arrow at the top-right.']
];

/** Describe a click in Odoo as a semantic step, or undefined to ignore it. */
export function describeClick(raw: Element): StepDraft | undefined {
  const element = raw.closest('a, button, [role="button"], [role="menuitem"], [role="tab"], .o_data_row, .o_kanban_record, .o_app, .dropdown-item, .o-autocomplete--dropdown-item') ?? raw;
  if (element.closest('odoo-workbench-dock, odoo-workbench-coach, odoo-workbench-inspector')) return undefined;

  // Many2one / autocomplete choice → fill of the parent field.
  const choice = raw.closest('.o-autocomplete--dropdown-item, .ui-menu-item');
  if (choice) {
    const field = document.activeElement?.closest('.o_field_widget[name]') ?? choice.closest('.o_field_widget[name]');
    const name = field?.getAttribute('name');
    const value = elementText(choice);
    if (!name || !value || /^(search more|create|create and edit)/i.test(value)) return undefined;
    const label = fieldLabel(name, field!);
    return { kind: 'fill', title: `Set ${label} to ${quote(value)}`, hint: `Type in the ${label} field and pick ${quote(value)} from the list.`, value, target: { field: name, area: 'form' } };
  }

  // Typing into fields is captured by the change listener, not as clicks.
  if (element.matches('input, textarea, select') || (raw.closest('.o_field_widget') && !element.matches('button, a'))) return undefined;

  // Apps menu tile (home screen).
  const app = element.closest('.o_app, .o_home_menu .o_app');
  if (app) {
    const name = elementText(app);
    return { kind: 'menu', title: `Open the ${name} app`, hint: 'From the apps home screen.', say: `Let's go into ${name}.`, target: { menuXmlId: app.getAttribute('data-menu-xmlid') ?? undefined, text: name, area: 'apps' } };
  }

  // Top menu sections / dropdown items.
  const menuItem = element.closest('.o_menu_sections a, .o_menu_sections button, .o_menu_sections .dropdown-item, [data-menu-xmlid]');
  if (menuItem) {
    const text = elementText(menuItem);
    const section = clean(menuItem.closest('.dropdown, .o-dropdown')?.querySelector('.dropdown-toggle, button')?.textContent, 40);
    const app = readAppName();
    // Opening a dropdown section is not a step on its own.
    if (menuItem.matches('.dropdown-toggle') || menuItem.getAttribute('aria-expanded') === 'false') return undefined;
    const path = [app, section && section !== text ? section : undefined, text].filter(Boolean).join(' › ');
    return { kind: 'menu', title: `Open ${path}`, hint: 'From the top menu bar.', say: `Now we look at ${text}.`, target: { menuXmlId: menuItem.getAttribute('data-menu-xmlid') ?? undefined, text, area: 'menu' } };
  }

  // Odoo action/method buttons.
  if (element.matches('button[name][type]')) {
    const name = element.getAttribute('name')!;
    const type = element.getAttribute('type')!;
    const text = elementText(element) || humanize(name);
    const inStatusbar = Boolean(element.closest('.o_statusbar_buttons, .o_form_statusbar'));
    return {
      kind: 'button',
      title: `Click ${quote(text)}`,
      hint: inStatusbar ? 'In the button bar at the top of the form.' : element.closest('.modal') ? 'In the dialog.' : 'On the form.',
      say: `Clicking ${text} ${type === 'object' ? 'runs the business logic right away' : 'opens the next screen'}.`,
      target: { button: name, buttonType: type, text, area: element.closest('.modal') ? 'dialog' : inStatusbar ? 'statusbar' : 'form' }
    };
  }

  // Statusbar stage change.
  const stage = element.closest('.o_statusbar_status button, .o_arrow_button');
  if (stage) {
    const text = elementText(stage);
    return { kind: 'click', title: `Move to stage ${quote(text)}`, hint: 'The stage bar at the top-right of the form.', target: { text, area: 'statusbar' } };
  }

  // Known control-panel hooks.
  for (const [hook, title, hint] of HOOKS) {
    if (element.classList.contains(hook) || element.closest(`.${hook}`)) {
      return { kind: 'click', title, hint, target: { hook, text: elementText(element) || undefined, area: 'control' } };
    }
  }

  // View switcher.
  const switcher = element.closest('.o_switch_view, .o_cp_switch_buttons button');
  if (switcher) {
    const view = [...switcher.classList].map((cls) => cls.match(/^o_(list|kanban|form|calendar|pivot|graph|map|activity|gantt)$/)?.[1]).find(Boolean);
    const label = view ? view[0].toUpperCase() + view.slice(1) : elementText(switcher);
    return { kind: 'click', title: `Switch to the ${label} view`, hint: 'View icons at the top-right.', target: { hook: view ? `o_${view}` : undefined, text: label, area: 'control' } };
  }

  // Notebook tabs.
  const tab = element.closest('.o_notebook .nav-link, [role="tab"]');
  if (tab) {
    const text = elementText(tab);
    return { kind: 'click', title: `Open the ${quote(text)} tab`, hint: 'Tabs in the lower part of the form.', target: { text, area: 'tabs' } };
  }

  // Filters / group-bys in the search panel.
  const facet = element.closest('.o_filter_menu .o_menu_item, .o_group_by_menu .o_menu_item, .o_favorite_menu .o_menu_item, .o-dropdown-item.o_menu_item');
  if (facet) {
    const text = elementText(facet);
    const kind = facet.closest('.o_group_by_menu') ? 'Group by' : 'Filter on';
    return { kind: 'filter', title: `${kind} ${quote(text)}`, hint: 'Open the search options (▾ next to the search bar).', target: { text, area: 'search' } };
  }

  // Opening a record from a list or kanban.
  const row = element.closest('.o_data_row');
  if (row) {
    const text = clean(row.querySelector('td.o_data_cell')?.textContent, 60);
    return { kind: 'open', title: text ? `Open ${quote(text)}` : 'Open a record from the list', hint: 'Click the row in the list.', target: { text: text || undefined, area: 'list' } };
  }
  const card = element.closest('.o_kanban_record');
  if (card) {
    const text = clean(card.querySelector('.o_kanban_record_title, strong, span')?.textContent, 60);
    return { kind: 'open', title: text ? `Open the ${quote(text)} card` : 'Open a card', hint: 'Click the card in the kanban view.', target: { text: text || undefined, area: 'kanban' } };
  }

  // Breadcrumb navigation.
  const crumb = element.closest('.o_breadcrumb a, .breadcrumb-item a');
  if (crumb) {
    const text = elementText(crumb);
    return { kind: 'click', title: `Go back to ${quote(text)}`, hint: 'The breadcrumb at the top-left.', target: { text, area: 'breadcrumb' } };
  }

  // Any other labelled button or link.
  if (element.matches('button, a, [role="button"], [role="menuitem"], .dropdown-item')) {
    const text = elementText(element);
    if (!text) return undefined;
    return { kind: 'click', title: `Click ${quote(text)}`, target: { text, area: element.closest('.modal') ? 'dialog' : 'page' } };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Field change → step
// ---------------------------------------------------------------------------

export function describeFill(input: Element): StepDraft | undefined {
  if (input.closest('odoo-workbench-dock, odoo-workbench-coach')) return undefined;
  if (input.closest('.o_searchview, .o_searchview_input_container')) {
    const value = clean((input as HTMLInputElement).value, 80);
    if (!value) return undefined;
    return { kind: 'search', title: `Search for ${quote(value)}`, hint: 'Type in the search bar at the top and press Enter.', value, target: { area: 'search' } };
  }
  const field = input.closest('.o_field_widget[name], td.o_data_cell[name]');
  const name = field?.getAttribute('name');
  if (!field || !name) return undefined;
  // Many2one text is recorded when the user picks a value from the dropdown.
  if (field.matches('.o_field_many2one, .o_field_many2many_tags') && input.matches('input[type="text"], input:not([type])')) return undefined;

  const element = input as HTMLInputElement;
  const label = fieldLabel(name, field);
  let value: string;
  if (element.type === 'checkbox') value = element.checked ? 'checked' : 'unchecked';
  else if (element instanceof HTMLSelectElement) value = clean(element.selectedOptions[0]?.textContent, 80);
  else value = clean(element.value, 120);
  if (!value) return undefined;

  const checkbox = element.type === 'checkbox';
  return {
    kind: 'fill',
    title: checkbox ? `${value === 'checked' ? 'Tick' : 'Untick'} ${label}` : `Set ${label} to ${quote(value)}`,
    hint: field.matches('td') ? 'In the list line.' : `The ${label} field on the form.`,
    value,
    target: { field: name, area: field.matches('td') ? 'list' : 'form' }
  };
}

// ---------------------------------------------------------------------------
// Replay: find the live element for a step
// ---------------------------------------------------------------------------

const visible = (element: Element | null | undefined): element is HTMLElement => {
  if (!element || element.closest('[hidden], .d-none, .o_invisible_modifier')) return false;
  const html = element as HTMLElement;
  if (html.offsetParent !== null || html.getClientRects().length > 0) return true;
  // jsdom has no layout engine; treat unhidden elements as visible there.
  return /jsdom/i.test(element.ownerDocument.defaultView?.navigator.userAgent ?? '');
};

function byText(selector: string, text: string | undefined, doc: Document): HTMLElement | undefined {
  if (!text) return undefined;
  const wanted = text.toLowerCase();
  const nodes = [...doc.querySelectorAll<HTMLElement>(selector)];
  return nodes.find((node) => visible(node) && clean(node.textContent, 200).toLowerCase() === wanted) ?? nodes.find((node) => visible(node) && clean(node.textContent, 200).toLowerCase().includes(wanted));
}

/** Escape a value for use inside a double-quoted attribute selector. */
const attr = (value: string) => value.replace(/["\\]/g, '\\$&');

/** Find the element a step refers to on the current screen. */
export function resolveTarget(step: Pick<DemoStep, 'kind' | 'target'>, doc: Document = document): HTMLElement | undefined {
  const target: StepTarget = step.target ?? {};
  const q = <T extends Element = HTMLElement>(selector: string) => [...doc.querySelectorAll<HTMLElement>(selector)].find(visible) as T | undefined;

  if (target.button) {
    const esc = attr(target.button);
    return q(`.modal button[name="${esc}"]`) ?? q(`button[name="${esc}"]`);
  }
  if (target.field) {
    const esc = attr(target.field);
    const field = q(`.modal .o_field_widget[name="${esc}"]`) ?? q(`.o_field_widget[name="${esc}"]`) ?? q(`td.o_data_cell[name="${esc}"]`);
    return (field?.querySelector<HTMLElement>('input, textarea, select') ?? field) || undefined;
  }
  if (target.menuXmlId) {
    const byXml = q(`[data-menu-xmlid="${attr(target.menuXmlId)}"]`);
    if (byXml) return byXml;
  }
  if (target.hook && /^[\w-]+$/.test(target.hook)) {
    const hooked = q(`.${target.hook}`);
    if (hooked) return hooked;
  }
  switch (target.area) {
    case 'apps':
      return byText('.o_app', target.text, doc) ?? q('.o_menu_toggle');
    case 'menu':
      return byText('.o_menu_sections a, .o_menu_sections button, .o_menu_sections .dropdown-item', target.text, doc);
    case 'statusbar':
      return byText('.o_statusbar_status button, .o_statusbar_buttons button', target.text, doc);
    case 'tabs':
      return byText('.o_notebook .nav-link, [role="tab"]', target.text, doc);
    case 'search':
      return step.kind === 'search' ? q('.o_searchview_input') : byText('.o_menu_item, .o-dropdown-item', target.text, doc) ?? q('.o_searchview_dropdown_toggler, .o_searchview .dropdown-toggle');
    case 'list':
      return byText('.o_data_row td.o_data_cell', target.text, doc) ?? q('.o_data_row');
    case 'kanban':
      return byText('.o_kanban_record', target.text, doc) ?? q('.o_kanban_record');
    case 'breadcrumb':
      return byText('.o_breadcrumb a, .breadcrumb-item a', target.text, doc);
    default:
      return byText('button, a, [role="button"], .dropdown-item', target.text, doc);
  }
}

/** Short talk-track line when the recorder didn't produce one. */
export function defaultSay(step: Pick<DemoStep, 'kind' | 'title' | 'target' | 'value'>): string | undefined {
  switch (step.kind) {
    case 'fill':
      return step.value ? `We fill in ${step.target?.field ? humanize(step.target.field) : 'the field'}. Everything else is filled in automatically.` : undefined;
    case 'open':
      return 'Open the record to see the full details.';
    case 'search':
      return 'Search narrows the list instantly.';
    case 'filter':
      return 'Filters give each team its own view of the same data.';
    default:
      return undefined;
  }
}
