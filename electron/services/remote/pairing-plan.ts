// Whether the signed-in account's plan includes pairing a phone (Pro and Team), as the host serving
// its paired phones asks it: the server's `pairing_allowed`, else the plan the app last read.

import { planFeatureCheck, type PlanCheckDeps } from '../auth/plan-feature-check.js';

export const PAIRING_FEATURE = 'pairing_enabled';
export const PAIRING_ALLOWED_RPC = 'pairing_allowed';

export function pairingPlanCheck(deps: PlanCheckDeps): { allowed(): Promise<boolean> } {
  return planFeatureCheck(deps, { rpc: PAIRING_ALLOWED_RPC, feature: PAIRING_FEATURE, log: '[remote]' });
}
