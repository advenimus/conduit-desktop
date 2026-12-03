// Whether scheduled runs may start on the signed-in account's plan (Pro and Team; Free, signed out
// and local mode never). The server decides: its answer to `scheduled_runs_allowed` wins. When it
// cannot be reached, the plan the app last read from the server decides: the signed-in profile, else
// a cached copy at most 7 days old and not dated in the future, as for cloud backup. Pure.

import { usableCachedTier, type CachedTierFields } from '../auth/tier-cache.js';

export const SCHEDULED_CHATS_FEATURE = 'scheduled_chats_enabled';
export const SCHEDULED_PLAN_MESSAGE = 'Scheduled chats run on the Pro and Team plans. Upgrade to run this one.';

export type ServerPlanAnswer = { readonly kind: 'answered'; readonly allowed: boolean } | { readonly kind: 'unconfirmed' };

export interface PlanProfile {
  readonly is_team_member?: boolean | null;
  readonly tier?: { readonly features?: unknown } | null;
}

export interface PlanFacts {
  /** Signed in to an account; false in local mode and signed out. */
  readonly signedIn: boolean;
  readonly server: ServerPlanAnswer;
  /** The profile the app last read from the server; null before it loads. */
  readonly profile: PlanProfile | null;
  readonly settings: CachedTierFields;
  readonly nowMs: number;
}

function featureOn(features: unknown): boolean {
  return typeof features === 'object' && features !== null && (features as Record<string, unknown>)[SCHEDULED_CHATS_FEATURE] === true;
}

export function scheduledRunsAllowed(facts: PlanFacts): boolean {
  if (!facts.signedIn) return false;
  if (facts.server.kind === 'answered') return facts.server.allowed;
  if (facts.profile !== null) return facts.profile.is_team_member === true || featureOn(facts.profile.tier?.features);
  const copy = usableCachedTier(facts.settings, facts.nowMs);
  return copy !== null && (copy.is_team_member === true || featureOn(copy));
}
