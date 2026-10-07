import { describe, expect, it } from 'vitest';
import { handleTeam, memberIdOf, sanitizePolicy, type TeamDeps } from '../../server/lib/team';
import type { Membership } from '../../server/lib/whop';

/** In-memory stand-in for the handful of Redis commands the team store uses. */
function fakeRedis() {
  const strings = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();
  const hash = (key: string) => hashes.get(key) ?? hashes.set(key, new Map()).get(key)!;
  const run = (command: Array<string | number>): unknown => {
    const [name, key, ...args] = command.map(String);
    switch (name) {
      case 'GET': return strings.get(key) ?? null;
      case 'SET':
        if (args[1] === 'NX' && strings.has(key)) return null;
        strings.set(key, args[0]);
        return 'OK';
      case 'HSET': hash(key).set(args[0], args[1]); return 1;
      case 'HGET': return hash(key).get(args[0]) ?? null;
      case 'HDEL': return Number(hash(key).delete(args[0]));
      case 'HLEN': return hash(key).size;
      case 'HEXISTS': return Number(hash(key).has(args[0]));
      case 'HGETALL': return [...hash(key)].flat();
      case 'EXPIRE': return 1;
      default: throw new Error(`unsupported ${name}`);
    }
  };
  return async (...commands: Array<Array<string | number>>) => commands.map(run);
}

const OWNER = 'owner-device-0000000001';
const MATE = 'mate-device-00000000002';

function setup() {
  const seats = [OWNER, MATE];
  const membership: Membership = {
    id: 'mem_team1',
    tier: 'business',
    seats,
    seatLimit: 5,
    saveSeats: async (next) => {
      seats.splice(0, seats.length, ...next);
      return true;
    }
  };
  let n = 0;
  const deps: TeamDeps = { redis: fakeRedis(), now: () => Date.UTC(2026, 9, 7, 12), newId: () => `id${++n}` };
  const call = (device: string, action: string, data?: unknown) => handleTeam(membership, device, { action, data }, deps);
  return { membership, seats, call };
}

describe('team workspace', () => {
  it('makes the first seat holder admin, even if a teammate calls first', async () => {
    const { call } = setup();
    const mate = await call(MATE, 'me', { name: 'Wanjiru' });
    expect((mate.body.me as { isAdmin: boolean }).isAdmin).toBe(false);
    const owner = await call(OWNER, 'me');
    expect((owner.body.me as { isAdmin: boolean }).isAdmin).toBe(true);
    expect((owner.body.members as unknown[]).length).toBe(2);
  });

  it('shares demos and only lets the author or admin delete them', async () => {
    const { call } = setup();
    await call(OWNER, 'me');
    const added = await call(OWNER, 'demos.add', { title: 'Sales flow', payload: 'abc_-123', steps: 4 });
    const id = (added.body.demo as { id: string }).id;
    expect((await call(MATE, 'demos.remove', { id })).status).toBe(403);
    const list = await call(MATE, 'demos.list');
    expect((list.body.demos as Array<{ title: string; mine: boolean }>)[0]).toMatchObject({ title: 'Sales flow', mine: false });
    expect((await call(OWNER, 'demos.remove', { id })).body.ok).toBe(true);
    expect((await call(OWNER, 'demos.add', { title: 'x', payload: 'not base64url!' })).body.error).toBe('bad_demo');
  });

  it('keeps only http(s) tabs in shared workspaces', async () => {
    const { call } = setup();
    const added = await call(MATE, 'workspaces.add', { title: 'Month end', tabs: ['https://acme.odoo.com/odoo/accounting', 'javascript:alert(1)', 'chrome://settings'] });
    expect((added.body.workspace as { tabs: string[] }).tabs).toEqual(['https://acme.odoo.com/odoo/accounting']);
  });

  it('shows admins the whole team usage and members only their own', async () => {
    const { call } = setup();
    await call(OWNER, 'me');
    const day = { date: '2026-10-07', trackedMinutes: 90, billableMinutes: 60, debugSessions: 2, criticalIssues: 1, warningIssues: 3 };
    await call(MATE, 'usage.report', { days: [day] });
    await call(OWNER, 'usage.report', { days: [{ ...day, trackedMinutes: 30 }] });
    const admin = await call(OWNER, 'usage.dashboard', { days: 7 });
    expect((admin.body.members as unknown[]).length).toBe(2);
    const mate = await call(MATE, 'usage.dashboard', { days: 7 });
    expect((mate.body.members as Array<{ days: Array<{ trackedMinutes: number }> }>)).toHaveLength(1);
    expect((mate.body.members as Array<{ days: Array<{ trackedMinutes: number }> }>)[0].days[0].trackedMinutes).toBe(90);
  });

  it('respects a member opting out of usage sharing', async () => {
    const { call } = setup();
    await call(MATE, 'profile.set', { shareUsage: false });
    expect((await call(MATE, 'usage.report', { days: [{ date: '2026-10-07' }] })).body.skipped).toBe(true);
  });

  it('lets only the admin set policy, remove members and transfer the role', async () => {
    const { call, seats, membership } = setup();
    await call(OWNER, 'me');
    expect((await call(MATE, 'policy.set', { policy: {} })).status).toBe(403);
    const policy = await call(OWNER, 'policy.set', { policy: { protectedDatabases: ['*-prod', '*-prod', ''], aiGatewayUrl: 'http://insecure' } });
    expect(policy.body.policy).toEqual({ protectedDatabases: ['*-prod'], allowAiDiagnosis: true });

    const mateId = await memberIdOf(membership.id, MATE);
    expect((await call(OWNER, 'member.remove', { memberId: mateId })).body.seatFreed).toBe(true);
    expect(seats).toEqual([OWNER]);
    // Removed: blocked even if they still hold the key.
    seats.push(MATE);
    expect((await call(MATE, 'me')).body.error).toBe('removed');
    await call(OWNER, 'member.restore', { memberId: mateId });
    await call(MATE, 'me');
    expect((await call(OWNER, 'admin.transfer', { memberId: mateId })).body.ok).toBe(true);
    expect(((await call(MATE, 'me')).body.me as { isAdmin: boolean }).isAdmin).toBe(true);
  });

  it('rejects Pro licenses and devices without a seat', async () => {
    const { call, membership } = setup();
    expect((await call('stranger-device-00000003', 'me')).body.error).toBe('no_seat');
    membership.tier = 'pro';
    expect((await call(OWNER, 'me')).status).toBe(403);
  });

  it('sanitizes policies', () => {
    expect(sanitizePolicy({ allowAiDiagnosis: false, aiGatewayUrl: 'https://ai.example.com/x' })).toEqual({
      protectedDatabases: [],
      allowAiDiagnosis: false,
      aiGatewayUrl: 'https://ai.example.com/x'
    });
  });
});
