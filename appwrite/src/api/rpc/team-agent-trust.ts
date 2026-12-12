import type { Ctx } from '../context.ts';
import type { Engine } from '../engine.ts';
import { setTeamSwitch } from './team-switch.ts';

/** A team admin allows or blocks agent trust for the team's vaults; null (a team older than the setting) means blocked. */
export function setTeamAgentTrust(ctx: Ctx, engine: Engine, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  return setTeamSwitch(ctx, engine, args, {
    column: 'agent_trust_allowed', whenNull: false, allowedAction: 'agent_trust_allowed', blockedAction: 'agent_trust_blocked', what: 'agent trust',
  });
}
