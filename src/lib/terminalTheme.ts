import type { ITerminalOptions, ITheme } from "@xterm/xterm";
import { resolveCssColor, resolveSystemColor, type ColorToken } from "./appearance/resolveCssColor";

/** Windows' contrast themes, and whatever else puts the system's colors in place of the page's. */
export const FORCED_COLORS = "(forced-colors: active)";
/** How far apart, at least, a letter and what is behind it are kept under a contrast theme. */
const FORCED_CONTRAST = 7;

const underForcedColors = () => window.matchMedia(FORCED_COLORS).matches;

const FALLBACKS = {
  dark: { "--c-editor": "#121212", "--c-ink": "#ededed", "--c-ink-muted": "#989898" },
  light: { "--c-editor": "#ffffff", "--c-ink": "#171717", "--c-ink-muted": "#6b6b6b" },
} as const;

type TerminalToken = keyof (typeof FALLBACKS)["dark"];

let warned = false;

function tokenColor(token: TerminalToken, mode: "dark" | "light"): string {
  try {
    return resolveCssColor(token as ColorToken);
  } catch (error) {
    if (!warned) {
      warned = true;
      console.warn("[terminal] Theme tokens are not available yet, using built-in colors", error);
    }
    return FALLBACKS[mode][token];
  }
}

function hexToRgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * The person chose these colors, often to be rid of large bright areas or faint text, so the terminal takes
 * them rather than keeping the app's.
 */
function systemColors(): ITheme {
  const background = resolveSystemColor("Canvas");
  const foreground = resolveSystemColor("CanvasText");
  const selection = resolveSystemColor("Highlight");
  return {
    background,
    foreground,
    cursor: foreground,
    cursorAccent: background,
    selectionBackground: selection,
    selectionInactiveBackground: selection,
    selectionForeground: resolveSystemColor("HighlightText"),
  };
}

/**
 * The colors of a new terminal, or of an open one that has to change. The fixed ANSI colors do not suit every
 * contrast theme's background, and neither do a program's own, so under one xterm moves them until they can be read.
 */
export function terminalColorOptions(): Pick<ITerminalOptions, "theme" | "minimumContrastRatio"> {
  return { theme: getTerminalTheme(), minimumContrastRatio: underForcedColors() ? FORCED_CONTRAST : 1 };
}

/**
 * Build a terminal theme from live CSS variables. The terminal sits directly under its pane's tab
 * strip, so its background is --c-editor. Called on every theme/scheme change so the terminal
 * stays in sync.
 * ANSI colors are kept fixed: they're functional (error = red, etc.).
 * Under forced colors the background, text, cursor and selection are the system's.
 */
export function getTerminalTheme(): ITheme {
  const isDark = document.documentElement.classList.contains("dark");
  const mode = isDark ? "dark" : "light";

  const bg = tokenColor("--c-editor", mode);
  const fg = tokenColor("--c-ink", mode);
  const muted = tokenColor("--c-ink-muted", mode);

  const surface: ITheme = underForcedColors()
    ? systemColors()
    : { background: bg, foreground: fg, cursor: fg, cursorAccent: bg, selectionBackground: hexToRgba(muted, isDark ? 0.3 : 0.25) };

  return {
    ...surface,

    // ANSI colors: fixed across all schemes
    black: "#1e293b",
    red: isDark ? "#ef4444" : "#dc2626",
    green: isDark ? "#22c55e" : "#15803d",
    yellow: isDark ? "#eab308" : "#a16207",
    blue: isDark ? "#3b82f6" : "#2563eb",
    magenta: isDark ? "#a855f7" : "#9333ea",
    cyan: isDark ? "#06b6d4" : "#0e7490",
    white: "#f1f5f9",
    brightBlack: isDark ? "#475569" : "#64748b",
    brightRed: isDark ? "#f87171" : "#dc2626",
    brightGreen: isDark ? "#4ade80" : "#15803d",
    brightYellow: isDark ? "#facc15" : "#a16207",
    brightBlue: isDark ? "#60a5fa" : "#2563eb",
    brightMagenta: isDark ? "#c084fc" : "#9333ea",
    brightCyan: isDark ? "#22d3ee" : "#0e7490",
    brightWhite: "#ffffff",
  };
}
