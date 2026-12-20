import type { Ctx } from '../context.ts';

/** A paid feature's rule: a team member always has it, otherwise only a tier whose `feature` is true (a tier without the key refuses). */
export async function planAllows(ctx: Ctx, uid: string, feature: string): Promise<boolean> {
  const profile = await ctx.profile(uid);
  if (profile === null) return false;
  if (profile.is_team_member === true) return true;
  const features = (await ctx.tierOf(uid))?.features as Record<string, unknown> | undefined;
  return features?.[feature] === true;
}
