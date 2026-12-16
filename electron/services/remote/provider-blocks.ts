/**
 * Why a chat cannot start on each provider yet, for New chat on a paired phone: the same install and
 * sign-in check and the same words as the desktop's start view. A check runs the user's programs and
 * can take seconds, so `host.info` never waits on one: it answers with the last result (nothing blocked
 * before the first) and starts a check when that result is a minute old; when the answer changes,
 * `changed` tells the phones to ask again. That check reads only the install (`--version`): asking how
 * Codex is signed in starts a whole `codex app-server`, which the desktop too runs only when the user
 * looks (the start view, Check again). Check again on the phone (`recheck`) waits for a fresh check
 * with the sign-in, and a signed-out answer stands until the next Check again.
 */

import type { ChatProvider } from '../chats/chat-events.js';
import { providerBlock, type BlockingStatus } from '../ai/providers/provider-block.js';

export const PROVIDER_BLOCKS_FOR_MS = 60_000;
/** Check again within this of the last check reuses it, so a burst of taps runs the programs once. */
export const RECHECK_GAP_MS = 5_000;
const PROVIDERS: readonly ChatProvider[] = ['claude', 'codex'];

export type ProviderBlocks = Readonly<Record<ChatProvider, { readonly title: string } | null>>;

export const NO_PROVIDER_BLOCKS: ProviderBlocks = { claude: null, codex: null };

export interface ProviderBlocksDeps {
  /** The provider's install check, and with `signIn` how it is signed in, as Settings, Chats and agents runs it. */
  check(provider: ChatProvider, signIn: boolean): Promise<BlockingStatus>;
  /** A clock that only moves forward (monotonic-clock.ts): it times only how old a check is. */
  now(): number;
  /** A check finished with a different answer than the one last given. */
  changed?(): void;
}

const same = (a: ProviderBlocks, b: ProviderBlocks) => PROVIDERS.every((p) => (a[p]?.title ?? null) === (b[p]?.title ?? null));

export function providerBlocks(deps: ProviderBlocksDeps): (recheck: boolean) => Promise<ProviderBlocks> {
  let known: ProviderBlocks = NO_PROVIDER_BLOCKS;
  /** The providers the last check with the sign-in found signed out. */
  let signedOut = new Set<ChatProvider>();
  let checkedAt: number | null = null;
  let running: Promise<ProviderBlocks> | null = null;

  const blockOf = async (provider: ChatProvider, signIn: boolean) => {
    try {
      const block = providerBlock(provider, await deps.check(provider, signIn));
      if (signIn) {
        if (block?.signedOut) signedOut.add(provider);
        else signedOut.delete(provider);
      }
      // An install check says nothing of the sign-in: a signed-out answer stands until checked again.
      if (block === null && !signIn && signedOut.has(provider)) return known[provider];
      return block && { title: block.title };
    } catch (err) {
      // A check that could not run says nothing: the start itself still checks the program.
      console.warn('[remote] a provider check failed', { provider, name: err instanceof Error ? err.name : 'Error' });
      return null;
    }
  };

  const run = (signIn: boolean): Promise<ProviderBlocks> => {
    if (running) return running;
    checkedAt = deps.now();
    if (signIn) signedOut = new Set();
    running = Promise.all(PROVIDERS.map((p) => blockOf(p, signIn))).then(([claude, codex]) => {
      const next: ProviderBlocks = { claude, codex };
      const differs = !same(known, next);
      known = next;
      running = null;
      if (differs) deps.changed?.();
      return next;
    });
    return running;
  };

  return async (recheck) => {
    const age = checkedAt === null ? Infinity : deps.now() - checkedAt;
    if (recheck) return age < RECHECK_GAP_MS ? (running ?? known) : run(true);
    if (age >= PROVIDER_BLOCKS_FOR_MS) void run(false);
    return known;
  };
}
