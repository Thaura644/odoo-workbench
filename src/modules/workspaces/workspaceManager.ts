export type WorkspaceRecord = {
  id: string;
  title: string;
  tabs: string[];
  createdAt: number;
  updatedAt: number;
};

export class WorkspaceManager {
  private static readonly key = 'owb.workspaces';

  async list(): Promise<WorkspaceRecord[]> {
    const result = await chrome.storage.local.get(WorkspaceManager.key);
    return (result[WorkspaceManager.key] as WorkspaceRecord[] | undefined) ?? [];
  }

  async save(workspace: WorkspaceRecord): Promise<WorkspaceRecord> {
    const existing = await this.list();
    const next = [...existing.filter((item) => item.id !== workspace.id), workspace];
    await chrome.storage.local.set({ [WorkspaceManager.key]: next });
    return workspace;
  }

  async create(title: string, tabs: string[] = []): Promise<WorkspaceRecord> {
    const workspace: WorkspaceRecord = {
      id: crypto.randomUUID(),
      title,
      tabs,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    return this.save(workspace);
  }
}
