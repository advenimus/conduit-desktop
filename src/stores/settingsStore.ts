/**
 * Lightweight Zustand store that caches session-default settings in the renderer.
 * Avoids an extra IPC call per connection — loads once on app start and refreshes after saves.
 */

import { create } from "zustand";
import { invoke } from "../lib/electron";
import type {
  RdpGlobalDefaults,
  WebGlobalDefaults,
  TerminalGlobalDefaults,
  SshGlobalDefaults,
} from "../types/entry";
import {
  HARDCODED_RDP_DEFAULTS,
  HARDCODED_WEB_DEFAULTS,
  HARDCODED_TERMINAL_DEFAULTS,
  HARDCODED_SSH_DEFAULTS,
} from "../types/entry";
import { sanitizeFontFamily } from "../lib/terminalFont";
import { NO_CHAT_DEFAULTS, readChatDefaults, type ChatDefaults } from "../lib/chatContext";

function loadTerminalDefaults(saved: unknown): TerminalGlobalDefaults {
  const merged = { ...HARDCODED_TERMINAL_DEFAULTS, ...(saved as Partial<TerminalGlobalDefaults> | undefined) };
  return { ...merged, fontFamily: sanitizeFontFamily(merged.fontFamily) };
}

interface SettingsState {
  sessionDefaultsRdp: RdpGlobalDefaults;
  sessionDefaultsWeb: WebGlobalDefaults;
  sessionDefaultsTerminal: TerminalGlobalDefaults;
  sessionDefaultsSsh: SshGlobalDefaults;
  /** What a new chat starts on (Settings > Chats and agents > New chats). */
  chatDefaults: ChatDefaults;
  loaded: boolean;
  refresh: () => Promise<void>;
  /** Settles once the first load has finished, loaded or not. */
  ready: () => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  sessionDefaultsRdp: { ...HARDCODED_RDP_DEFAULTS },
  sessionDefaultsWeb: { ...HARDCODED_WEB_DEFAULTS },
  sessionDefaultsTerminal: { ...HARDCODED_TERMINAL_DEFAULTS },
  sessionDefaultsSsh: { ...HARDCODED_SSH_DEFAULTS },
  chatDefaults: NO_CHAT_DEFAULTS,
  loaded: false,
  ready: () => firstLoad,

  refresh: async () => {
    try {
      const settings = await invoke<Record<string, unknown>>("settings_get");
      set({
        sessionDefaultsRdp: {
          ...HARDCODED_RDP_DEFAULTS,
          ...(settings.session_defaults_rdp as Partial<RdpGlobalDefaults> | undefined),
        },
        sessionDefaultsWeb: {
          ...HARDCODED_WEB_DEFAULTS,
          ...(settings.session_defaults_web as Partial<WebGlobalDefaults> | undefined),
        },
        sessionDefaultsTerminal: loadTerminalDefaults(settings.session_defaults_terminal),
        sessionDefaultsSsh: {
          ...HARDCODED_SSH_DEFAULTS,
          ...(settings.session_defaults_ssh as Partial<SshGlobalDefaults> | undefined),
        },
        chatDefaults: readChatDefaults(settings.chat_defaults),
        loaded: true,
      });
    } catch (err) {
      console.error("Failed to load session defaults:", err);
    }
  },
}));

// Auto-load on import
const firstLoad: Promise<void> = useSettingsStore.getState().refresh();
