/**
 * Client for the Team plan workspace (server/api/team.ts). The license key and
 * the anonymous install id identify the member; nothing else is sent.
 */

export type TeamPolicy = { protectedDatabases: string[]; allowAiDiagnosis: boolean; aiGatewayUrl?: string };

export const TEAM_POLICY_KEY = 'owb.team.policy';
export const DEFAULT_TEAM_POLICY: TeamPolicy = { protectedDatabases: [], allowAiDiagnosis: true };

export type TeamResult = { ok: boolean; error?: string } & Record<string, unknown>;

const ERRORS: Record<string, string> = {
  team_plan_required: 'Team features need a Team plan license.',
  team_store_not_configured: 'The team workspace isn’t set up on the server yet. Contact the developer at thauram@proton.me.',
  no_seat: 'This browser doesn’t hold one of the Team seats. Re-enter the Team key on the Plan tab.',
  removed: 'Your team admin removed this browser from the team.',
  admin_only: 'Only the team admin can do that.',
  not_yours: 'Only the person who shared it, or the team admin, can delete it.',
  library_full: 'The team library is full. Delete something old first.',
  rate_limited: 'Too many requests. Try again in a minute.'
};

/** Plain-language message for a server error code. */
export function teamErrorMessage(code: string | undefined): string {
  return (code && ERRORS[code]) ?? `Team request failed${code ? ` (${code})` : ''}.`;
}

export class TeamClient {
  constructor(
    private readonly url: string,
    private readonly licenseKey: () => Promise<string | undefined>,
    private readonly deviceId: () => Promise<string>,
    private readonly fetcher: typeof fetch = (...args) => fetch(...args)
  ) {}

  async call(action: string, data?: unknown): Promise<TeamResult> {
    const licenseKey = await this.licenseKey();
    if (!licenseKey) return { ok: false, error: teamErrorMessage('team_plan_required') };
    try {
      const response = await this.fetcher(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licenseKey, deviceId: await this.deviceId(), action, data })
      });
      const body = (await response.json().catch(() => ({}))) as TeamResult;
      if (!response.ok || body.ok === false) return { ...body, ok: false, error: teamErrorMessage(body.error) };
      return { ...body, ok: true };
    } catch {
      return { ok: false, error: 'Can’t reach the team server. Check your connection.' };
    }
  }
}

/** Database name matches a protected pattern ("*" = any characters, case-insensitive). */
export function isProtectedDatabase(db: string | undefined, patterns: readonly string[]): string | undefined {
  if (!db) return undefined;
  return patterns.find((pattern) => {
    const regex = new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
    return regex.test(db);
  });
}
