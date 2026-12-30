import { shortcutLabel } from "./shortcutLabel";

/**
 * Every keyboard shortcut of the app, for the Keyboard shortcuts list and to keep the two owners
 * apart: the menu registers a key (so it works wherever the cursor is, including the chat box) and
 * the window registers only the ones the menu has no accelerator for. A "box" key works only while the
 * cursor is in the chat's message box.
 */
export type ShortcutOwner = "menu" | "window" | "box";

export type ShortcutGroup = "Chats" | "Sessions" | "Vaults" | "View" | "Tools" | "Help";

export interface ShortcutDef {
  id: string;
  label: string;
  group: ShortcutGroup;
  owner: ShortcutOwner;
  /** Cmd on a Mac and Ctrl elsewhere, with these keys. */
  keys?: { key: string; shift?: boolean; alt?: boolean };
  /** A key shown as written, the same on every computer. */
  written?: string;
}

/** Cmd+Enter, or Ctrl+Enter: sends what is typed at once while a reply runs. */
export const SEND_NOW_KEYS = { key: "Enter" };

export const SHORTCUTS: readonly ShortcutDef[] = [
  { id: "new-chat", label: "New chat", group: "Chats", owner: "menu", keys: { key: "n" } },
  { id: "next-chat", label: "Next chat", group: "Chats", owner: "menu", keys: { key: "Down", alt: true } },
  { id: "previous-chat", label: "Previous chat", group: "Chats", owner: "menu", keys: { key: "Up", alt: true } },
  { id: "needs-you", label: "Needs you", group: "Chats", owner: "menu", keys: { key: "u", shift: true } },
  { id: "stop-reply", label: "Stop the reply (in the message box)", group: "Chats", owner: "box", written: "Esc" },
  { id: "send-now", label: "Stop the reply and send this now (in the message box)", group: "Chats", owner: "box", keys: SEND_NOW_KEYS },
  { id: "edit-waiting", label: "Edit the newest waiting message (in an empty message box)", group: "Chats", owner: "box", written: "Up" },
  { id: "new-terminal", label: "New local terminal", group: "Sessions", owner: "menu", keys: { key: "t" } },
  { id: "quick-connect", label: "Quick Connect", group: "Sessions", owner: "menu", keys: { key: "k", shift: true } },
  { id: "close-tab", label: "Close tab", group: "Sessions", owner: "menu", keys: { key: "w" } },
  { id: "close-window", label: "Close window", group: "Sessions", owner: "menu", keys: { key: "w", shift: true } },
  { id: "next-tab", label: "Next tab", group: "Sessions", owner: "window", written: "Ctrl+Tab" },
  { id: "previous-tab", label: "Previous tab", group: "Sessions", owner: "window", written: "Ctrl+Shift+Tab" },
  { id: "split-right", label: "Split right", group: "Sessions", owner: "window", keys: { key: "\\" } },
  { id: "split-down", label: "Split down", group: "Sessions", owner: "window", keys: { key: "\\", shift: true } },
  { id: "open-vault", label: "Open vault", group: "Vaults", owner: "menu", keys: { key: "o" } },
  { id: "new-entry", label: "New entry", group: "Vaults", owner: "menu", keys: { key: "e" } },
  { id: "new-folder", label: "New folder", group: "Vaults", owner: "menu", keys: { key: "n", shift: true } },
  { id: "lock-all", label: "Lock all vaults", group: "Vaults", owner: "menu", keys: { key: "l", shift: true } },
  { id: "delete-selected", label: "Delete the selected item", group: "Vaults", owner: "window", written: "Delete" },
  { id: "home", label: "Home", group: "View", owner: "menu", keys: { key: "h", shift: true } },
  { id: "toggle-chats", label: "Show or hide chats", group: "View", owner: "menu", keys: { key: "b", shift: true } },
  { id: "toggle-vaults", label: "Show or hide vaults", group: "View", owner: "menu", keys: { key: "b" } },
  { id: "settings", label: "Settings", group: "View", owner: "menu", keys: { key: "," } },
  { id: "password-generator", label: "Password generator", group: "Tools", owner: "menu", keys: { key: "g" } },
  { id: "agent-activity", label: "Agent activity", group: "Tools", owner: "menu", keys: { key: "a", shift: true } },
  { id: "help", label: "Conduit help", group: "Help", owner: "menu", written: "F1" },
];

/** The shortcut as this computer writes it: "⌘N" on a Mac, "Ctrl+N" elsewhere. */
export function shortcutText(def: ShortcutDef, isMac?: boolean): string {
  if (def.written) return def.written;
  return def.keys ? shortcutLabel(def.keys, isMac) : "";
}

export function shortcutsByGroup(): { group: ShortcutGroup; items: ShortcutDef[] }[] {
  const groups: ShortcutGroup[] = ["Chats", "Sessions", "Vaults", "View", "Tools", "Help"];
  return groups.map((group) => ({ group, items: SHORTCUTS.filter((s) => s.group === group) }));
}

/** The accelerator the menu registers for a shortcut, in Electron's words. */
export function menuAccelerator(def: ShortcutDef): string | null {
  if (def.owner !== "menu") return null;
  if (def.written) return def.written;
  if (!def.keys) return null;
  const { key, shift, alt } = def.keys;
  return `CmdOrCtrl+${alt ? "Alt+" : ""}${shift ? "Shift+" : ""}${key.length === 1 ? key.toUpperCase() : key}`;
}
