import { create } from "zustand";
import { invoke } from "../lib/electron";
import type { ProviderStatus } from "../lib/provider-status";
import type { ChatProvider } from "../lib/chatEvents";

type Statuses = Record<"claude-code" | "codex", ProviderStatus>;

interface ProviderStatusState {
  /** Where each program is and its version, as Settings, AI shows it; null until the first check answers. */
  statuses: Statuses | null;
  checking: boolean;
  /** Asks the main process again: `--version` for both programs, and how `provider` is signed in. */
  check: (provider?: ChatProvider) => Promise<void>;
}

const ENGINE_OF = { claude: "claude-code", codex: "codex" } as const;

/** The newest check wins: a slower answer to an older one (another provider's) is dropped. */
let checkNumber = 0;

export const useProviderStatusStore = create<ProviderStatusState>((set) => ({
  statuses: null,
  checking: false,
  check: async (provider) => {
    const asked = ++checkNumber;
    set({ checking: true });
    try {
      const statuses = await invoke<Statuses>("provider_status", provider ? { signIn: false, signInFor: ENGINE_OF[provider] } : { signIn: false });
      if (asked === checkNumber) set({ statuses });
    } catch (err) {
      console.warn("[chat] could not check the provider programs", err);
    } finally {
      if (asked === checkNumber) set({ checking: false });
    }
  },
}));

/** The provider's install status, or null while unknown. */
export function providerStatus(statuses: Statuses | null, provider: ChatProvider): ProviderStatus | null {
  return statuses?.[ENGINE_OF[provider]] ?? null;
}
