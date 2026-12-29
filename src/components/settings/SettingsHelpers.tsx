import type { RdpGlobalDefaults, WebGlobalDefaults, TerminalGlobalDefaults, SshGlobalDefaults } from "../../types/entry";
import { HARDCODED_RDP_DEFAULTS, HARDCODED_WEB_DEFAULTS, HARDCODED_TERMINAL_DEFAULTS, HARDCODED_SSH_DEFAULTS } from "../../types/entry";
import type { ChatDefaults } from "../../lib/chatContext";

export interface Settings {
  theme: string;
  color_scheme: string;
  icon_pack: string;
  default_shell: string;
  ai_mode: "api" | "cli";
  cli_agent: "claude" | "codex";
  cli_font_size: number;
  default_working_directory: string | null;
  ui_scale: number;
  default_web_engine: "auto" | "chromium" | "webview2";
  session_defaults_rdp: RdpGlobalDefaults;
  session_defaults_web: WebGlobalDefaults;
  session_defaults_terminal: TerminalGlobalDefaults;
  session_defaults_ssh: SshGlobalDefaults;
  /** Multi-device sync (on by default). No UI; support can turn it off through sync_set_enabled. */
  personal_sync_enabled: boolean;
  /** Idle auto-lock in minutes; 0 = off (the default). */
  vault_idle_lock_minutes: number;
  /** Saved by updater_set_beta_updates, not by Save; undefined = follow the running version. */
  beta_updates?: boolean;
  /** Lets programs outside Conduit use its tools; off by default. */
  allow_external_agents: boolean;
  /** How external agents' calls are approved: one mode for all of them. */
  external_agent_mode?: ExternalAgentMode;
  /** "Your agent needs you": a notification for a question that waits while the window is closed or behind; missing = on. */
  desktop_notifications?: boolean;
  /** "Your agent replied": a chat written to from this computer finished its reply while the window is not in front; missing = off. */
  notify_agent_replied?: boolean;
  /** "Your agent is done": a scheduled chat finished a run while the window is not in front; missing = off. */
  notify_agent_done?: boolean;
  /** Saved chats with no activity for this many days are deleted; 0 or missing = never. */
  chat_auto_delete_days?: number;
  /** A new chat is named after its first message by a small model on the user's own plan; missing = on. */
  name_chats_automatically?: boolean;
  /** What a new chat starts on; read and checked by the main process, which fills it for older files. */
  chat_defaults?: ChatDefaults;
}

export type ExternalAgentMode = "ask" | "ask_for_changes" | "full_auto";

export { HARDCODED_RDP_DEFAULTS, HARDCODED_WEB_DEFAULTS, HARDCODED_TERMINAL_DEFAULTS, HARDCODED_SSH_DEFAULTS };

export type SettingsTab =
  | "general"
  | "appearance"
  | "security"
  | "sessions/terminal"
  | "sessions/ssh"
  | "sessions/rdp"
  | "sessions/vnc"
  | "sessions/web"
  | "ai"
  | "ai/agent"
  | "ai/activity"
  | "memory"
  | "vaults"
  | "backup"
  | "sync"
  | "mobile"
  | "remotes"
  | "team"
  | "account";

/**
 * Pages that were merged into another, or hidden, keep their link ids (conduit://settings/<tab>, the
 * conduit:settings event, What's New links): each opens the page that now holds it.
 */
const MOVED_TABS: Partial<Record<SettingsTab, SettingsTab>> = {
  mobile: "remotes",
  ai: "ai/agent",
  "ai/activity": "ai/agent",
  "sessions/vnc": "sessions/terminal",
};

export function currentTab(tab: SettingsTab): SettingsTab {
  return MOVED_TABS[tab] ?? tab;
}

export interface TabProps {
  settings: Settings;
  setSettings: React.Dispatch<React.SetStateAction<Settings>>;
  onClose: () => void;
  /** Switches the Settings dialog to another tab. */
  onNavigate?: (tab: SettingsTab) => void;
}

export function formatFileSize(bytes: number): string {
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  if (bytes >= 1_024) return `${(bytes / 1_024).toFixed(0)} KB`;
  return `${bytes} B`;
}
