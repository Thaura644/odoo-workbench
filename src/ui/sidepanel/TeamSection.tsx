import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { BILLING, PRICING } from '@/config/billing';
import { openWorkspace } from '@/modules/workspaces/workspaceManager';
import type { StoredScenario } from '@/modules/demo/demoService';
import type { TeamPolicy } from '@/team/teamClient';
import { targetTab } from './targetTab';

type Member = { id: string; name: string; lastSeen: number; isAdmin: boolean; isMe: boolean; shareUsage: boolean };
type Me = { id: string; name: string; shareUsage: boolean; isAdmin: boolean };
type TeamState = {
  me: Me;
  seats: { used: number; limit: number };
  members: Member[];
  removed: Array<{ id: string; name: string; removedAt: number }>;
  policy: TeamPolicy;
  counts: { demos: number; workspaces: number };
};
type SharedDemo = { id: string; title: string; payload: string; steps: number; author: string; createdAt: number; mine: boolean };
type SharedWorkspace = { id: string; title: string; tabs: string[]; author: string; createdAt: number; mine: boolean };
type UsageDay = { date: string; trackedMinutes: number; billableMinutes: number; debugSessions: number; criticalIssues: number; warningIssues: number };
type Usage = { dates: string[]; isAdmin: boolean; members: Array<{ id: string; name: string; days: UsageDay[] }> };

async function team<T = Record<string, unknown>>(action: string, data?: Record<string, unknown>): Promise<{ ok: boolean; error?: string } & T> {
  return chrome.runtime.sendMessage({ type: 'TEAM_CALL', action, data, timestamp: Date.now() }) as Promise<{ ok: boolean; error?: string } & T>;
}

const hours = (minutes: number) => (minutes >= 60 ? `${(minutes / 60).toFixed(1)} h` : `${minutes} min`);
const ago = (at: number) => {
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 2) return 'now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} days ago`;
};

function Card({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-white/10 bg-slate-900 p-4 shadow-soft">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-300">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function Upsell() {
  return (
    <Card title="Team">
      <p className="text-xs leading-relaxed text-slate-300">Workbench for the whole delivery team, up to 5 people on one key:</p>
      <ul className="mt-2 space-y-1 text-xs text-slate-300">
        <li>📚 Shared demo library: record once, everyone presents it</li>
        <li>🗂 Shared workspaces: the tabs for each client, one click away</li>
        <li>📊 Usage dashboard: tracked hours and performance findings per person</li>
        <li>🛡 Admin rules: block demos on production, control AI, manage seats</li>
        <li>⏱ Push tracked time to Odoo timesheets</li>
      </ul>
      <a href={BILLING.teamCheckoutUrl} target="_blank" rel="noreferrer" className="mt-3 block rounded-lg bg-[#714b67] px-3 py-2 text-center text-sm font-semibold text-white hover:bg-[#875a7b]">
        Get Team · {PRICING.team}
      </a>
      <p className="mt-2 text-[11px] text-slate-500">Already have a Team key? Paste it on the Plan tab.</p>
    </Card>
  );
}

function Onboarding({ state }: { state: TeamState }) {
  const steps = [
    { done: state.seats.used > 1, label: 'Invite your team', hint: `Send teammates the Team key; each pastes it on the Plan tab (${state.seats.used} of ${state.seats.limit} seats used).` },
    { done: !/^Member \d+$/.test(state.me.name), label: 'Add your name', hint: 'So teammates know who shared what. Edit it below.' },
    { done: state.policy.protectedDatabases.length > 0, label: 'Protect production', hint: 'Add your production database names under Team rules so demos never replay there.' },
    { done: state.counts.demos > 0, label: 'Share a first demo', hint: 'Record a demo on the Demo tab, then share it to the library below.' },
    { done: state.counts.workspaces > 0, label: 'Share a workspace', hint: 'Save a client’s tabs on the Demo tab, then press Share.' }
  ];
  const done = steps.filter((step) => step.done).length;
  if (done === steps.length) return null;
  return (
    <Card title="Set up your team" right={<span className="text-[11px] text-slate-400">{done} of {steps.length}</span>}>
      <ol className="space-y-2 text-xs">
        {steps.map((step) => (
          <li key={step.label} className="flex gap-2">
            <span className={step.done ? 'text-emerald-300' : 'text-slate-500'} aria-hidden>{step.done ? '✓' : '○'}</span>
            <span>
              <span className={step.done ? 'text-slate-400 line-through' : 'text-slate-200'}>{step.label}</span>
              {!step.done ? <span className="block text-slate-500">{step.hint}</span> : null}
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function Members({ state, reload, setNote }: { state: TeamState; reload: () => Promise<void>; setNote: (text?: string) => void }) {
  const [name, setName] = useState(state.me.name);
  const [confirm, setConfirm] = useState<string | undefined>();
  const act = async (action: string, data: Record<string, unknown>, done: string) => {
    const response = await team(action, data);
    setNote(response.ok ? done : response.error);
    setConfirm(undefined);
    await reload();
  };
  return (
    <Card title="Members" right={<span className="text-[11px] text-slate-400">👥 {state.seats.used} of {state.seats.limit} seats</span>}>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void act('profile.set', { name }, 'Name saved.');
        }}
      >
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-label="Your name"
          maxLength={60}
          className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-950/60 px-3 py-1.5 text-xs text-slate-200"
        />
        <button type="submit" disabled={!name.trim() || name === state.me.name} className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-200 disabled:opacity-40">
          Save name
        </button>
      </form>
      <label className="mt-2 flex cursor-pointer items-center justify-between gap-2 text-[11px] text-slate-400">
        <span>Share my daily totals (hours tracked, performance findings) with the team admin</span>
        <input
          type="checkbox"
          checked={state.me.shareUsage}
          onChange={(event) => void act('profile.set', { shareUsage: event.target.checked }, event.target.checked ? 'Sharing your totals.' : 'Your totals are no longer shared.')}
          className="h-4 w-4 accent-[#714b67]"
        />
      </label>
      <ul className="mt-3 space-y-1.5">
        {state.members.map((member) => (
          <li key={member.id} className="flex items-center gap-2 rounded-lg border border-white/10 bg-slate-900/60 px-3 py-2 text-xs">
            <span className="min-w-0 flex-1 truncate text-slate-200">
              {member.name}
              {member.isMe ? <span className="text-slate-500"> (you)</span> : null}
              {member.isAdmin ? <span className="ml-1 rounded bg-brand-500/30 px-1.5 text-[10px] text-brand-100">admin</span> : null}
            </span>
            <span className="text-[10px] text-slate-500">{ago(member.lastSeen)}</span>
            {state.me.isAdmin && !member.isMe ? (
              confirm === member.id ? (
                <>
                  <button onClick={() => void act('member.remove', { memberId: member.id }, `${member.name} removed; their seat is free.`)} className="text-red-300">Remove</button>
                  <button onClick={() => void act('admin.transfer', { memberId: member.id }, `${member.name} is now the team admin.`)} className="text-amber-200">Make admin</button>
                  <button onClick={() => setConfirm(undefined)} className="text-slate-500">Cancel</button>
                </>
              ) : (
                <button onClick={() => setConfirm(member.id)} className="text-slate-400 hover:text-white" aria-label={`Manage ${member.name}`}>⋯</button>
              )
            ) : null}
          </li>
        ))}
      </ul>
      {state.me.isAdmin && state.removed.length ? (
        <div className="mt-3 text-[11px] text-slate-400">
          Removed:{' '}
          {state.removed.map((item) => (
            <button key={item.id} onClick={() => void act('member.restore', { memberId: item.id }, `${item.name} can rejoin with the key.`)} className="mr-2 underline decoration-dotted hover:text-white" title="Allow this browser to rejoin">
              {item.name} ↺
            </button>
          ))}
        </div>
      ) : null}
    </Card>
  );
}

function Rules({ state, reload, setNote }: { state: TeamState; reload: () => Promise<void>; setNote: (text?: string) => void }) {
  const [patterns, setPatterns] = useState(state.policy.protectedDatabases.join('\n'));
  const [allowAi, setAllowAi] = useState(state.policy.allowAiDiagnosis);
  const [gateway, setGateway] = useState(state.policy.aiGatewayUrl ?? '');
  const admin = state.me.isAdmin;
  const save = async () => {
    const response = await team('policy.set', {
      policy: { protectedDatabases: patterns.split(/[\n,]/).map((item) => item.trim()).filter(Boolean), allowAiDiagnosis: allowAi, aiGatewayUrl: gateway.trim() || undefined }
    });
    setNote(response.ok ? 'Team rules saved. Teammates get them the next time they open this tab.' : response.error);
    await reload();
  };
  return (
    <Card title="Team rules" right={admin ? undefined : <span className="text-[11px] text-slate-500">Set by your admin</span>}>
      <label className="block text-xs text-slate-300">
        Protected databases (demos never replay here). One per line; <code>*</code> matches anything, e.g. <code>*-prod</code>.
        <textarea
          value={patterns}
          onChange={(event) => setPatterns(event.target.value)}
          disabled={!admin}
          rows={3}
          placeholder={'acme-production\n*-prod'}
          className="mt-1 w-full rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2 font-mono text-xs text-slate-200 placeholder:text-slate-600 disabled:opacity-60"
        />
      </label>
      <label className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-300">
        <span>Allow AI diagnosis (otherwise the offline summary only)</span>
        <input type="checkbox" checked={allowAi} disabled={!admin} onChange={(event) => setAllowAi(event.target.checked)} className="h-4 w-4 accent-[#714b67]" />
      </label>
      <label className="mt-2 block text-xs text-slate-300">
        Team AI gateway (HTTPS, optional; used by anyone without their own)
        <input
          value={gateway}
          onChange={(event) => setGateway(event.target.value)}
          disabled={!admin}
          placeholder="https://your-ai-gateway/endpoint"
          className="mt-1 w-full rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2 text-xs text-slate-200 placeholder:text-slate-600 disabled:opacity-60"
        />
      </label>
      {admin ? (
        <button onClick={() => void save()} className="mt-3 w-full rounded-lg bg-brand-500 px-3 py-2 text-xs font-medium text-white">
          Save rules
        </button>
      ) : null}
    </Card>
  );
}

function DemoLibrary({ reload, setNote }: { reload: () => Promise<void>; setNote: (text?: string) => void }) {
  const [demos, setDemos] = useState<SharedDemo[]>([]);
  const [mine, setMine] = useState<StoredScenario[]>([]);
  const [pick, setPick] = useState('');
  const load = useCallback(async () => {
    const [library, local] = await Promise.all([
      team<{ demos?: SharedDemo[] }>('demos.list'),
      chrome.runtime.sendMessage({ type: 'DEMO_LIST_SCENARIOS', timestamp: Date.now() }) as Promise<{ scenarios?: StoredScenario[] }>
    ]);
    if (library.ok) setDemos(library.demos ?? []);
    setMine((local.scenarios ?? []).filter((scenario) => !scenario.shared && scenario.steps.length > 0));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const share = async () => {
    if (!pick) return;
    const response = await team('demos.share', { scenarioId: pick });
    setNote(response.ok ? 'Demo added to the team library.' : response.error);
    setPick('');
    await Promise.all([load(), reload()]);
  };
  const open = async (demo: SharedDemo) => {
    // Replay on the Odoo site open in this tab, not wherever it was recorded.
    const tab = await targetTab();
    const origin = tab?.url && /^https?:/.test(tab.url) ? new URL(tab.url).origin : undefined;
    const response = (await chrome.runtime.sendMessage({ type: 'DEMO_IMPORT', payload: demo.payload, origin, timestamp: Date.now() })) as { ok: boolean; error?: string };
    setNote(response.ok ? `“${demo.title}” added to your demos. It starts in the tab that just opened.` : response.error);
  };
  const remove = async (demo: SharedDemo) => {
    const response = await team('demos.remove', { id: demo.id });
    if (!response.ok) setNote(response.error);
    await Promise.all([load(), reload()]);
  };

  return (
    <Card title="Demo library" right={<span className="text-[11px] text-slate-400">{demos.length} shared</span>}>
      <div className="flex gap-2">
        <select value={pick} onChange={(event) => setPick(event.target.value)} aria-label="Demo to share" className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-950/60 px-2 py-1.5 text-xs text-slate-200">
          <option value="">{mine.length ? 'Share one of your demos…' : 'Record a demo on the Demo tab first'}</option>
          {mine.map((scenario) => (
            <option key={scenario.id} value={scenario.id}>{scenario.title} ({scenario.steps.length} steps)</option>
          ))}
        </select>
        <button onClick={() => void share()} disabled={!pick} className="rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40">Share</button>
      </div>
      {demos.length ? (
        <ul className="mt-3 space-y-1.5">
          {demos.map((demo) => (
            <li key={demo.id} className="flex items-center gap-2 rounded-lg border border-white/10 bg-slate-900/60 px-3 py-2 text-xs">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-slate-200">{demo.title}</span>
                <span className="text-[10px] text-slate-500">{demo.steps} steps · {demo.author} · {ago(demo.createdAt)}</span>
              </span>
              <button onClick={() => void open(demo)} className="text-brand-100 hover:text-white" title="Add to my demos and start it on this Odoo site">Use</button>
              {demo.mine ? <button onClick={() => void remove(demo)} className="text-slate-500 hover:text-red-300" aria-label={`Delete ${demo.title}`}>✕</button> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[11px] text-slate-500">No shared demos yet. Demos are shared with your team only, never publicly.</p>
      )}
    </Card>
  );
}

function SharedWorkspaces({ isAdmin, reload, setNote }: { isAdmin: boolean; reload: () => Promise<void>; setNote: (text?: string) => void }) {
  const [items, setItems] = useState<SharedWorkspace[]>([]);
  const load = useCallback(async () => {
    const response = await team<{ workspaces?: SharedWorkspace[] }>('workspaces.list');
    if (response.ok) setItems(response.workspaces ?? []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const remove = async (item: SharedWorkspace) => {
    const response = await team('workspaces.remove', { id: item.id });
    if (!response.ok) setNote(response.error);
    await Promise.all([load(), reload()]);
  };
  return (
    <Card title="Shared workspaces" right={<span className="text-[11px] text-slate-400">{items.length}</span>}>
      {items.length ? (
        <ul className="space-y-1.5">
          {items.map((item) => (
            <li key={item.id} className="flex items-center gap-2 rounded-lg border border-white/10 bg-slate-900/60 px-3 py-2 text-xs">
              <span className="min-w-0 flex-1" title={item.tabs.join('\n')}>
                <span className="block truncate text-slate-200">{item.title}</span>
                <span className="text-[10px] text-slate-500">{item.tabs.length} tabs · {item.author}</span>
              </span>
              <button onClick={() => void openWorkspace(item.tabs)} className="text-brand-100 hover:text-white">Open</button>
              {item.mine || isAdmin ? <button onClick={() => void remove(item)} className="text-slate-500 hover:text-red-300" aria-label={`Delete ${item.title}`}>✕</button> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[11px] text-slate-500">Save tabs under Workspaces on the Demo tab, then press Share to add them here.</p>
      )}
    </Card>
  );
}

function Dashboard() {
  const [usage, setUsage] = useState<Usage | undefined>();
  const [error, setError] = useState<string | undefined>();
  useEffect(() => {
    void (async () => {
      await team('usage.sync');
      const response = await team<Usage>('usage.dashboard', { days: 7 });
      if (response.ok) setUsage(response);
      else setError(response.error);
    })();
  }, []);
  if (error) return <Card title="Usage, last 7 days"><p className="text-xs text-red-300">{error}</p></Card>;
  if (!usage) return <Card title="Usage, last 7 days"><p className="text-xs text-slate-500">Loading…</p></Card>;

  const dates = [...usage.dates].reverse();
  const rows = usage.members.map((member) => {
    const byDate = new Map(member.days.map((day) => [day.date, day]));
    const sum = (field: keyof Omit<UsageDay, 'date'>) => member.days.reduce((total, day) => total + day[field], 0);
    return { ...member, byDate, tracked: sum('trackedMinutes'), billable: sum('billableMinutes'), sessions: sum('debugSessions'), critical: sum('criticalIssues'), warnings: sum('warningIssues') };
  });
  const peak = Math.max(1, ...rows.flatMap((row) => dates.map((date) => row.byDate.get(date)?.trackedMinutes ?? 0)));

  return (
    <Card title="Usage, last 7 days" right={<span className="text-[11px] text-slate-500">{usage.isAdmin ? 'Whole team' : 'Only you (admins see everyone)'}</span>}>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500">No activity shared yet. Totals appear after someone tracks time or runs a performance check.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <li key={row.id} className="text-xs">
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate font-medium text-slate-200">{row.name}</span>
                <span className="shrink-0 text-slate-400">{hours(row.tracked)} tracked · {hours(row.billable)} billable</span>
              </div>
              <div className="mt-1 flex h-8 items-end gap-1" aria-label={`Hours tracked per day by ${row.name}`}>
                {dates.map((date) => {
                  const minutes = row.byDate.get(date)?.trackedMinutes ?? 0;
                  return (
                    <div key={date} className="flex-1 rounded-sm bg-brand-300/70" style={{ height: `${Math.max(4, (minutes / peak) * 100)}%`, opacity: minutes ? 1 : 0.2 }} title={`${date}: ${hours(minutes)}`} />
                  );
                })}
              </div>
              <div className="mt-1 text-[10px] text-slate-500">
                {row.sessions} performance checks · <span className={row.critical ? 'text-red-300' : ''}>{row.critical} critical</span> · {row.warnings} warnings
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function TeamSection({ teamEnabled }: { teamEnabled: boolean }) {
  const [state, setState] = useState<TeamState | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [note, setNote] = useState<string | undefined>();

  const reload = useCallback(async () => {
    const response = await team<TeamState>('me');
    if (response.ok) {
      setState(response);
      setError(undefined);
    } else setError(response.error);
  }, []);
  useEffect(() => {
    if (teamEnabled) void reload();
  }, [teamEnabled, reload]);

  if (!teamEnabled) return <Upsell />;
  if (error && !state) {
    return (
      <Card title="Team">
        <p className="text-xs text-red-300">{error}</p>
        <button onClick={() => void reload()} className="mt-2 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-200">Try again</button>
      </Card>
    );
  }
  if (!state) return <Card title="Team"><p className="text-xs text-slate-500">Loading your team…</p></Card>;

  return (
    <>
      {note ? (
        <p className="rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-slate-200" role="status">
          {note} <button onClick={() => setNote(undefined)} className="float-right text-slate-500" aria-label="Dismiss">✕</button>
        </p>
      ) : null}
      {state.me.isAdmin ? <Onboarding state={state} /> : null}
      <Dashboard />
      <DemoLibrary reload={reload} setNote={setNote} />
      <SharedWorkspaces isAdmin={state.me.isAdmin} reload={reload} setNote={setNote} />
      <Members key={state.me.name} state={state} reload={reload} setNote={setNote} />
      <Rules key={JSON.stringify(state.policy)} state={state} reload={reload} setNote={setNote} />
    </>
  );
}
