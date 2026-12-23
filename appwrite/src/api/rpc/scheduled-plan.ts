import type { Ctx } from '../context.ts';
import { planAllows } from './plan-feature.ts';

export const SCHEDULED_CHATS_FEATURE = 'scheduled_chats_enabled';

/**
 * Whether the caller's plan runs scheduled chats: a team member always, otherwise a tier whose
 * `scheduled_chats_enabled` is true. A tier without the key refuses. Runs happen on the caller's
 * computer, which asks before each run.
 */
export async function scheduledRunsAllowed(ctx: Ctx): Promise<{ allowed: boolean }> {
  return { allowed: await planAllows(ctx, ctx.requireUid(), SCHEDULED_CHATS_FEATURE) };
}
