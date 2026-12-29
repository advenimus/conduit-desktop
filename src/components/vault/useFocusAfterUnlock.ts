import { useCallback, useEffect, useRef } from "react";
import { focusRegion } from "../../lib/focusRegion";

/**
 * Gives the keyboard to the vault pane once an unlock dialog has closed, right before its search, so the next Tab is in
 * the search. The button that opened the dialog is gone by then, and with it the place the focus would go back to. Not to
 * the search itself: its ring would then greet everyone who unlocks. A control that has the focus keeps it.
 * Returns what the dialog calls when its vault is open; a dialog that was cancelled leaves the focus alone.
 */
export function useFocusAfterUnlock(): () => void {
  const opened = useRef(false);
  useEffect(
    () => () => {
      if (!opened.current || document.activeElement !== document.body) return;
      const search = document.querySelector<HTMLElement>("[data-cv-sidebar-search]");
      if (search) focusRegion(search);
    },
    [],
  );
  return useCallback(() => {
    opened.current = true;
  }, []);
}
