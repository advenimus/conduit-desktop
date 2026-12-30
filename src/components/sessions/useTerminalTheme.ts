import { useEffect } from "react";
import type { Terminal } from "@xterm/xterm";
import { FORCED_COLORS, terminalColorOptions } from "../../lib/terminalTheme";

/** Keeps an open terminal in the app's colors when light, dark or the scheme changes, and in the system's while it forces its own. */
export function useTerminalTheme(terminal: Terminal | null): void {
  useEffect(() => {
    if (!terminal) return;
    const recolor = () => {
      const { theme, minimumContrastRatio } = terminalColorOptions();
      terminal.options.theme = theme;
      terminal.options.minimumContrastRatio = minimumContrastRatio;
    };
    const forced = window.matchMedia(FORCED_COLORS);
    document.addEventListener("conduit:resolved-theme-change", recolor);
    forced.addEventListener("change", recolor);
    return () => {
      document.removeEventListener("conduit:resolved-theme-change", recolor);
      forced.removeEventListener("change", recolor);
    };
  }, [terminal]);
}
