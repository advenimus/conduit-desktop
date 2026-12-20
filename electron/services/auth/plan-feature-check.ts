// Asks the server whether the account's plan includes a paid feature (an empty call answering
// `{allowed}`), with a time limit, then lets plan-feature.ts decide from its answer, or from the plan
// the app last read when it has none.

import type { CachedTierFields } from './tier-cache.js';
import { planFeatureAllowed, type PlanProfile, type ServerPlanAnswer } from './plan-feature.js';

export const PLAN_CHECK_TIMEOUT_MS = 5_000;

const UNCONFIRMED: ServerPlanAnswer = { kind: 'unconfirmed' };

export interface PlanCheckDeps {
  auth(): { readonly user: unknown; readonly profile: PlanProfile | null; readonly authMode?: string };
  /** A server function call, in the ConduitDb rpc shape. */
  rpc(fn: string, args: Record<string, never>): PromiseLike<{ readonly data: unknown; readonly error: { readonly code?: string } | null }>;
  settings(): CachedTierFields;
  now(): number;
}

export interface PlanFeatureRule {
  /** The server function that answers for this feature. */
  readonly rpc: string;
  /** The tier's feature key, read when the server cannot answer. */
  readonly feature: string;
  /** The log prefix of the area asking. */
  readonly log: string;
}

function answerOf(rule: PlanFeatureRule, res: { readonly data: unknown; readonly error: { readonly code?: string } | null }): ServerPlanAnswer {
  if (res.error !== null) {
    console.warn(`${rule.log} the plan check was not answered; the last plan read decides`, { code: res.error.code });
    return UNCONFIRMED;
  }
  const allowed = (res.data as { readonly allowed?: unknown } | null | undefined)?.allowed;
  return typeof allowed === 'boolean' ? { kind: 'answered', allowed } : UNCONFIRMED;
}

async function askServer(deps: PlanCheckDeps, rule: PlanFeatureRule): Promise<ServerPlanAnswer> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<ServerPlanAnswer>((resolve) => {
    timer = setTimeout(() => resolve(UNCONFIRMED), PLAN_CHECK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([Promise.resolve(deps.rpc(rule.rpc, {})).then((res) => answerOf(rule, res)), late]);
  } catch (err) {
    console.warn(`${rule.log} the plan check failed; the last plan read decides`, { name: err instanceof Error ? err.name : 'Error' });
    return UNCONFIRMED;
  } finally {
    clearTimeout(timer);
  }
}

export function planFeatureCheck(deps: PlanCheckDeps, rule: PlanFeatureRule): { allowed(): Promise<boolean> } {
  return {
    async allowed() {
      const auth = deps.auth();
      const signedIn = auth.user !== null && auth.authMode !== 'local';
      const server = signedIn ? await askServer(deps, rule) : UNCONFIRMED;
      return planFeatureAllowed(rule.feature, { signedIn, server, profile: auth.profile, settings: deps.settings(), nowMs: deps.now() });
    },
  };
}
