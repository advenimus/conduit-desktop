/**
 * Team management service for the Electron main process.
 *
 * Provides team CRUD, membership management, invitation handling,
 * and audit logging. Follows the AuthService pattern.
 */

import type { ConduitDb } from '../backend/conduit-db.js';
import type { AuthService } from '../auth/auth-service.js';
import { getEnvConfig } from '../env-config.js';
import { postInviteAccept } from './invite-accept.js';

// ---------- Types ----------

export interface Team {
  id: string;
  name: string;
  slug: string;
  owner_id: string;
  max_seats: number;
  created_at: string;
  updated_at: string;
  /** Whether a team admin lets members trust the team's vaults for agents; null on a team older than the setting. */
  agent_trust_allowed?: boolean | null;
  /** Whether a team admin lets agents save team memories; null on a team older than the setting, which means on. */
  agent_memory_allowed?: boolean | null;
}

export interface TeamMember {
  id: string;
  team_id: string;
  user_id: string;
  role: 'admin' | 'member';
  joined_at: string;
  user_email?: string;
  user_display_name?: string;
}

export interface TeamInvitation {
  id: string;
  team_id: string;
  email: string;
  invited_by: string;
  role: 'admin' | 'member';
  status: 'pending' | 'accepted' | 'declined' | 'expired';
  token: string;
  expires_at: string;
  created_at: string;
  responded_at: string | null;
  team_name?: string;
}

export interface TeamVaultSummary {
  id: string;
  team_id: string;
  name: string;
  description: string | null;
  created_by: string;
  member_count: number;
  created_at: string;
  updated_at: string;
}

export interface AuditLogEntry {
  id: string;
  team_id: string;
  team_vault_id: string | null;
  actor_id: string;
  actor_email: string;
  actor_display_name?: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  target_name: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

// ---------- Service ----------

/** An empty answer means there is nothing; a read that failed must not look like one. */
const readFailed = (what: string, error: { message: string }): Error => new Error(`Failed to read ${what}: ${error.message}`);

export class TeamService {
  private authService: AuthService;
  private readonly fetchImpl: typeof fetch;

  constructor(authService: AuthService, fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {
    this.authService = authService;
    this.fetchImpl = fetchImpl;
  }

  private getDb(): ConduitDb {
    return this.authService.getDb();
  }

  private getUserId(): string {
    const state = this.authService.getAuthState();
    if (!state.isAuthenticated || !state.user) {
      throw new Error('Not authenticated');
    }
    return state.user.id;
  }

  // ---------- Team queries ----------

  /** The user's team: the one their profile names, else the first they are on. Null only when there is none. */
  async getTeam(): Promise<Team | null> {
    const userId = this.getUserId();
    const db = this.getDb();

    const { data: profile, error: profileError } = await db
      .from('user_profiles')
      .select('primary_team_id')
      .eq('id', userId)
      .maybeSingle();
    if (profileError) throw readFailed('your profile', profileError);

    let teamId = profile?.primary_team_id;
    if (!teamId) {
      const { data: membership, error: memberError } = await db
        .from('team_members')
        .select('team_id')
        .eq('user_id', userId)
        .limit(1)
        .maybeSingle();
      if (memberError) throw readFailed('your team', memberError);
      if (!membership) return null;
      teamId = membership.team_id;
    }

    const { data: team, error: teamError } = await db.from('teams').select('*').eq('id', teamId).maybeSingle();
    if (teamError) throw readFailed('your team', teamError);
    return team ?? null;
  }

  /** Get all members of the user's team. */
  async getMembers(): Promise<TeamMember[]> {
    const team = await this.getTeam();
    if (!team) return [];

    const db = this.getDb();
    const { data: members, error } = await db
      .rpc('get_team_members_with_email', { p_team_id: team.id });

    if (error) throw readFailed('the team members', error);

    return ((members ?? []) as Record<string, unknown>[]).map((m) => ({
      id: m.id as string,
      team_id: m.team_id as string,
      user_id: m.user_id as string,
      role: m.role as 'admin' | 'member',
      joined_at: m.joined_at as string,
      user_email: m.user_email as string | undefined,
      user_display_name: m.user_display_name as string | undefined,
    }));
  }

  /** Get the current user's role in their team. */
  async getMyRole(): Promise<'admin' | 'member' | null> {
    const team = await this.getTeam();
    if (!team) return null;

    const userId = this.getUserId();
    const db = this.getDb();

    const { data, error } = await db
      .from('team_members')
      .select('role')
      .eq('team_id', team.id)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw readFailed('your role on the team', error);

    return (data?.role as 'admin' | 'member') ?? null;
  }

  // ---------- Invitations ----------

  /** Get pending invitations for the current user (by email). */
  async getPendingInvitations(): Promise<TeamInvitation[]> {
    const state = this.authService.getAuthState();
    if (!state.isAuthenticated || !state.user) return [];

    const db = this.getDb();
    const { data, error } = await db
      .from('team_invitations')
      .select(`
        *,
        team:teams ( name )
      `)
      .eq('email', state.user.email)
      .eq('status', 'pending')
      .gt('expires_at', new Date().toISOString());

    if (error) throw readFailed('the invitations', error);

    return (data ?? []).map((inv: Record<string, unknown>) => ({
      ...inv,
      team_name: (inv.team as Record<string, unknown> | null)?.name as string | undefined,
    })) as TeamInvitation[];
  }

  /**
   * Accept a team invitation through the website route (docs/PLAN_ENFORCEMENT.md 2.8, 4.9): it
   * adds the member with the service role, reserves the seat, updates billing and the plan. The
   * app only checks the invitation is pending and addressed to this account.
   */
  async acceptInvitation(invitationId: string): Promise<void> {
    const db = this.getDb();
    this.getUserId();

    const { data: invitation, error: fetchError } = await db
      .from('team_invitations')
      .select('token, status, email')
      .eq('id', invitationId)
      .single();

    if (fetchError || !invitation) {
      throw new Error('Invitation not found');
    }

    if (invitation.status !== 'pending') {
      throw new Error(`Invitation already ${invitation.status}`);
    }

    // Defense-in-depth: verify the invitation email matches the current user
    const currentEmail = this.authService.getAuthState().user?.email;
    if (!currentEmail || invitation.email.toLowerCase() !== currentEmail.toLowerCase()) {
      throw new Error('This invitation was sent to a different email address');
    }

    const accessToken = await this.authService.getAccessToken();
    if (!accessToken) throw new Error('Not authenticated');
    await postInviteAccept(this.fetchImpl, getEnvConfig().websiteUrl, accessToken, invitation.token);

    try {
      await this.authService.refreshSession();
    } catch (err) {
      console.warn('[team-service] Profile refresh after joining a team failed:', err instanceof Error ? err.name : 'Error');
    }
  }

  /** Decline a team invitation. */
  async declineInvitation(invitationId: string): Promise<void> {
    const db = this.getDb();

    const { data, error } = await db
      .from('team_invitations')
      .update({
        status: 'declined',
        responded_at: new Date().toISOString(),
      })
      .eq('id', invitationId)
      .select('id')
      .maybeSingle();
    if (error) throw new Error(`Failed to decline the invitation: ${error.message}`);
    if (!data) throw new Error('This invitation is no longer open.');
  }

  // ---------- Team vaults ----------

  /** The vaults of the user's team, and every other team vault they are in: an owner keeps those of a team that ended. */
  async listTeamVaults(): Promise<TeamVaultSummary[]> {
    const db = this.getDb();
    const [ofTeam, own] = await Promise.all([this.vaultsOfTeam(db), this.ownVaults(db)]);
    const byId = new Map([...ofTeam, ...own].map((v) => [v.id as string, v]));
    const data = [...byId.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));

    // Fetch member counts for all vaults in one query
    const vaultIds = data.map((v: Record<string, unknown>) => v.id as string);
    const memberCounts = new Map<string, number>();
    if (vaultIds.length > 0) {
      const { data: members, error } = await db
        .from('team_vault_members')
        .select('team_vault_id')
        .in('team_vault_id', vaultIds);
      if (error) throw readFailed('the vault members', error);
      for (const m of (members ?? []) as { team_vault_id: string }[]) {
        memberCounts.set(m.team_vault_id, (memberCounts.get(m.team_vault_id) ?? 0) + 1);
      }
    }

    return data.map((v: Record<string, unknown>) => ({
      id: v.id as string,
      team_id: v.team_id as string,
      name: v.name as string,
      description: v.description as string | null,
      created_by: v.created_by as string,
      member_count: memberCounts.get(v.id as string) ?? 0,
      created_at: v.created_at as string,
      updated_at: v.updated_at as string,
    }));
  }

  private async vaultsOfTeam(db: ConduitDb): Promise<Record<string, unknown>[]> {
    const team = await this.getTeam();
    if (!team) return [];
    const { data, error } = await db.from('team_vaults').select('*').eq('team_id', team.id);
    if (error) throw readFailed('the team vaults', error);
    return data ?? [];
  }

  private async ownVaults(db: ConduitDb): Promise<Record<string, unknown>[]> {
    const { data, error } = await db.from('team_vault_members').select('team_vault_id, team_vaults(*)').eq('user_id', this.getUserId());
    if (error) throw readFailed('your team vaults', error);
    return ((data ?? []) as { team_vaults: Record<string, unknown> | null }[]).flatMap((m) => (m.team_vaults ? [m.team_vaults] : []));
  }

  // ---------- Audit ----------

  /** Records an audit event; rejects with the server's `code` when it refuses the row. */
  async recordAuditEvent(event: {
    teamId: string;
    teamVaultId?: string;
    action: string;
    targetType?: string;
    targetId?: string;
    targetName?: string;
    details?: Record<string, unknown>;
  }): Promise<void> {
    const state = this.authService.getAuthState();
    if (!state.isAuthenticated || !state.user) return;

    const db = this.getDb();
    const { error } = await db
      .from('vault_audit_log')
      .insert({
        team_id: event.teamId,
        team_vault_id: event.teamVaultId ?? null,
        actor_id: state.user.id,
        actor_email: state.user.email,
        action: event.action,
        target_type: event.targetType ?? null,
        target_id: event.targetId ?? null,
        target_name: event.targetName ?? null,
        details: event.details ?? {},
      });
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
  }

  /** Fetch audit log entries for the team. */
  async getAuditLog(params: {
    teamId: string;
    teamVaultId?: string;
    actions?: string[];
    limit?: number;
    offset?: number;
  }): Promise<AuditLogEntry[]> {
    const db = this.getDb();

    let query = db
      .from('vault_audit_log')
      .select('*')
      .eq('team_id', params.teamId)
      .order('created_at', { ascending: false })
      .range(params.offset ?? 0, (params.offset ?? 0) + (params.limit ?? 50) - 1);

    if (params.teamVaultId) {
      query = query.eq('team_vault_id', params.teamVaultId);
    }

    if (params.actions && params.actions.length > 0) {
      query = query.in('action', params.actions);
    }

    const { data, error } = await query;
    if (error) throw readFailed('the audit log', error);

    const entries = (data ?? []) as AuditLogEntry[];

    // Enrich entries with display names via team RPC (direct user_profiles blocked by RLS)
    const { data: teamMembers } = await db
      .rpc('get_team_members_with_email', { p_team_id: params.teamId });

    if (teamMembers) {
      const nameMap = new Map<string, string>();
      for (const tm of teamMembers as Record<string, unknown>[]) {
        if (tm.user_display_name) {
          nameMap.set(tm.user_id as string, tm.user_display_name as string);
        }
      }
      for (const entry of entries) {
        const name = nameMap.get(entry.actor_id);
        if (name) entry.actor_display_name = name;
      }
    }

    return entries;
  }
}
