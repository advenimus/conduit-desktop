// Whether the signed-in account's plan includes a paid feature (a key of the tier's features, on for
// Pro and Team; a team member always has it; Free, signed out and local mode never). The server
// decides: its answer wins. When it cannot be reached, the plan the app last read from the server
// decides: the signed-in profile, else a cached copy at most 7 days old and not dated in the future,
// as for cloud backup. Pure.

import { usableCachedTier, type CachedTierFields } from './tier-cache.js';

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

function featureOn(features: unknown, feature: string): boolean {
  return typeof features === 'object' && features !== null && (features as Record<string, unknown>)[feature] === true;
}

export function planFeatureAllowed(feature: string, facts: PlanFacts): boolean {
  if (!facts.signedIn) return false;
  if (facts.server.kind === 'answered') return facts.server.allowed;
  if (facts.profile !== null) return facts.profile.is_team_member === true || featureOn(facts.profile.tier?.features, feature);
  const copy = usableCachedTier(facts.settings, facts.nowMs);
  return copy !== null && (copy.is_team_member === true || featureOn(copy, feature));
}
