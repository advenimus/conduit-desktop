import { tableSpec } from '../../schema/tables.ts';
import type { Ctx } from '../context.ts';
import type { Engine } from '../engine.ts';
import { ApiError } from '../errors.ts';

const TEAMS = tableSpec('teams');
const AUDIT = tableSpec('vault_audit_log');

type Json = Record<string, unknown>;

/** A team setting only a team admin changes; its column is closed to direct row updates. */
export interface TeamSwitch {
  readonly column: string;
  /** What a null column (a team made before it) means. */
  readonly whenNull: boolean;
  readonly allowedAction: string;
  readonly blockedAction: string;
  /** "agent trust", as in "only a team admin can change agent trust for the team". */
  readonly what: string;
}

/**
 * A team admin turns a team switch on or off. Each change is written to the team audit log as the
 * caller; setting the value it already has writes nothing. engine runs as definer; ctx is the caller.
 */
export async function setTeamSwitch(ctx: Ctx, engine: Engine, args: Json, sw: TeamSwitch): Promise<Json> {
  const uid = ctx.requireUid();
  const refused = `only a team admin can change ${sw.what} for the team`;
  const teamId = typeof args.p_team_id === 'string' ? args.p_team_id : null;
  if (teamId === null || !(await ctx.isTeamAdmin(teamId, uid))) throw new ApiError('42501', refused);
  if (typeof args.p_allowed !== 'boolean') throw new ApiError('22023', 'p_allowed must be true or false');
  const allowed = args.p_allowed;
  const team = await ctx.uow.get(TEAMS, teamId);
  if (team === null) throw new ApiError('42501', refused);
  const current = team[sw.column] === null || team[sw.column] === undefined ? sw.whenNull : team[sw.column] === true;
  if (current !== allowed) {
    await engine.updateRow(TEAMS, team, { [sw.column]: allowed, updated_at: ctx.uow.nowIso() });
    await engine.insertRow(AUDIT, {
      team_id: teamId,
      team_vault_id: null,
      actor_id: uid,
      actor_email: (await ctx.callerEmail()) ?? '',
      action: allowed ? sw.allowedAction : sw.blockedAction,
      target_type: 'team',
      target_id: teamId,
      target_name: team.name,
      details: {},
    });
  }
  return { team_id: teamId, [sw.column]: allowed };
}
