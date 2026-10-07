/**
 * Team workspace for the Team plan: members, admin controls, a shared demo
 * library, shared tab workspaces and a usage dashboard.
 *
 * Identity is the Team license itself: anyone holding the key and one of its
 * seats is a member. No accounts, emails or passwords. The first seat holder
 * is the admin until they hand the role over.
 *
 * Redis layout, per Whop membership id T:
 *   owb:T:members     HASH memberId → Member
 *   owb:T:removed     HASH memberId → { name, removedAt }
 *   owb:T:admin       memberId
 *   owb:T:policy      Policy JSON
 *   owb:T:demos       HASH id → DemoEntry
 *   owb:T:workspaces  HASH id → WorkspaceEntry
 *   owb:T:usage:DATE  HASH memberId → UsageDay   (expires after 40 days)
 */

import { parseHash, parseJson, redis as defaultRedis, storeConfigured } from './store.js';
import type { Membership } from './whop.js';

export type Member = { name: string; joinedAt: number; lastSeen: number; shareUsage: boolean };
export type Policy = { protectedDatabases: string[]; allowAiDiagnosis: boolean; aiGatewayUrl?: string };
export type DemoEntry = { id: string; title: string; payload: string; steps: number; author: string; authorId: string; createdAt: number };
export type WorkspaceEntry = { id: string; title: string; tabs: string[]; author: string; authorId: string; createdAt: number };
export type UsageDay = {
  date: string;
  trackedMinutes: number;
  billableMinutes: number;
  debugSessions: number;
  criticalIssues: number;
  warningIssues: number;
};

export const DEFAULT_POLICY: Policy = { protectedDatabases: [], allowAiDiagnosis: true };
const LIMITS = { demos: 200, workspaces: 100, payloadChars: 64_000, tabs: 30, urlChars: 2_000, title: 120, name: 60, patterns: 20 } as const;
const USAGE_TTL_SECONDS = 40 * 24 * 60 * 60;

export type TeamDeps = {
  redis: (...commands: Array<Array<string | number>>) => Promise<unknown[]>;
  now: () => number;
  newId: () => string;
};

export type TeamRequest = { action?: unknown; data?: unknown };
export type TeamResponse = { status: number; body: Record<string, unknown> };

const key = (team: string, part: string) => `owb:${team}:${part}`;

async function sha(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Opaque per-team member id: device ids double as seat credentials, so they never leave the server. */
export async function memberIdOf(team: string, deviceId: string): Promise<string> {
  return (await sha(`${team}:${deviceId}`)).slice(0, 16);
}

/** Whether a Team admin removed this device (it may not take a seat again). */
export async function isRemoved(team: string, deviceId: string): Promise<boolean> {
  if (!storeConfigured()) return false;
  try {
    const [exists] = await defaultRedis(['HEXISTS', key(team, 'removed'), await memberIdOf(team, deviceId)]);
    return exists === 1;
  } catch {
    return false; // fail open: never lock out a paying team over a store hiccup
  }
}

const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.trim() ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : undefined;

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(Math.round(value), 1_000_000) : 0);

function httpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > LIMITS.urlChars) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function sanitizePolicy(input: unknown): Policy {
  const raw = (input ?? {}) as Partial<Record<keyof Policy, unknown>>;
  const patterns = Array.isArray(raw.protectedDatabases) ? raw.protectedDatabases : [];
  const gateway = httpUrl(raw.aiGatewayUrl);
  return {
    protectedDatabases: [...new Set(patterns.map((item) => text(item, 80)).filter((item): item is string => Boolean(item)))].slice(0, LIMITS.patterns),
    allowAiDiagnosis: raw.allowAiDiagnosis !== false,
    ...(gateway?.startsWith('https://') ? { aiGatewayUrl: gateway } : {})
  };
}

function sanitizeUsage(input: unknown): UsageDay | undefined {
  const raw = (input ?? {}) as Record<string, unknown>;
  if (typeof raw.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)) return undefined;
  return {
    date: raw.date,
    trackedMinutes: Math.min(count(raw.trackedMinutes), 24 * 60),
    billableMinutes: Math.min(count(raw.billableMinutes), 24 * 60),
    debugSessions: count(raw.debugSessions),
    criticalIssues: count(raw.criticalIssues),
    warningIssues: count(raw.warningIssues)
  };
}

function lastDates(now: number, days: number): string[] {
  return Array.from({ length: days }, (_, i) => new Date(now - i * 86_400_000).toISOString().slice(0, 10));
}

/**
 * Handles one authenticated team call. The caller has already checked that
 * `membership` is a valid Team license and resolved `deviceId`.
 */
export async function handleTeam(membership: Membership, deviceId: string, request: TeamRequest, deps: TeamDeps): Promise<TeamResponse> {
  const ok = (body: Record<string, unknown> = {}): TeamResponse => ({ status: 200, body: { ok: true, ...body } });
  const fail = (error: string, status = 400): TeamResponse => ({ status, body: { ok: false, error } });

  if (membership.tier !== 'business') return fail('team_plan_required', 403);
  // Seats not stored (Whop key lacks member:manage) means seats aren't enforced: let members in.
  if (membership.seats.length > 0 && !membership.seats.includes(deviceId)) return fail('no_seat', 403);

  const team = membership.id;
  const me = await memberIdOf(team, deviceId);
  const { redis, now } = deps;
  const data = (request.data ?? {}) as Record<string, unknown>;

  const [removed, adminRaw, membersRaw] = await redis(['HEXISTS', key(team, 'removed'), me], ['GET', key(team, 'admin')], ['HGETALL', key(team, 'members')]);
  if (removed === 1) return fail('removed', 403);
  const members = parseHash<Member>(membersRaw);

  // First seat holder (usually the buyer) becomes admin.
  let admin = typeof adminRaw === 'string' ? adminRaw : undefined;
  if (!admin) {
    const first = membership.seats[0] ? await memberIdOf(team, membership.seats[0]) : me;
    await redis(['SET', key(team, 'admin'), first, 'NX']);
    admin = String((await redis(['GET', key(team, 'admin')]))[0] ?? first);
  }
  const isAdmin = admin === me;

  // Every call refreshes the caller's member record.
  const existing = members[me];
  const self: Member = existing
    ? { ...existing, lastSeen: now() }
    : { name: text(data.name, LIMITS.name) ?? `Member ${Object.keys(members).length + 1}`, joinedAt: now(), lastSeen: now(), shareUsage: true };
  members[me] = self;
  await redis(['HSET', key(team, 'members'), me, JSON.stringify(self)]);

  const requireAdmin = () => (isAdmin ? undefined : fail('admin_only', 403));
  const memberList = () =>
    Object.entries(members)
      .map(([id, member]) => ({ id, name: member.name, lastSeen: member.lastSeen, joinedAt: member.joinedAt, shareUsage: member.shareUsage, isAdmin: id === admin, isMe: id === me }))
      .sort((a, b) => a.joinedAt - b.joinedAt);

  switch (request.action) {
    case 'me': {
      const [policyRaw, demoCount, workspaceCount, removedRaw] = await redis(
        ['GET', key(team, 'policy')],
        ['HLEN', key(team, 'demos')],
        ['HLEN', key(team, 'workspaces')],
        ['HGETALL', key(team, 'removed')]
      );
      return ok({
        me: { id: me, name: self.name, shareUsage: self.shareUsage, isAdmin },
        seats: { used: membership.seats.length || Object.keys(members).length, limit: membership.seatLimit },
        members: memberList(),
        removed: isAdmin ? Object.entries(parseHash<{ name: string; removedAt: number }>(removedRaw)).map(([id, item]) => ({ id, ...item })) : [],
        policy: { ...DEFAULT_POLICY, ...parseJson<Partial<Policy>>(policyRaw, {}) },
        counts: { demos: Number(demoCount) || 0, workspaces: Number(workspaceCount) || 0 }
      });
    }

    case 'profile.set': {
      const next: Member = { ...self, name: text(data.name, LIMITS.name) ?? self.name, shareUsage: typeof data.shareUsage === 'boolean' ? data.shareUsage : self.shareUsage };
      await redis(['HSET', key(team, 'members'), me, JSON.stringify(next)]);
      return ok({ me: { id: me, name: next.name, shareUsage: next.shareUsage, isAdmin } });
    }

    case 'demos.list': {
      const [raw] = await redis(['HGETALL', key(team, 'demos')]);
      const demos = Object.values(parseHash<DemoEntry>(raw)).sort((a, b) => b.createdAt - a.createdAt);
      return ok({ demos: demos.map((demo) => ({ ...demo, mine: demo.authorId === me })) });
    }

    case 'demos.add': {
      const title = text(data.title, LIMITS.title);
      const payload = typeof data.payload === 'string' && /^[A-Za-z0-9_-]+$/.test(data.payload) && data.payload.length <= LIMITS.payloadChars ? data.payload : undefined;
      if (!title || !payload) return fail('bad_demo');
      const [size] = await redis(['HLEN', key(team, 'demos')]);
      if (Number(size) >= LIMITS.demos) return fail('library_full');
      const entry: DemoEntry = { id: deps.newId(), title, payload, steps: count(data.steps), author: self.name, authorId: me, createdAt: now() };
      await redis(['HSET', key(team, 'demos'), entry.id, JSON.stringify(entry)]);
      return ok({ demo: entry });
    }

    case 'demos.remove':
    case 'workspaces.remove': {
      const part = request.action === 'demos.remove' ? 'demos' : 'workspaces';
      const id = text(data.id, 64);
      if (!id) return fail('bad_id');
      const [raw] = await redis(['HGET', key(team, part), id]);
      const entry = parseJson<{ authorId?: string } | undefined>(raw, undefined);
      if (!entry) return ok();
      if (entry.authorId !== me && !isAdmin) return fail('not_yours', 403);
      await redis(['HDEL', key(team, part), id]);
      return ok();
    }

    case 'workspaces.list': {
      const [raw] = await redis(['HGETALL', key(team, 'workspaces')]);
      const workspaces = Object.values(parseHash<WorkspaceEntry>(raw)).sort((a, b) => b.createdAt - a.createdAt);
      return ok({ workspaces: workspaces.map((workspace) => ({ ...workspace, mine: workspace.authorId === me })) });
    }

    case 'workspaces.add': {
      const title = text(data.title, LIMITS.title);
      const tabs = (Array.isArray(data.tabs) ? data.tabs : []).map(httpUrl).filter((url): url is string => Boolean(url)).slice(0, LIMITS.tabs);
      if (!title || tabs.length === 0) return fail('bad_workspace');
      const [size] = await redis(['HLEN', key(team, 'workspaces')]);
      if (Number(size) >= LIMITS.workspaces) return fail('library_full');
      const entry: WorkspaceEntry = { id: deps.newId(), title, tabs, author: self.name, authorId: me, createdAt: now() };
      await redis(['HSET', key(team, 'workspaces'), entry.id, JSON.stringify(entry)]);
      return ok({ workspace: entry });
    }

    case 'usage.report': {
      if (!self.shareUsage) return ok({ skipped: true });
      const days = (Array.isArray(data.days) ? data.days : []).slice(0, 7).map(sanitizeUsage).filter((day): day is UsageDay => Boolean(day));
      const commands = days.flatMap((day) => [
        ['HSET', key(team, `usage:${day.date}`), me, JSON.stringify(day)],
        ['EXPIRE', key(team, `usage:${day.date}`), USAGE_TTL_SECONDS]
      ]);
      if (commands.length) await redis(...commands);
      return ok({ stored: days.length });
    }

    case 'usage.dashboard': {
      const span = Math.min(Math.max(count(data.days) || 7, 1), 30);
      const dates = lastDates(now(), span);
      const rows = await redis(...dates.map((date) => ['HGETALL', key(team, `usage:${date}`)]));
      // Admins see everyone who shares; members see only themselves.
      const visible = (id: string) => isAdmin || id === me;
      const perMember = new Map<string, { id: string; name: string; days: UsageDay[] }>();
      rows.forEach((raw) => {
        for (const [id, day] of Object.entries(parseHash<UsageDay>(raw))) {
          if (!visible(id)) continue;
          const entry = perMember.get(id) ?? { id, name: members[id]?.name ?? 'Former member', days: [] };
          entry.days.push(day);
          perMember.set(id, entry);
        }
      });
      return ok({ dates, isAdmin, members: [...perMember.values()] });
    }

    case 'policy.set': {
      const denied = requireAdmin();
      if (denied) return denied;
      const policy = sanitizePolicy(data.policy);
      await redis(['SET', key(team, 'policy'), JSON.stringify(policy)]);
      return ok({ policy });
    }

    case 'member.remove': {
      const denied = requireAdmin();
      if (denied) return denied;
      const target = text(data.memberId, 32);
      if (!target || target === me) return fail('bad_member');
      // Free the Whop seat held by that device; device ids are only known server-side.
      const hashes = await Promise.all(membership.seats.map(async (device) => [device, await memberIdOf(team, device)] as const));
      const device = hashes.find(([, id]) => id === target)?.[0];
      if (device) await membership.saveSeats(membership.seats.filter((id) => id !== device));
      await redis(
        ['HSET', key(team, 'removed'), target, JSON.stringify({ name: members[target]?.name ?? 'Member', removedAt: now() })],
        ['HDEL', key(team, 'members'), target]
      );
      return ok({ seatFreed: Boolean(device) });
    }

    case 'member.restore': {
      const denied = requireAdmin();
      if (denied) return denied;
      const target = text(data.memberId, 32);
      if (!target) return fail('bad_member');
      await redis(['HDEL', key(team, 'removed'), target]);
      return ok();
    }

    case 'admin.transfer': {
      const denied = requireAdmin();
      if (denied) return denied;
      const target = text(data.memberId, 32);
      if (!target || !members[target]) return fail('bad_member');
      await redis(['SET', key(team, 'admin'), target]);
      return ok();
    }

    default:
      return fail('unknown_action');
  }
}
