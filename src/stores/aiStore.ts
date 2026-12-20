import { create } from "zustand";
import { invoke } from "../lib/electron";

export interface AiTierCapabilities {
  cli_agents_enabled: boolean;
  mcp_enabled: boolean;
  /** Whole-file cloud backup (Pro and Team). */
  cloud_sync_enabled: boolean;
  /** Scheduled chats run (Pro and Team). Absent in local mode and on older caches. */
  scheduled_chats_enabled?: boolean;
  /** Paired phones are served (Pro and Team). Absent in local mode and on older caches. */
  pairing_enabled?: boolean;
  /** Devices a personal vault can be open on at once (-1 unlimited); absent when the profile has none. */
  vault_max_open_devices?: number;
  /** Server kill switch for personal-vault sync. */
  personal_sync?: 'on' | 'paused';
  shared_vaults: boolean;
  tier_name: string;
  tier_display_name: string;
  is_team_member: boolean;
}

interface AiState {
  tierCapabilities: AiTierCapabilities | null;
  fetchTierCapabilities: () => Promise<void>;
  setLocalModeTier: () => void;
  loadCachedTier: () => Promise<void>;
}

export const useAiStore = create<AiState>((set, get) => ({
  tierCapabilities: null,

  fetchTierCapabilities: async () => {
    try {
      const caps = await invoke<AiTierCapabilities>("ai_get_tier_capabilities");
      set({ tierCapabilities: caps });
    } catch (err) {
      console.error("Failed to fetch tier capabilities:", err);
    }
  },

  setLocalModeTier: () => {
    set({
      tierCapabilities: {
        cli_agents_enabled: true,
        mcp_enabled: true,
        cloud_sync_enabled: false,
        vault_max_open_devices: 1,
        personal_sync: 'on',
        shared_vaults: false,
        tier_name: 'local',
        tier_display_name: 'Local',
        is_team_member: false,
      },
    });
  },

  loadCachedTier: async () => {
    try {
      const cached = await invoke<AiTierCapabilities | null>('ai_get_cached_tier_capabilities');
      if (cached) {
        set({ tierCapabilities: cached as AiTierCapabilities });
      } else {
        // Fall back to free tier
        get().setLocalModeTier();
      }
    } catch {
      get().setLocalModeTier();
    }
  },
}));
