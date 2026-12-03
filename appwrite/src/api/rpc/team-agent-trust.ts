import { tableSpec } from '../../schema/tables.ts';
import type { Ctx } from '../context.ts';
import type { Engine } from '../engine.ts';
import { ApiError } from '../errors.ts';

const TEAMS = tableSpec('teams');
const AUDIT = tableSpec('vault_audit_log');

type Json = Record<string, unknown>;

/**
 * A team admin allows or blocks agent trust for the team's vaults. The column is closed to direct
 * row updates, so this is the only way to change it, and each change is written to the team audit
 * log as the caller. engine runs as definer; ctx is the caller.
 */
export async function setTeamAgentTrust(ctx: Ctx, engine: Engine, args: Json): Promise<Json> {
  const uid = ctx.requireUid();
  const teamId = typeof args.p_team_id === 'string' ? args.p_team_id : null;
  if (teamId === null || !(await ctx.isTeamAdmin(teamId, uid))) throw new ApiError('42501', 'only a team admin can change agent trust for the team');
  if (typeof args.p_allowed !== 'boolean') throw new ApiError('22023', 'p_allowed must be true or false');
  const allowed = args.p_allowed;
  const team = await ctx.uow.get(TEAMS, teamId);
  if (team === null) throw new ApiError('42501', 'only a team admin can change agent trust for the team');
  if ((team.agent_trust_allowed === true) !== allowed) {
    await engine.updateRow(TEAMS, team, { agent_trust_allowed: allowed, updated_at: ctx.uow.nowIso() });
    await engine.insertRow(AUDIT, {
      team_id: teamId,
      team_vault_id: null,
      actor_id: uid,
      actor_email: (await ctx.callerEmail()) ?? '',
      action: allowed ? 'agent_trust_allowed' : 'agent_trust_blocked',
      target_type: 'team',
      target_id: teamId,
      target_name: team.name,
      details: {},
    });
  }
  return { team_id: teamId, agent_trust_allowed: allowed };
}
