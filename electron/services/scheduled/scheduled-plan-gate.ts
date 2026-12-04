// Whether scheduled runs may start on the signed-in account's plan (Pro and Team; Free, signed out
// and local mode never), by the rule every paid feature follows (auth/plan-feature.ts). Pure.

import { planFeatureAllowed, type PlanFacts } from '../auth/plan-feature.js';

export type { PlanFacts, PlanProfile, ServerPlanAnswer } from '../auth/plan-feature.js';

export const SCHEDULED_CHATS_FEATURE = 'scheduled_chats_enabled';
export const SCHEDULED_PLAN_MESSAGE = 'Scheduled chats run on the Pro and Team plans. Upgrade to run this one.';

export function scheduledRunsAllowed(facts: PlanFacts): boolean {
  return planFeatureAllowed(SCHEDULED_CHATS_FEATURE, facts);
}
