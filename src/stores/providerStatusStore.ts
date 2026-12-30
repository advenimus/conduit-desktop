import { create } from "zustand";
import { invoke } from "../lib/electron";
import type { ProviderStatus } from "../lib/provider-status";
import type { ChatProvider } from "../lib/chatEvents";

type Statuses = Record<"claude-code" | "codex", ProviderStatus>;

interface ProviderStatusState {
  /** Where each program is and its version, as Settings, Chats and agents shows it; null until the first check answers. */
  statuses: Statuses | null;
  checking: boolean;
  /** Asks the main process again: `--version` for both programs, and how `provider` is signed in. */
  check: (provider?: ChatProvider) => Promise<void>;
}

const ENGINE_OF = { claude: "claude-code", codex: "codex" } as const;

/**
 * Only Claude's sign-in is read here: `claude auth status` is a short command. Codex's takes a whole
 * app-server start, so a Codex chat meets a lost sign-in when it sends, and says it in plain words then.
 */
const SIGN_IN_READ_HERE: ReadonlySet<ChatProvider> = new Set(["claude"]);

/** The newest check wins: a slower answer to an older one (another provider's) is dropped. */
let checkNumber = 0;
/** The check running now, so several chat views asking for the same one share it. */
let running: { provider: ChatProvider | undefined; done: Promise<void> } | null = null;

export const useProviderStatusStore = create<ProviderStatusState>((set) => ({
  statuses: null,
  checking: false,
  check: (provider) => {
    const reads = provider !== undefined && SIGN_IN_READ_HERE.has(provider) ? provider : undefined;
    if (running !== null && running.provider === reads) return running.done;
    const asked = ++checkNumber;
    set({ checking: true });
    const done: Promise<void> = (async () => {
      try {
        const statuses = await invoke<Statuses>("provider_status", reads ? { signIn: false, signInFor: ENGINE_OF[reads] } : { signIn: false });
        if (asked === checkNumber) set({ statuses });
      } catch (err) {
        console.warn("[chat] could not check the provider programs", err);
      } finally {
        if (asked === checkNumber) set({ checking: false });
      }
    })().finally(() => {
      if (running?.done === done) running = null;
    });
    running = { provider: reads, done };
    return done;
  },
}));

/** The provider's install status, or null while unknown. */
export function providerStatus(statuses: Statuses | null, provider: ChatProvider): ProviderStatus | null {
  return statuses?.[ENGINE_OF[provider]] ?? null;
}
