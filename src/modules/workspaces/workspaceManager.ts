export type WorkspaceRecord = {
  id: string;
  title: string;
  tabs: string[];
  createdAt: number;
  updatedAt: number;
};

const MAX_WORKSPACES = 50;
const MAX_TABS = 30;

/** Tabs worth saving: web pages only (no chrome://, extension or blank tabs). */
export function workspaceTabs(urls: Array<string | undefined>): string[] {
  return [...new Set(urls.filter((url): url is string => typeof url === 'string' && /^https?:\/\//.test(url)))].slice(0, MAX_TABS);
}

/** Named sets of tabs (e.g. "Client X month end") reopened in one click. Pro. */
export class WorkspaceManager {
  private static readonly key = 'owb.workspaces';

  async list(): Promise<WorkspaceRecord[]> {
    const result = await chrome.storage.local.get(WorkspaceManager.key);
    const items = (result[WorkspaceManager.key] as WorkspaceRecord[] | undefined) ?? [];
    return [...items].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async save(workspace: WorkspaceRecord): Promise<WorkspaceRecord> {
    const existing = await this.list();
    const next = [workspace, ...existing.filter((item) => item.id !== workspace.id)].slice(0, MAX_WORKSPACES);
    await chrome.storage.local.set({ [WorkspaceManager.key]: next });
    return workspace;
  }

  async create(title: string, tabs: Array<string | undefined> = []): Promise<WorkspaceRecord> {
    const workspace: WorkspaceRecord = {
      id: crypto.randomUUID(),
      title: title.trim().slice(0, 120) || 'Workspace',
      tabs: workspaceTabs(tabs),
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    return this.save(workspace);
  }

  async remove(id: string): Promise<void> {
    const next = (await this.list()).filter((item) => item.id !== id);
    await chrome.storage.local.set({ [WorkspaceManager.key]: next });
  }

  /** Save the web tabs of the current window. */
  async captureCurrentWindow(title: string): Promise<WorkspaceRecord> {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    return this.create(title, tabs.map((tab) => tab.url));
  }
}

/** Reopen a set of tabs in a new window. */
export async function openWorkspace(tabs: string[]): Promise<void> {
  const urls = workspaceTabs(tabs);
  if (urls.length) await chrome.windows.create({ url: urls, focused: true });
}
