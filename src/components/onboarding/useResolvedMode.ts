import { useEffect, useState } from "react";
import { RESOLVED_THEME_EVENT, type ResolvedMode } from "../../lib/appearance/useAppearance";

function currentMode(): ResolvedMode {
  return document.documentElement.classList.contains("light") ? "light" : "dark";
}

/** The light or dark mode the window shows now, so a capture of the app matches the app around it. */
export function useResolvedMode(): ResolvedMode {
  const [mode, setMode] = useState<ResolvedMode>(currentMode);
  useEffect(() => {
    const onChange = () => setMode(currentMode());
    document.addEventListener(RESOLVED_THEME_EVENT, onChange);
    return () => document.removeEventListener(RESOLVED_THEME_EVENT, onChange);
  }, []);
  return mode;
}
