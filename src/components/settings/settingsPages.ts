import {
  SettingsIcon, PaletteIcon, MessageIcon, FloppyIcon, UsersIcon, UserIcon, ListIcon, PlugIcon,
  TerminalIcon, DesktopIcon, GlobeIcon, BookmarkIcon,
  KeyIcon, ShieldIcon, DeviceMobileIcon, CloudSyncIcon, LockIcon,
} from "@conduit/design-system/icons";
import type { NavEntry } from "@conduit/design-system";
import { currentTab, type SettingsTab } from "./SettingsHelpers";
import { CHATS_AND_AGENTS_PAGE, PHONE_PAGE } from "../../../electron/services/settings-pages";

export const SETTINGS_NAV: ReadonlyArray<NavEntry> = [
  { id: "general", icon: SettingsIcon, label: "General" },
  { id: "appearance", icon: PaletteIcon, label: "Appearance" },
  { id: "ai/agent", icon: MessageIcon, label: CHATS_AND_AGENTS_PAGE },
  { id: "memory", icon: BookmarkIcon, label: "Memory" },
  {
    kind: "group",
    id: "vaults-group",
    icon: LockIcon,
    label: "Vaults",
    defaultExpanded: true,
    children: [
      { id: "vaults", icon: ListIcon, label: "All vaults" },
      { id: "security", icon: ShieldIcon, label: "Security" },
      { id: "backup", icon: FloppyIcon, label: "Backup" },
      { id: "sync", icon: CloudSyncIcon, label: "Sync" },
    ],
  },
  {
    kind: "group",
    id: "sessions",
    icon: PlugIcon,
    label: "Sessions",
    defaultExpanded: true,
    children: [
      { id: "sessions/terminal", icon: TerminalIcon, label: "Terminal" },
      { id: "sessions/ssh", icon: KeyIcon, label: "SSH" },
      { id: "sessions/rdp", icon: DesktopIcon, label: "RDP" },
      { id: "sessions/web", icon: GlobeIcon, label: "Web" },
    ],
  },
  { id: "remotes", icon: DeviceMobileIcon, label: PHONE_PAGE },
  { id: "team", icon: UsersIcon, label: "Team" },
  { id: "account", icon: UserIcon, label: "Account" },
];

/** One quiet line under a page's title, for what is true of the whole page. */
const PAGE_INTROS: Partial<Record<SettingsTab, string>> = {
  "sessions/terminal": "Defaults for every terminal session, SSH included.",
  "sessions/ssh": "Defaults for SSH connections, which an entry or credential can override.",
  "sessions/rdp": "Defaults for RDP connections, which an entry can override.",
  "sessions/web": "Defaults for web sessions, which an entry can override.",
};

export function settingsPageIntro(tab: SettingsTab): string | undefined {
  return PAGE_INTROS[currentTab(tab)];
}

/** The page title Settings shows for a tab: its row's label in the nav. */
export function settingsPageTitle(tab: SettingsTab): string {
  const id = currentTab(tab);
  for (const entry of SETTINGS_NAV) {
    if (entry.kind === "group") {
      const child = entry.children.find((c) => c.id === id);
      if (child) return child.label;
    } else if (entry.id === id) return entry.label;
  }
  return "Settings";
}
