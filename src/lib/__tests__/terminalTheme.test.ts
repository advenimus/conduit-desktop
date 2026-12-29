import { afterEach, describe, expect, it, vi } from "vitest";
import { COLOR_SCHEMES, DEFAULT_SCHEME } from "@conduit/design-system";
import SHELL_COLORS from "../appearance/shell-colors.json";
import { getTerminalTheme } from "../terminalTheme";

const HEX = /^#[0-9a-f]{6}$/;

function stubComputedColors(colors: Record<string, string>): void {
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element, pseudo?: string | null) => {
    const token = (element as HTMLElement).style?.color?.match(/^var\((--c-[\w-]+)\)$/)?.[1];
    if (!token) return real(element, pseudo);
    // Like Chromium: an unknown token inherits the parent's color.
    const inherited = (element.parentElement as HTMLElement | null)?.style.color || "rgb(0, 0, 0)";
    return { color: colors[token] ?? inherited } as CSSStyleDeclaration;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.classList.remove("dark", "light");
});

describe("getTerminalTheme", () => {
  it("uses the editor surface, resolved to hex even when the token is a color-mix()", () => {
    document.documentElement.classList.add("dark");
    stubComputedColors({
      "--c-editor": "color(srgb 0.0705882 0.0745098 0.0784314)",
      "--c-ink": "rgb(237, 237, 237)",
      "--c-ink-muted": "rgb(157, 157, 157)",
      "--c-shell": "rgb(25, 26, 27)",
    });
    const theme = getTerminalTheme();
    expect(theme.background).toBe("#121314");
    expect(theme.foreground).toBe("#ededed");
    expect(theme.cursor).toBe("#ededed");
    expect(theme.cursorAccent).toBe("#121314");
    expect(theme.selectionBackground).toBe("rgba(157, 157, 157, 0.3)");
  });

  it("flattens a translucent token before using it", () => {
    document.documentElement.classList.add("light");
    stubComputedColors({
      "--c-editor": "rgb(255, 255, 255)",
      "--c-ink": "rgb(32, 32, 32)",
      "--c-ink-muted": "rgba(0, 0, 0, 0.5)",
      "--c-shell": "rgb(250, 250, 253)",
    });
    const theme = getTerminalTheme();
    expect(theme.background).toMatch(HEX);
    expect(theme.selectionBackground).toBe("rgba(125, 125, 127, 0.25)");
  });

  it("falls back to fixed hex colors when the tokens are not available", () => {
    document.documentElement.classList.add("dark");
    stubComputedColors({});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const theme = getTerminalTheme();
    expect(theme.background).toMatch(HEX);
    expect(theme.foreground).toMatch(HEX);
    expect(theme.selectionBackground).toMatch(/^rgba\(\d+, \d+, \d+, 0\.3\)$/);
    expect(warn).toHaveBeenCalled();
  });

  it.each(["dark", "light"] as const)("falls back to the default scheme's own colors in %s mode", (mode) => {
    document.documentElement.classList.add(mode);
    stubComputedColors({});
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const scheme = COLOR_SCHEMES.find((s) => s.id === DEFAULT_SCHEME)!;
    const theme = getTerminalTheme();
    expect(theme.background).toBe(scheme.preview[mode].editor.toLowerCase());
    expect(theme.foreground).toBe({ dark: "#ededed", light: "#171717" }[mode]);
    const muted = SHELL_COLORS[DEFAULT_SCHEME][mode].fg;
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(muted.slice(at, at + 2), 16));
    expect(theme.selectionBackground).toContain(`rgba(${r}, ${g}, ${b}, `);
  });

  it("keeps the fixed ANSI palette", () => {
    document.documentElement.classList.add("dark");
    stubComputedColors({});
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const theme = getTerminalTheme();
    expect(theme.red).toBe("#ef4444");
    expect(theme.brightWhite).toBe("#ffffff");
  });

  it("keeps every colored word readable on the light page, also in the small pictures on Home", () => {
    document.documentElement.classList.add("light");
    stubComputedColors({});
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const theme = getTerminalTheme();
    const luminance = (hex: string) =>
      [1, 3, 5]
        .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const onWhite = (hex: string) => 1.05 / (luminance(hex) + 0.05);
    const names = ["red", "green", "yellow", "blue", "magenta", "cyan", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan"] as const;
    expect(names.filter((name) => onWhite(theme[name]!) < 4.5)).toEqual([]);
  });
});
