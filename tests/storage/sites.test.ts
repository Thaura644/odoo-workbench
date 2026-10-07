import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSiteDisabled, markSiteSeen, setSiteDisabled } from '@/storage/sites';
import { isOdooBackendPath } from '@/content/odooMarkers';

describe('Odoo sites', () => {
  let store: Record<string, unknown>;

  beforeEach(() => {
    store = {};
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (key: string) => (key in store ? { [key]: store[key] } : {})),
          set: vi.fn(async (value: Record<string, unknown>) => Object.assign(store, value))
        }
      }
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('reports a new instance only on its first visit', async () => {
    expect(await markSiteSeen('https://erp.example.com', 'prod')).toBe(true);
    expect(await markSiteSeen('https://erp.example.com', 'prod')).toBe(false);
    expect(await markSiteSeen('https://other.odoo.com')).toBe(true);
  });

  it('switches a site off and back on', async () => {
    await setSiteDisabled('https://erp.example.com', true);
    await setSiteDisabled('https://erp.example.com', true);
    expect(store['owb.sites.disabled']).toEqual(['https://erp.example.com']);
    expect(await isSiteDisabled('https://erp.example.com')).toBe(true);
    expect(await isSiteDisabled('https://other.odoo.com')).toBe(false);
    await setSiteDisabled('https://erp.example.com', false);
    expect(await isSiteDisabled('https://erp.example.com')).toBe(false);
  });

  it('recognises Odoo backend routes', () => {
    expect(isOdooBackendPath('/web')).toBe(true);
    expect(isOdooBackendPath('/web/login')).toBe(true);
    expect(isOdooBackendPath('/odoo/sales/12')).toBe(true);
    expect(isOdooBackendPath('/website')).toBe(false);
    expect(isOdooBackendPath('/shop')).toBe(false);
  });
});
