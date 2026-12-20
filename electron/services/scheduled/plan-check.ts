// The scheduler's plan check: asks the server (`scheduled_runs_allowed`) with a time limit, or reads
// the plan the app last read when it has no answer (auth/plan-feature-check.ts).

import { planFeatureCheck, type PlanCheckDeps } from '../auth/plan-feature-check.js';
import { SCHEDULED_CHATS_FEATURE } from './scheduled-plan-gate.js';

export { PLAN_CHECK_TIMEOUT_MS, type PlanCheckDeps } from '../auth/plan-feature-check.js';

export const SCHEDULED_RUNS_RPC = 'scheduled_runs_allowed';

export function planCheck(deps: PlanCheckDeps): { runsAllowed(): Promise<boolean> } {
  const check = planFeatureCheck(deps, { rpc: SCHEDULED_RUNS_RPC, feature: SCHEDULED_CHATS_FEATURE, log: '[scheduled]' });
  return { runsAllowed: () => check.allowed() };
}
