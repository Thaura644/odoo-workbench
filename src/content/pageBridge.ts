/** Major version as a string ('16', '17', '18', '19', …), or 'unknown'. */
export type OdooVersion = `${number}` | 'unknown';

export interface OdooPageContext {
  url: string;
  title: string;
  route?: string;
  database?: string;
  model?: string;
  recordId?: number;
  userName?: string;
  version: OdooVersion;
  selectors: string[];
}

function getWindowOdoo(): Record<string, unknown> | undefined {
  const candidate = (globalThis as typeof globalThis & { odoo?: Record<string, unknown> }).odoo;
  return candidate && typeof candidate === 'object' ? candidate : undefined;
}

/** "18.0", "19.0+e", "saas~18.4" (Odoo Online) and "master" builds. */
export function normalizeOdooVersion(raw: string): OdooVersion {
  const match = raw.match(/(?:^|[^\d])(\d{1,2})(?:\.\d+)?/);
  if (!match) return 'unknown';
  const version = Number(match[1]);
  return version >= 8 && version <= 99 ? (String(version) as OdooVersion) : 'unknown';
}

export function detectOdooVersion(): OdooVersion {
  const root = getWindowOdoo();
  const raw = root?.version ?? (globalThis as typeof globalThis & { __ODOO_VERSION__?: string }).__ODOO_VERSION__;
  if (typeof raw === 'string') {
    const normalized = normalizeOdooVersion(raw);
    if (normalized !== 'unknown') return normalized;
  }

  const docSource = `${document.body?.innerHTML ?? ''} ${document.documentElement.outerHTML ?? ''}`;
  if (document.querySelector('[data-oe-model], [data-oe-id], [name^="o_field_"]') || /data-oe-model|data-oe-id|o_field_/.test(docSource)) {
    return '18';
  }
  if (document.querySelector('.o_form_view, .o_content, .o_main, .oe_form, .oe_list, .oe_button') || /o_form_view|o_content|o_main|oe_form|oe_list|oe_button/.test(docSource)) {
    return '16';
  }
  if (document.querySelector('.oe_form_sheetbg, .oe_form_field, .oe_list_content, .oe_website') || /oe_form_sheetbg|oe_form_field|oe_list_content|oe_website/.test(docSource)) {
    return '11';
  }
  return 'unknown';
}

export function resolveSafeSelector(element: Element | null): string | undefined {
  if (!element) return undefined;
  const candidateSelectors = [
    element.getAttribute('name'),
    element.getAttribute('id'),
    element.getAttribute('data-oe-model'),
    element.getAttribute('data-oe-id'),
    element.getAttribute('aria-label'),
    element.getAttribute('title'),
    element.getAttribute('placeholder')
  ].filter((value): value is string => Boolean(value));

  const normalized = candidateSelectors.map((value) => value.trim()).filter(Boolean);
  return normalized[0] ? normalized[0].replace(/\s+/g, ' ') : undefined;
}

export function isOdooPage(): boolean {
  const docSource = `${document.body?.innerHTML ?? ''} ${document.documentElement.outerHTML ?? ''}`;
  const metaDatabase = document.querySelector('meta[name="database"]')?.getAttribute('content');
  const hasOdooMarkers = Boolean(
    document.querySelector('[data-oe-model], [data-oe-id], [name^="o_field_"], .o_form_view, .o_content, .o_main, .oe_form, .oe_list, .oe_button') ||
    /data-oe-model|data-oe-id|o_field_|o_form_view|o_content|o_main|oe_form|oe_list|oe_button/.test(docSource)
  );

  return Boolean(metaDatabase || hasOdooMarkers);
}

export function readOdooPageContext(): OdooPageContext {
  const url = new URL(window.location.href);
  const doc = document;
  const model = doc.querySelector('[data-oe-model]')?.getAttribute('data-oe-model') ?? undefined;
  const recordId = Number(doc.querySelector('[data-oe-id]')?.getAttribute('data-oe-id') ?? '');
  const database = doc.querySelector('meta[name="database"]')?.getAttribute('content') ?? undefined;
  const userName = doc.querySelector('meta[name="user-name"]')?.getAttribute('content') ?? undefined;
  const selectors = [
    model ? `data-oe-model=${model}` : '',
    recordId ? `data-oe-id=${recordId}` : '',
    'name',
    'aria-label',
    'o_field_'
  ].filter(Boolean);

  return {
    url: url.href,
    title: document.title,
    route: url.pathname,
    database,
    model,
    recordId: Number.isFinite(recordId) && recordId > 0 ? recordId : undefined,
    userName,
    version: detectOdooVersion(),
    selectors
  };
}
