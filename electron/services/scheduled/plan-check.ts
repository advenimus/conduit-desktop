// The scheduler's plan check: asks the server (`scheduled_runs_allowed`) with a time limit, then lets
// scheduled-plan-gate decide from its answer, or from the plan the app last read when it has none.

import type { CachedTierFields } from '../auth/tier-cache.js';
import { scheduledRunsAllowed, type PlanProfile, type ServerPlanAnswer } from './scheduled-plan-gate.js';

export const PLAN_CHECK_TIMEOUT_MS = 5_000;
export const SCHEDULED_RUNS_RPC = 'scheduled_runs_allowed';

const UNCONFIRMED: ServerPlanAnswer = { kind: 'unconfirmed' };
const LOG = '[scheduled]';

export interface PlanCheckDeps {
  auth(): { readonly user: unknown; readonly profile: PlanProfile | null; readonly authMode?: string };
  /** A server function call, in the ConduitDb rpc shape. */
  rpc(fn: string, args: Record<string, never>): PromiseLike<{ readonly data: unknown; readonly error: { readonly code?: string } | null }>;
  settings(): CachedTierFields;
  now(): number;
}

function answerOf(res: { readonly data: unknown; readonly error: { readonly code?: string } | null }): ServerPlanAnswer {
  if (res.error !== null) {
    console.warn(`${LOG} the plan check was not answered; the last plan read decides`, { code: res.error.code });
    return UNCONFIRMED;
  }
  const allowed = (res.data as { readonly allowed?: unknown } | null | undefined)?.allowed;
  return typeof allowed === 'boolean' ? { kind: 'answered', allowed } : UNCONFIRMED;
}

async function askServer(deps: PlanCheckDeps): Promise<ServerPlanAnswer> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<ServerPlanAnswer>((resolve) => {
    timer = setTimeout(() => resolve(UNCONFIRMED), PLAN_CHECK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([Promise.resolve(deps.rpc(SCHEDULED_RUNS_RPC, {})).then(answerOf), late]);
  } catch (err) {
    console.warn(`${LOG} the plan check failed; the last plan read decides`, { name: err instanceof Error ? err.name : 'Error' });
    return UNCONFIRMED;
  } finally {
    clearTimeout(timer);
  }
}

export function planCheck(deps: PlanCheckDeps): { runsAllowed(): Promise<boolean> } {
  return {
    async runsAllowed() {
      const auth = deps.auth();
      const signedIn = auth.user !== null && auth.authMode !== 'local';
      const server = signedIn ? await askServer(deps) : UNCONFIRMED;
      return scheduledRunsAllowed({ signedIn, server, profile: auth.profile, settings: deps.settings(), nowMs: deps.now() });
    },
  };
}
