/**
 * Whether the signed-in account's plan includes pairing, as the host serving its paired phones reads
 * it: asked at most once a minute (as the relay reuses its answer), shared by requests that come
 * together, and asked again at once when the account changes or the relay refuses the plan. When a
 * plan that allowed pairing lapses, the host is told once so it can stop what it serves on its own
 * (watches); the pairings are kept and served again on renewal.
 */

export const PLAN_ANSWER_MAX_AGE_MS = 60_000;

export interface PairingGateDeps {
  /** The plan check: the server's answer, else the plan last read from it. */
  ask(): Promise<boolean>;
  /** A clock that only moves forward (monotonic-clock.ts): it times only how old the last answer is. */
  now(): number;
  onLapsed(): void;
}

export interface PairingGate {
  allows(): Promise<boolean>;
  /** The last answer said the plan does not include pairing. */
  lapsed(): boolean;
  forget(): void;
}

export function createPairingGate(deps: PairingGateDeps): PairingGate {
  let last: { readonly allowed: boolean; readonly at: number } | null = null;
  let asking: Promise<boolean> | null = null;
  let epoch = 0;

  function ask(): Promise<boolean> {
    const mine = epoch;
    const answer = deps.ask().then(
      (allowed) => {
        if (mine !== epoch) return allowed;
        const before = last?.allowed;
        last = { allowed, at: deps.now() };
        if (before === true && !allowed) deps.onLapsed();
        return allowed;
      },
      (err: unknown) => {
        console.warn('[remote] the plan check failed; nothing is served until it answers', { name: err instanceof Error ? err.name : 'Error' });
        return false;
      },
    );
    const shared = answer.finally(() => {
      if (mine === epoch) asking = null;
    });
    asking = shared;
    return shared;
  }

  return {
    allows() {
      if (last !== null && deps.now() - last.at < PLAN_ANSWER_MAX_AGE_MS) return Promise.resolve(last.allowed);
      return asking ?? ask();
    },
    lapsed: () => last?.allowed === false,
    forget() {
      epoch += 1;
      last = null;
      asking = null;
    },
  };
}
