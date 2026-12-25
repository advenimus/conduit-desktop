import { tableSpec } from '../schema/tables.ts';
import { ApiError } from './errors.ts';
import type { Filter, Row } from './filters.ts';
import type { UnitOfWork } from './uow.ts';

export type Role = 'authenticated' | 'service' | 'anon';

export interface Caller {
  role: Role;
  uid: string | null;
  email: string | null;
  /** Looks the email up on first use when `email` was not known up front. */
  loadEmail?: () => Promise<string | null>;
  /** Client IP Appwrite saw, for the abuse check. */
  ip?: string | null;
}

/** What Appwrite says about an account. */
export interface NewUser {
  $id: string;
  $createdAt: string;
  email?: string;
  name?: string;
  prefs?: Record<string, unknown>;
}

/** Looks up users outside the database (Appwrite Users API, or a fake in tests). */
export interface Directory {
  exists(userId: string): Promise<boolean>;
  emails(userIds: readonly string[]): Promise<Map<string, string>>;
  /** True only when Appwrite says that no account has this ID; a failed read throws. */
  isGone(userId: string): Promise<boolean>;
  /** The accounts made at this time or later that are not blocked. */
  openSince(time: string): Promise<NewUser[]>;
}

const T = {
  teams: tableSpec('teams'),
  team_members: tableSpec('team_members'),
  team_vaults: tableSpec('team_vaults'),
  team_vault_members: tableSpec('team_vault_members'),
  vault_entries: tableSpec('vault_entries'),
  vault_folders: tableSpec('vault_folders'),
  vault_password_history: tableSpec('vault_password_history'),
  user_profiles: tableSpec('user_profiles'),
  tiers: tableSpec('tiers'),
  app_config: tableSpec('app_config'),
};

/** The Postgres helper functions (is_team_member, is_team_vault_admin, ...) over one unit of work. */
export class Ctx {
  readonly caller: Caller;
  readonly uow: UnitOfWork;
  readonly directory: Directory;

  constructor(caller: Caller, uow: UnitOfWork, directory: Directory) {
    this.caller = caller;
    this.uow = uow;
    this.directory = directory;
  }

  /** SECURITY DEFINER: same caller identity, but row rules and user-only guards no longer apply. */
  definer(): Ctx {
    return new Ctx({ ...this.caller, role: 'service' }, this.uow, this.directory);
  }

  private emailLookup: Promise<string | null> | null = null;

  /** auth.email(): the caller's confirmed account address, or null. */
  callerEmail(): Promise<string | null> {
    if (this.caller.email !== null || !this.caller.loadEmail) return Promise.resolve(this.caller.email);
    return (this.emailLookup ??= this.caller.loadEmail());
  }

  get uid(): string | null {
    return this.caller.uid;
  }

  get isService(): boolean {
    return this.caller.role === 'service';
  }

  /** auth.uid() for user-only paths; 28000 when signed out. */
  requireUid(): string {
    if (!this.caller.uid) throw new ApiError('28000', 'not authenticated');
    return this.caller.uid;
  }

  async teamRole(teamId: unknown, userId: unknown): Promise<string | null> {
    if (typeof teamId !== 'string' || typeof userId !== 'string') return null;
    const m = await this.uow.first(T.team_members, [
      { column: 'team_id', op: 'eq', value: teamId },
      { column: 'user_id', op: 'eq', value: userId },
    ]);
    return (m?.role as string | undefined) ?? null;
  }

  async isTeamMember(teamId: unknown, userId: unknown): Promise<boolean> {
    return (await this.teamRole(teamId, userId)) !== null;
  }

  async isTeamAdmin(teamId: unknown, userId: unknown): Promise<boolean> {
    return (await this.teamRole(teamId, userId)) === 'admin';
  }

  /** Who may hold vaults of a team: its members, and its owner also once the plan has ended, as nobody else has a key by then. */
  private async vaultHolders(teamId: string): Promise<ReadonlySet<unknown>> {
    const [team, members] = await Promise.all([
      this.uow.get(T.teams, teamId),
      this.uow.list(T.team_members, [{ column: 'team_id', op: 'eq', value: teamId }]),
    ]);
    return new Set([...members.map((m) => m.user_id), ...(team ? [team.owner_id] : [])]);
  }

  async mayHoldVaults(teamId: unknown, userId: unknown): Promise<boolean> {
    return typeof teamId === 'string' && (await this.vaultHolders(teamId)).has(userId);
  }

  async teamVault(vaultId: unknown): Promise<Row | null> {
    return typeof vaultId === 'string' ? this.uow.get(T.team_vaults, vaultId) : null;
  }

  /** Vault role, only while the user may hold vaults of its team. */
  async vaultRole(vaultId: unknown, userId: unknown): Promise<string | null> {
    if (typeof vaultId !== 'string' || typeof userId !== 'string') return null;
    const m = await this.uow.first(T.team_vault_members, [
      { column: 'team_vault_id', op: 'eq', value: vaultId },
      { column: 'user_id', op: 'eq', value: userId },
    ]);
    if (!m) return null;
    const vault = await this.teamVault(vaultId);
    if (!vault || !(await this.mayHoldVaults(vault.team_id, userId))) return null;
    return m.role as string;
  }

  /** Everyone with a role in the vault, by the same rule as vaultRole. */
  async vaultMembers(vaultId: string): Promise<Map<string, string>> {
    const vault = await this.teamVault(vaultId);
    if (!vault) return new Map();
    const holders = await this.vaultHolders(vault.team_id as string);
    const members = await this.uow.list(T.team_vault_members, [{ column: 'team_vault_id', op: 'eq', value: vaultId }]);
    return new Map(members.filter((m) => holders.has(m.user_id)).map((m) => [m.user_id as string, m.role as string]));
  }

  async isVaultMember(vaultId: unknown, userId: unknown): Promise<boolean> {
    return (await this.vaultRole(vaultId, userId)) !== null;
  }

  async isVaultAdmin(vaultId: unknown, userId: unknown): Promise<boolean> {
    return (await this.vaultRole(vaultId, userId)) === 'admin';
  }

  /** Who else is in a vault, and with which rights, is decided by its admins on the team: an owner without a seat only uses it. */
  async managesVault(vaultId: unknown, userId: unknown): Promise<boolean> {
    return (await this.isVaultAdmin(vaultId, userId)) && (await this.isTeamMember((await this.teamVault(vaultId))?.team_id, userId));
  }

  async vaultHasMembers(vaultId: unknown): Promise<boolean> {
    if (typeof vaultId !== 'string') return false;
    return this.uow.exists(T.team_vault_members, [{ column: 'team_vault_id', op: 'eq', value: vaultId }]);
  }

  /** Soft-deleted rows count, and so does password history, which outlives its entry. */
  async vaultHasContent(vaultId: unknown): Promise<boolean> {
    const inVault: Filter[] = [{ column: 'vault_id', op: 'eq', value: vaultId }];
    for (const table of [T.vault_entries, T.vault_folders, T.vault_password_history]) {
      if (await this.uow.exists(table, inVault)) return true;
    }
    return false;
  }

  /** Teams the caller belongs to (only those they administer, when asked). */
  async callerTeamIds(adminOnly = false): Promise<string[]> {
    if (this.caller.uid === null) return [];
    const rows = await this.uow.list(T.team_members, [
      { column: 'user_id', op: 'eq', value: this.caller.uid },
      ...(adminOnly ? [{ column: 'role', op: 'eq' as const, value: 'admin' }] : []),
    ]);
    return rows.map((r) => r.team_id as string);
  }

  /** Vaults with a team_vault_members row for the caller, still on the team or not. */
  async callerVaultIds(): Promise<string[]> {
    if (this.caller.uid === null) return [];
    const rows = await this.uow.list(T.team_vault_members, [{ column: 'user_id', op: 'eq', value: this.caller.uid }]);
    return rows.map((r) => r.team_vault_id as string);
  }

  async sharesTeamAsAdmin(adminId: unknown, memberId: unknown): Promise<boolean> {
    if (typeof adminId !== 'string' || typeof memberId !== 'string') return false;
    const adminTeams = await this.uow.list(T.team_members, [
      { column: 'user_id', op: 'eq', value: adminId },
      { column: 'role', op: 'eq', value: 'admin' },
    ]);
    for (const t of adminTeams) {
      if (await this.isTeamMember(t.team_id, memberId)) return true;
    }
    return false;
  }

  async profile(userId: unknown): Promise<Row | null> {
    return typeof userId === 'string' ? this.uow.get(T.user_profiles, userId) : null;
  }

  async tierOf(userId: unknown): Promise<Row | null> {
    const p = await this.profile(userId);
    return p?.tier_id ? this.uow.get(T.tiers, p.tier_id as string) : null;
  }

  async configValue(key: string): Promise<unknown> {
    const r = await this.uow.get(T.app_config, key);
    return r ? r.value : undefined;
  }

  async configInt(key: string, fallback: number): Promise<number> {
    const v = await this.configValue(key);
    return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : fallback;
  }
}
