/**
 * Keeps the tabs of one Odoo instance (same origin) together in a Chrome tab
 * group. Workbench asks before the first grouping; once a group exists for the
 * instance, new tabs of it in that window join automatically.
 */
import { isSiteDisabled } from '@/storage/sites';

export const NEVER_GROUP_KEY = 'owb.tabGroups.never'; // local: origins the user never wants grouped
export const SNOOZED_GROUP_KEY = 'owb.tabGroups.snoozed'; // session: origins answered "Not now"

const NO_GROUP = -1; // chrome.tabGroups.TAB_GROUP_ID_NONE
const COLORS = ['blue', 'purple', 'cyan', 'green', 'orange', 'pink', 'yellow', 'red', 'grey'] as const;

type TabLike = Pick<chrome.tabs.Tab, 'id' | 'url' | 'groupId' | 'pinned'>;
type GroupLike = Pick<chrome.tabGroups.TabGroup, 'id' | 'title'>;

/** What grouping `origin` in one window would do. */
export type GroupPlan = {
  origin: string;
  title: string;
  /** Ungrouped tabs of the instance that would move into the group. */
  tabIds: number[];
  /** The instance's existing group in this window, if any. */
  groupId?: number;
};

export function originOf(url: string | undefined): string | undefined {
  if (!url || !/^https?:/.test(url)) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/** "glowsecret" for glowsecret.odoo.com; the full host for self-hosted instances. */
export function groupTitle(origin: string): string {
  const host = new URL(origin).hostname;
  return host.endsWith('.odoo.com') ? host.slice(0, -'.odoo.com'.length) : host;
}

/** A stable colour per instance, so the same site looks the same every day. */
export function groupColor(origin: string): (typeof COLORS)[number] {
  let hash = 0;
  for (const char of origin) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return COLORS[hash % COLORS.length];
}

export function planGroup(origin: string, tabs: TabLike[], groups: GroupLike[]): GroupPlan {
  const title = groupTitle(origin);
  const existing = groups.find((group) => group.title === title);
  // Pinned tabs and tabs the user put in another group stay where they are.
  const tabIds = tabs
    .filter((tab) => typeof tab.id === 'number' && !tab.pinned && tab.groupId === NO_GROUP && originOf(tab.url) === origin)
    .map((tab) => tab.id as number);
  return { origin, title, tabIds, groupId: existing?.id };
}

/** Grouping is worth suggesting: the tabs would join a group, or form one of at least two. */
export function isUseful(plan: GroupPlan): boolean {
  return plan.groupId !== undefined ? plan.tabIds.length > 0 : plan.tabIds.length >= 2;
}

export async function planForTab(tab: chrome.tabs.Tab): Promise<GroupPlan | undefined> {
  const origin = originOf(tab.url);
  if (!origin || typeof tab.windowId !== 'number' || (await isSiteDisabled(origin))) return undefined;
  const [tabs, groups] = await Promise.all([chrome.tabs.query({ windowId: tab.windowId }), chrome.tabGroups.query({ windowId: tab.windowId })]);
  return planGroup(origin, tabs, groups);
}

export async function applyGroup(plan: GroupPlan, windowId: number): Promise<number | undefined> {
  if (!plan.tabIds.length) return plan.groupId;
  if (plan.groupId !== undefined) {
    await chrome.tabs.group({ groupId: plan.groupId, tabIds: plan.tabIds });
    return plan.groupId;
  }
  const groupId = await chrome.tabs.group({ tabIds: plan.tabIds, createProperties: { windowId } });
  await chrome.tabGroups.update(groupId, { title: plan.title, color: groupColor(plan.origin) });
  return groupId;
}

async function isDeclined(origin: string): Promise<boolean> {
  const [{ [NEVER_GROUP_KEY]: never = [] }, { [SNOOZED_GROUP_KEY]: snoozed = [] }] = await Promise.all([
    chrome.storage.local.get(NEVER_GROUP_KEY),
    chrome.storage.session.get(SNOOZED_GROUP_KEY)
  ]);
  return (never as string[]).includes(origin) || (snoozed as string[]).includes(origin);
}

async function decline(origin: string, never: boolean): Promise<void> {
  const area = never ? chrome.storage.local : chrome.storage.session;
  const key = never ? NEVER_GROUP_KEY : SNOOZED_GROUP_KEY;
  const { [key]: list = [] } = await area.get(key);
  if (!(list as string[]).includes(origin)) await area.set({ [key]: [...(list as string[]), origin] });
}

export type GroupMessage =
  | { type: 'OWB_GROUP_CHECK' } // page loaded: offer, or join the existing group
  | { type: 'OWB_GROUP_DESCRIBE'; tabId: number } // popup: what grouping would do
  | { type: 'OWB_GROUP_APPLY'; tabId?: number }
  | { type: 'OWB_GROUP_DECLINE'; never: boolean };

export function isGroupMessage(message: unknown): message is GroupMessage {
  const type = (message as { type?: unknown } | undefined)?.type;
  return typeof type === 'string' && type.startsWith('OWB_GROUP_');
}

/** Worker side of the group messages; `sender.tab` is set for messages from the page. */
export async function handleGroupMessage(message: GroupMessage, sender: chrome.runtime.MessageSender): Promise<unknown> {
  const tabId = 'tabId' in message && typeof message.tabId === 'number' ? message.tabId : sender.tab?.id;
  if (typeof tabId !== 'number') return { ok: false };
  const tab = sender.tab?.id === tabId ? sender.tab : await chrome.tabs.get(tabId);
  const plan = await planForTab(tab);
  if (!plan || typeof tab.windowId !== 'number') return { ok: false };

  switch (message.type) {
    case 'OWB_GROUP_CHECK': {
      // Only the tab the user is looking at asks, so a session restore doesn't ask in every tab.
      if (!tab.active || !isUseful(plan)) return { ok: true };
      if (plan.groupId !== undefined) {
        await applyGroup(plan, tab.windowId);
        return { ok: true, joined: plan.title };
      }
      if (await isDeclined(plan.origin)) return { ok: true };
      return { ok: true, offer: { title: plan.title, count: plan.tabIds.length } };
    }
    case 'OWB_GROUP_DESCRIBE':
      return isUseful(plan) ? { ok: true, title: plan.title, count: plan.tabIds.length, joins: plan.groupId !== undefined } : { ok: true };
    case 'OWB_GROUP_APPLY':
      await applyGroup(plan, tab.windowId);
      return { ok: true, count: plan.tabIds.length };
    case 'OWB_GROUP_DECLINE':
      await decline(plan.origin, message.never);
      return { ok: true };
  }
}
