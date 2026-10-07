import { useCallback, useEffect, useState } from 'react';
import { WorkspaceManager, openWorkspace, type WorkspaceRecord } from '@/modules/workspaces/workspaceManager';

const manager = new WorkspaceManager();

async function send<T = Record<string, unknown>>(message: Record<string, unknown>): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

/** Pro: save this window's tabs as a named workspace and reopen it later. Team: share it. */
export function WorkspacesSection({ proEnabled, teamEnabled }: { proEnabled: boolean; teamEnabled: boolean }) {
  const [items, setItems] = useState<WorkspaceRecord[]>([]);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState<string | undefined>();

  const refresh = useCallback(async () => setItems(await manager.list()), []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const save = async () => {
    const workspace = await manager.captureCurrentWindow(title || `Workspace ${new Date().toLocaleDateString()}`);
    setTitle('');
    setNote(workspace.tabs.length ? `Saved ${workspace.tabs.length} tabs.` : 'No web tabs in this window to save.');
    if (!workspace.tabs.length) await manager.remove(workspace.id);
    await refresh();
  };

  const share = async (workspace: WorkspaceRecord) => {
    const response = await send<{ ok: boolean; error?: string }>({
      type: 'TEAM_CALL', action: 'workspaces.add', data: { title: workspace.title, tabs: workspace.tabs }, timestamp: Date.now()
    });
    setNote(response.ok ? `“${workspace.title}” shared with your team.` : response.error);
  };

  return (
    <section className="rounded-xl border border-white/10 bg-slate-900 p-4 shadow-soft">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-300">Workspaces</h2>
        {!proEnabled ? <span className="text-[11px] text-slate-500">🔒 Pro</span> : null}
      </div>
      <p className="text-xs leading-relaxed text-slate-400">Save the tabs of this window (a client's databases, the menus you demo) and reopen them together in one click.</p>
      {proEnabled ? (
        <>
          <form
            className="mt-3 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Name, e.g. Acme month end"
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2 text-xs text-slate-200 placeholder:text-slate-500"
            />
            <button type="submit" className="rounded-lg bg-brand-500 px-3 py-2 text-xs font-medium text-white">
              Save tabs
            </button>
          </form>
          {items.length ? (
            <ul className="mt-3 space-y-1.5">
              {items.map((workspace) => (
                <li key={workspace.id} className="flex items-center gap-2 rounded-lg border border-white/10 bg-slate-900/60 px-3 py-2 text-xs">
                  <span className="min-w-0 flex-1 truncate text-slate-200" title={workspace.tabs.join('\n')}>
                    {workspace.title} <span className="text-slate-500">· {workspace.tabs.length} tabs</span>
                  </span>
                  <button onClick={() => void openWorkspace(workspace.tabs)} className="text-brand-100 hover:text-white">Open</button>
                  {teamEnabled ? (
                    <button onClick={() => void share(workspace)} className="text-slate-400 hover:text-white" title="Share with your team">Share</button>
                  ) : null}
                  <button onClick={() => void manager.remove(workspace.id).then(refresh)} className="text-slate-500 hover:text-red-300" aria-label={`Delete ${workspace.title}`}>
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
      {note ? <p className="mt-2 text-xs text-slate-300">{note}</p> : null}
    </section>
  );
}
