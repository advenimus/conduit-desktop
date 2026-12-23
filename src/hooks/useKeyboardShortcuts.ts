import { useEffect } from "react";

/**
 * The keys only the window handles. Every key with Cmd or Ctrl that has a menu item is registered by
 * the menu (electron/services/menu/app-menu.ts), so it works wherever the cursor is and is never
 * handled twice; the list of both owners is src/lib/shortcuts.ts.
 */
interface WindowShortcut {
  key: string;
  /** Needs Ctrl itself (not Cmd), as Ctrl+Tab does on every computer. */
  ctrlOnly?: boolean;
  /** Needs Cmd on a Mac or Ctrl elsewhere. */
  primary?: boolean;
  shift?: boolean;
  event: string;
}

const WINDOW_SHORTCUTS: readonly WindowShortcut[] = [
  { key: "Tab", ctrlOnly: true, event: "conduit:next-tab" },
  { key: "Tab", ctrlOnly: true, shift: true, event: "conduit:prev-tab" },
  { key: "\\", primary: true, event: "conduit:split-right" },
  { key: "\\", primary: true, shift: true, event: "conduit:split-down" },
  { key: "Delete", event: "conduit:delete-selected" },
  { key: "Backspace", event: "conduit:delete-selected" },
];

function isTextField(target: HTMLElement): boolean {
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;
}

function matches(shortcut: WindowShortcut, e: KeyboardEvent): boolean {
  if (e.key.toLowerCase() !== shortcut.key.toLowerCase() || e.altKey || e.shiftKey !== !!shortcut.shift) return false;
  if (shortcut.ctrlOnly) return e.ctrlKey && !e.metaKey;
  if (shortcut.primary) return e.ctrlKey !== e.metaKey;
  return !e.ctrlKey && !e.metaKey;
}

export function useKeyboardShortcuts() {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;

      // A session with keyboard focus takes every key: the remote computer or the shell is typing.
      if (target.closest("[data-session-keyboard]")) return;

      const typing = isTextField(target);
      for (const shortcut of WINDOW_SHORTCUTS) {
        // Keys with Cmd or Ctrl run wherever the cursor is; a plain key is the text field's own.
        const withModifier = !!shortcut.ctrlOnly || !!shortcut.primary;
        if (typing && !withModifier) continue;
        if (!matches(shortcut, e)) continue;
        e.preventDefault();
        document.dispatchEvent(new CustomEvent(shortcut.event));
        return;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}
