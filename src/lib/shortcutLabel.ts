export interface ShortcutKeys {
  key: string;
  shift?: boolean;
  alt?: boolean;
}

const ARROWS: Readonly<Record<string, string>> = { Up: "↑", Down: "↓" };

/** Whether this computer is a Mac, read once; the shortcuts use Cmd there and Ctrl elsewhere. */
export const IS_MAC = typeof navigator !== "undefined" && navigator.platform.toUpperCase().includes("MAC");

/** A shortcut as the person's own keyboard names it: "⌘⇧N" on a Mac, "Ctrl+Shift+N" elsewhere. */
export function shortcutLabel({ key, shift = false, alt = false }: ShortcutKeys, isMac: boolean = IS_MAC): string {
  const shown = isMac && ARROWS[key] ? ARROWS[key] : key.length === 1 ? key.toUpperCase() : key;
  return isMac ? `⌘${alt ? "⌥" : ""}${shift ? "⇧" : ""}${shown}` : `Ctrl+${alt ? "Alt+" : ""}${shift ? "Shift+" : ""}${shown}`;
}

/** A tooltip: the name, then the shortcut in brackets. */
export function withShortcut(name: string, keys: ShortcutKeys, isMac: boolean = IS_MAC): string {
  return `${name} (${shortcutLabel(keys, isMac)})`;
}
