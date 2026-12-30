import { useEffect, type RefObject } from "react";
import type { TerminalDisplay } from "../lib/terminalDisplay";

// Fitting resizes the shell behind the terminal, so a drag settles before it refits.
const RESIZE_SETTLE_MS = 100;

/**
 * Refreshes a terminal's display when its box resizes. One that is shown or hidden is told at once: a
 * hidden terminal that prints would otherwise keep the window busy until the resize settled.
 */
export function useTerminalDisplayRefresh(host: RefObject<HTMLElement | null>, display: TerminalDisplay | null): void {
  useEffect(() => {
    const element = host.current;
    if (!element || !display) return;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => display.refresh(), RESIZE_SETTLE_MS);
    };
    let shown: boolean | null = null;
    const boxChanged = () => {
      const before = shown;
      shown = display.isShown();
      if (shown !== before) display.showOrHide();
      if (shown) schedule();
      else window.clearTimeout(timer);
    };
    const observer = new ResizeObserver(boxChanged);
    observer.observe(element);
    window.addEventListener("resize", schedule);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      window.clearTimeout(timer);
    };
  }, [host, display]);
}
