import type { Ctx } from '../context.ts';

export const SCHEDULED_CHATS_FEATURE = 'scheduled_chats_enabled';

/**
 * Whether the caller's plan runs scheduled chats: a team member always, otherwise a tier whose
 * `scheduled_chats_enabled` is true. A tier without the key refuses. Runs happen on the caller's
 * computer, which asks before each run.
 */
export async function scheduledRunsAllowed(ctx: Ctx): Promise<{ allowed: boolean }> {
  const uid = ctx.requireUid();
  const profile = await ctx.profile(uid);
  if (profile === null) return { allowed: false };
  if (profile.is_team_member === true) return { allowed: true };
  const features = (await ctx.tierOf(uid))?.features as Record<string, unknown> | undefined;
  return { allowed: features?.[SCHEDULED_CHATS_FEATURE] === true };
}
