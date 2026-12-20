import type { Ctx } from '../context.ts';
import type { Engine } from '../engine.ts';
import { setTeamSwitch } from './team-switch.ts';

/** A team admin lets agents save team memories or stops them; null (a team older than the setting) means on. */
export function setTeamAgentMemory(ctx: Ctx, engine: Engine, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  return setTeamSwitch(ctx, engine, args, {
    column: 'agent_memory_allowed', whenNull: true, allowedAction: 'agent_memory_allowed', blockedAction: 'agent_memory_blocked', what: 'agent memory saves',
  });
}
