import { AppwriteException } from 'node-appwrite';
import type { Users } from 'node-appwrite';
import type { VaultTeams } from '../../src/runtime/services.ts';

interface Membership {
  $id: string;
  userId: string;
  roles: string[];
  confirm: boolean;
}

const fail = (code: number, type: string) => new AppwriteException(type, code, type);

/** A stand-in for the Appwrite 2.3 Teams service, as a server key and a signed-in account meet it. */
export class FakeTeams {
  private readonly teams = new Map<string, Membership[]>();
  private readonly accounts: { has(userId: string): boolean };
  private serial = 0;
  down = false;
  /** Who read each team's rows after every change, oldest first. */
  readonly history: Record<string, string>[] = [];
  /** Runs before a membership is added, as another request may finish in between. */
  beforeAdd: (() => Promise<void>) | null = null;

  constructor(accounts: { has(userId: string): boolean }) {
    this.accounts = accounts;
  }

  readonly service = {
    create: async ({ teamId }: { teamId: string }) => {
      this.reach();
      if (this.teams.has(teamId)) throw fail(409, 'team_already_exists');
      this.teams.set(teamId, []);
    },
    listMemberships: async ({ teamId, queries = [] }: { teamId: string; queries?: string[] }) => {
      const all = this.team(teamId);
      const value = (method: string) => queries.map((q) => JSON.parse(q)).find((q) => q.method === method)?.values[0];
      const from = value('cursorAfter') ? all.findIndex((m) => m.$id === value('cursorAfter')) + 1 : 0;
      const wanted = all.slice(from).filter((m) => value('equal') === undefined || m.userId === value('equal'));
      const page = wanted.slice(0, value('limit') ?? 25);
      return { total: all.length, memberships: page.map((m) => ({ ...m, roles: [...m.roles], userId: this.accounts.has(m.userId) ? m.userId : '' })) };
    },
    createMembership: async ({ teamId, userId, roles }: { teamId: string; userId: string; roles: string[] }) => {
      const run = this.beforeAdd;
      this.beforeAdd = null;
      await run?.();
      const team = this.team(teamId);
      if (!this.accounts.has(userId)) throw fail(404, 'user_not_found');
      const existing = team.find((m) => m.userId === userId);
      if (existing?.confirm) throw fail(409, 'membership_already_confirmed');
      if (existing) existing.confirm = true;
      else this.join(teamId, userId, roles);
    },
    updateMembership: async ({ teamId, membershipId, roles }: { teamId: string; membershipId: string; roles: string[] }) => {
      this.member(teamId, membershipId).roles = roles;
      this.history.push(this.readers(teamId));
    },
    deleteMembership: async ({ teamId, membershipId }: { teamId: string; membershipId: string }) => {
      const gone = this.member(teamId, membershipId);
      if (!this.accounts.has(gone.userId)) throw fail(404, 'user_not_found');
      this.teams.set(teamId, this.team(teamId).filter((m) => m !== gone));
      this.history.push(this.readers(teamId));
    },
  } as unknown as VaultTeams;

  readonly users = {
    listMemberships: async ({ userId, queries = [] }: { userId: string; queries?: string[] }) => {
      this.reach();
      if (!this.accounts.has(userId)) throw fail(404, 'user_not_found');
      const all = [...this.teams].flatMap(([teamId, members]) => members.filter((m) => m.userId === userId).map((m) => ({ ...m, teamId })));
      const value = (method: string) => queries.map((q) => JSON.parse(q)).find((q) => q.method === method)?.values[0];
      // Unlike the list of a team, this one answers a cursor with an error.
      if (value('cursorAfter') !== undefined) throw fail(500, 'general_unknown');
      const from = value('offset') ?? 0;
      return { total: 0, memberships: all.slice(from, from + (value('limit') ?? 25)) };
    },
  } as unknown as Pick<Users, 'listMemberships'>;

  /** A signed-in account makes a team; Appwrite makes it the owner. */
  makeAs(userId: string, teamId: string): void {
    if (this.teams.has(teamId)) throw fail(409, 'team_already_exists');
    this.teams.set(teamId, []);
    this.join(teamId, userId, ['owner']);
  }

  join(teamId: string, userId: string, roles: string[], confirm = true): void {
    this.team(teamId).push({ $id: `m${(this.serial += 1)}`, userId, roles, confirm });
  }

  /** Appwrite clears the memberships of a deleted account later, if its worker runs. */
  forget(userId: string): void {
    for (const [id, members] of this.teams) this.teams.set(id, members.filter((m) => m.userId !== userId));
  }

  /** The accounts that read rows for `team:<id>`, with their roles. */
  readers(teamId: string): Record<string, string> {
    return Object.fromEntries((this.teams.get(teamId) ?? []).filter((m) => m.confirm).map((m) => [m.userId, m.roles.join(',')]));
  }

  exists(teamId: string): boolean {
    return this.teams.has(teamId);
  }

  private reach(): void {
    if (this.down) throw fail(503, 'general_service_unavailable');
  }

  private team(teamId: string): Membership[] {
    this.reach();
    const team = this.teams.get(teamId);
    if (!team) throw fail(404, 'team_not_found');
    return team;
  }

  private member(teamId: string, membershipId: string): Membership {
    const member = this.team(teamId).find((m) => m.$id === membershipId);
    if (!member) throw fail(404, 'team_invite_not_found');
    return member;
  }
}
