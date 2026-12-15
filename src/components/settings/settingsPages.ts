import {
  SettingsIcon, PaletteIcon, MessageIcon, FloppyIcon, UsersIcon, UserIcon, ListIcon, PlugIcon,
  TerminalIcon, DesktopIcon, EyeIcon, GlobeIcon, BookmarkIcon,
  KeyIcon, FingerprintIcon, DeviceMobileIcon, CloudSyncIcon, HistoryIcon, LockIcon,
} from "../../lib/icons";
import type { NavEntry } from "../ui";
import type { SettingsTab } from "./SettingsHelpers";

export const SETTINGS_NAV: ReadonlyArray<NavEntry> = [
  { id: "general", icon: SettingsIcon, label: "General" },
  { id: "appearance", icon: PaletteIcon, label: "Appearance" },
  { id: "ai/agent", icon: MessageIcon, label: "Chats and agents" },
  { id: "ai/activity", icon: HistoryIcon, label: "Agent activity" },
  { id: "memory", icon: BookmarkIcon, label: "Memory" },
  {
    kind: "group",
    id: "vaults-group",
    icon: LockIcon,
    label: "Vaults",
    defaultExpanded: true,
    children: [
      { id: "vaults", icon: ListIcon, label: "All vaults" },
      { id: "security", icon: FingerprintIcon, label: "Security" },
      { id: "backup", icon: FloppyIcon, label: "Backup" },
      { id: "sync", icon: CloudSyncIcon, label: "Sync" },
    ],
  },
  {
    kind: "group",
    id: "sessions",
    icon: PlugIcon,
    label: "Sessions",
    children: [
      { id: "sessions/terminal", icon: TerminalIcon, label: "Terminal" },
      { id: "sessions/ssh", icon: KeyIcon, label: "SSH" },
      { id: "sessions/rdp", icon: DesktopIcon, label: "RDP" },
      { id: "sessions/vnc", icon: EyeIcon, label: "VNC" },
      { id: "sessions/web", icon: GlobeIcon, label: "Web" },
    ],
  },
  { id: "remotes", icon: DeviceMobileIcon, label: "Phone" },
  { id: "team", icon: UsersIcon, label: "Team" },
  { id: "account", icon: UserIcon, label: "Account" },
];

/** The page title Settings shows for a tab: its row's label in the nav. */
export function settingsPageTitle(tab: SettingsTab): string {
  const id = tab === "ai" ? "ai/agent" : tab;
  for (const entry of SETTINGS_NAV) {
    if (entry.kind === "group") {
      const child = entry.children.find((c) => c.id === id);
      if (child) return child.label;
    } else if (entry.id === id) return entry.label;
  }
  return "Settings";
}
