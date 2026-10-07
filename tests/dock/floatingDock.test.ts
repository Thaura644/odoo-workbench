import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isOdooPage, mountFloatingDock } from '@/dock/floatingDock';

describe('floating dock', () => {
  let store: Record<string, unknown>;

  beforeEach(() => {
    store = {};
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: store[key] })),
          set: vi.fn(async (value: Record<string, unknown>) => Object.assign(store, value))
        },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() }
      }
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
    document.querySelector('odoo-workbench-dock')?.remove();
  });

  it('detects the Odoo web client', () => {
    expect(isOdooPage()).toBe(false);
    document.body.innerHTML = '<div class="o_web_client"></div>';
    expect(isOdooPage()).toBe(true);
    document.body.innerHTML = '<div class="openerp_webclient_container"></div>';
    expect(isOdooPage()).toBe(true);
  });

  it('mounts a single dock and cleans up', () => {
    const unmount = mountFloatingDock({ onOpen: vi.fn(), onDebug: vi.fn(), onRecord: vi.fn() });
    mountFloatingDock({ onOpen: vi.fn(), onDebug: vi.fn(), onRecord: vi.fn() });
    expect(document.querySelectorAll('odoo-workbench-dock')).toHaveLength(1);
    unmount();
  });

  it('restores saved per-site position', async () => {
    store[`owb.dock.${location.origin}`] = { collapsed: false, side: 'left', bottom: 120 };
    mountFloatingDock({ onOpen: vi.fn(), onDebug: vi.fn(), onRecord: vi.fn() });
    await vi.waitFor(() => {
      const host = document.querySelector('odoo-workbench-dock') as HTMLElement;
      expect(host.style.left).toBe('20px');
      expect(host.style.bottom).toBe('120px');
    });
  });

  it('hides when the site preference says so', async () => {
    store[`owb.dock.${location.origin}`] = { hidden: true };
    mountFloatingDock({ onOpen: vi.fn(), onDebug: vi.fn(), onRecord: vi.fn() });
    await vi.waitFor(() => expect((document.querySelector('odoo-workbench-dock') as HTMLElement).style.display).toBe('none'));
  });
});
