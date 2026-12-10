import { create } from "zustand";
import { invoke } from "../lib/electron";
import type { ProviderStatus } from "../lib/provider-status";
import type { ChatProvider } from "../lib/chatEvents";

type Statuses = Record<"claude-code" | "codex", ProviderStatus>;

interface ProviderStatusState {
  /** Where each program is and its version, as Settings, AI shows it; null until the first check answers. */
  statuses: Statuses | null;
  checking: boolean;
  /** Asks the main process again; the sign-in is left to Settings, so no program but `--version` runs. */
  check: () => Promise<void>;
}

export const useProviderStatusStore = create<ProviderStatusState>((set, get) => ({
  statuses: null,
  checking: false,
  check: async () => {
    if (get().checking) return;
    set({ checking: true });
    try {
      set({ statuses: await invoke<Statuses>("provider_status", { signIn: false }) });
    } catch (err) {
      console.warn("[chat] could not check the provider programs", err);
    } finally {
      set({ checking: false });
    }
  },
}));

const ENGINE_OF = { claude: "claude-code", codex: "codex" } as const;

/** The provider's install status, or null while unknown. */
export function providerStatus(statuses: Statuses | null, provider: ChatProvider): ProviderStatus | null {
  return statuses?.[ENGINE_OF[provider]] ?? null;
}
