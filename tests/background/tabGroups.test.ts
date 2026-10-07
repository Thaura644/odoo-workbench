import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupColor, groupTitle, handleGroupMessage, isUseful, planGroup } from '@/background/tabGroups';

const site = 'https://glowsecret.odoo.com';
const tab = (id: number, url: string, extra: Partial<chrome.tabs.Tab> = {}) =>
  ({ id, url, groupId: -1, pinned: false, windowId: 1, active: false, ...extra }) as chrome.tabs.Tab;

describe('tab group planning', () => {
  it('names groups after the instance', () => {
    expect(groupTitle(site)).toBe('glowsecret');
    expect(groupTitle('https://erp.example.com')).toBe('erp.example.com');
    expect(groupColor(site)).toBe(groupColor(site));
  });

  it('collects ungrouped, unpinned tabs of the same origin only', () => {
    const plan = planGroup(site, [
      tab(1, `${site}/odoo/sales`),
      tab(2, `${site}/odoo/action-123?debug=1`),
      tab(3, 'https://other.odoo.com/odoo'),
      tab(4, `${site}/odoo`, { pinned: true }),
      tab(5, `${site}/odoo`, { groupId: 9 }),
      tab(6, 'chrome://newtab')
    ], [{ id: 9, title: 'my stuff' }]);
    expect(plan).toEqual({ origin: site, title: 'glowsecret', tabIds: [1, 2], groupId: undefined });
    expect(isUseful(plan)).toBe(true);
  });

  it('joins the existing group for the instance', () => {
    const plan = planGroup(site, [tab(1, `${site}/odoo`, { groupId: 7 }), tab(2, `${site}/odoo`)], [{ id: 7, title: 'glowsecret' }]);
    expect(plan.tabIds).toEqual([2]);
    expect(plan.groupId).toBe(7);
    expect(isUseful(plan)).toBe(true);
  });

  it('does not suggest a group of one', () => {
    expect(isUseful(planGroup(site, [tab(1, `${site}/odoo`)], []))).toBe(false);
  });
});

describe('group messages', () => {
  let local: Record<string, unknown>;
  let session: Record<string, unknown>;
  let tabs: chrome.tabs.Tab[];
  let groups: chrome.tabGroups.TabGroup[];
  const area = (store: Record<string, unknown>) => ({
    get: vi.fn(async (key: string) => (key in store ? { [key]: store[key] } : {})),
    set: vi.fn(async (value: Record<string, unknown>) => Object.assign(store, value))
  });

  beforeEach(() => {
    local = {};
    session = {};
    tabs = [tab(1, `${site}/odoo`), tab(2, `${site}/odoo/sales`, { active: true })];
    groups = [];
    vi.stubGlobal('chrome', {
      storage: { local: area(local), session: area(session) },
      tabs: {
        query: vi.fn(async () => tabs),
        get: vi.fn(async (id: number) => tabs.find((entry) => entry.id === id)),
        group: vi.fn(async () => 7)
      },
      tabGroups: { query: vi.fn(async () => groups), update: vi.fn(async () => undefined) }
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  const fromPage = (id: number) => ({ tab: tabs.find((entry) => entry.id === id) }) as chrome.runtime.MessageSender;

  it('offers grouping in the active tab until declined', async () => {
    expect(await handleGroupMessage({ type: 'OWB_GROUP_CHECK' }, fromPage(2))).toEqual({ ok: true, offer: { title: 'glowsecret', count: 2 } });
    expect(await handleGroupMessage({ type: 'OWB_GROUP_CHECK' }, fromPage(1))).toEqual({ ok: true });
    await handleGroupMessage({ type: 'OWB_GROUP_DECLINE', never: false }, fromPage(2));
    expect(session['owb.tabGroups.snoozed']).toEqual([site]);
    expect(await handleGroupMessage({ type: 'OWB_GROUP_CHECK' }, fromPage(2))).toEqual({ ok: true });
  });

  it('creates a titled, coloured group from the popup', async () => {
    expect(await handleGroupMessage({ type: 'OWB_GROUP_APPLY', tabId: 2 }, {})).toEqual({ ok: true, count: 2 });
    expect(chrome.tabs.group).toHaveBeenCalledWith({ tabIds: [1, 2], createProperties: { windowId: 1 } });
    expect(chrome.tabGroups.update).toHaveBeenCalledWith(7, { title: 'glowsecret', color: groupColor(site) });
  });

  it('adds a new tab to the existing group without asking', async () => {
    tabs[0].groupId = 7;
    groups = [{ id: 7, title: 'glowsecret' } as chrome.tabGroups.TabGroup];
    local['owb.tabGroups.never'] = [site];
    expect(await handleGroupMessage({ type: 'OWB_GROUP_CHECK' }, fromPage(2))).toEqual({ ok: true, joined: 'glowsecret' });
    expect(chrome.tabs.group).toHaveBeenCalledWith({ groupId: 7, tabIds: [2] });
  });

  it('stays quiet on sites Workbench is switched off on', async () => {
    local['owb.sites.disabled'] = [site];
    expect(await handleGroupMessage({ type: 'OWB_GROUP_CHECK' }, fromPage(2))).toEqual({ ok: false });
  });
});
