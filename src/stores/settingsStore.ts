/**
 * Lightweight Zustand store that caches session-default settings in the renderer.
 * Avoids an extra IPC call per connection — loads once on app start and refreshes after saves.
 */

import { create } from "zustand";
import { APPROVAL_MODES, modeUnderLock } from "../lib/approvalModes";
import type { ApprovalMode } from "../lib/chatEvents";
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
  /** The mode external agents run in: Ask for changes while they are set to a locked Full auto. */
  externalAgentMode: ApprovalMode | null;
  /** The user allowed Full auto; until the settings are read it counts as locked. */
  fullAutoAllowed: boolean;
  loaded: boolean;
  refresh: () => Promise<void>;
  /**
   * The "Allow Full auto" switch: saved at once, then read back as the app holds it, also when saving
   * failed. Gives a note for the user when Full auto is locked but the lock is not all in place yet.
   */
  allowFullAuto: (allowed: boolean) => Promise<{ title: string; message: string } | null>;
  /** Settles once the first load has finished, loaded or not. */
  ready: () => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  sessionDefaultsRdp: { ...HARDCODED_RDP_DEFAULTS },
  sessionDefaultsWeb: { ...HARDCODED_WEB_DEFAULTS },
  sessionDefaultsTerminal: { ...HARDCODED_TERMINAL_DEFAULTS },
  sessionDefaultsSsh: { ...HARDCODED_SSH_DEFAULTS },
  chatDefaults: NO_CHAT_DEFAULTS,
  externalAgentMode: null,
  fullAutoAllowed: false,
  loaded: false,
  ready: () => firstLoad,

  allowFullAuto: async (allowed) => {
    try {
      return await invoke<{ title: string; message: string } | null>("full_auto_allow_set", { allowed });
    } finally {
      await get().refresh();
    }
  },

  refresh: async () => {
    try {
      const settings = await invoke<Record<string, unknown>>("settings_get");
      const fullAutoAllowed = settings.full_auto_allowed === true;
      const externalAgentMode = APPROVAL_MODES.find((mode) => mode === settings.external_agent_mode);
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
        externalAgentMode: externalAgentMode ? modeUnderLock(externalAgentMode, fullAutoAllowed) : null,
        fullAutoAllowed,
        loaded: true,
      });
    } catch (err) {
      console.error("Failed to load session defaults:", err);
    }
  },
}));

// Auto-load on import
const firstLoad: Promise<void> = useSettingsStore.getState().refresh();
