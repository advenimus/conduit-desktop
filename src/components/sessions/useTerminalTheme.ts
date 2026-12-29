import { useEffect } from "react";
import type { Terminal } from "@xterm/xterm";
import { getTerminalTheme } from "../../lib/terminalTheme";

/** Keeps an open terminal in the app's colors when light, dark or the scheme changes. */
export function useTerminalTheme(terminal: Terminal | null): void {
  useEffect(() => {
    if (!terminal) return;
    const recolor = () => {
      terminal.options.theme = getTerminalTheme();
    };
    document.addEventListener("conduit:resolved-theme-change", recolor);
    return () => document.removeEventListener("conduit:resolved-theme-change", recolor);
  }, [terminal]);
}
