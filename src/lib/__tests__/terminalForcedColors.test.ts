/** With a contrast theme the terminal takes the system's colors, and they can be read. */
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { renderHook, cleanup, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveCssColor } from "../appearance/resolveCssColor";
import { terminalColorOptions } from "../terminalTheme";
import { createXtermDisplay } from "../xtermDisplay";
import { useTerminalTheme } from "../../components/sessions/useTerminalTheme";

/** Dark contrast theme, as Chromium reports it. */
const SYSTEM: Record<string, string> = { Canvas: "rgb(0, 0, 0)", CanvasText: "rgb(255, 255, 255)", Highlight: "rgba(0, 230, 255, 0.8)", HighlightText: "rgb(0, 0, 0)" };
const TOKENS: Record<string, string> = { "--c-editor": "rgb(255, 255, 255)", "--c-ink": "rgb(23, 23, 23)", "--c-ink-muted": "rgb(107, 107, 107)", "--c-shell": "rgb(250, 250, 250)" };

let forced = false;
let watchers = new Set<() => void>();

/**
 * Chromium, as far as colors go: under forced colors an element computes the system's text color for any color of
 * the page's, unless it or a box around it is taken out with forced-color-adjust, and a system color stays itself.
 */
beforeEach(() => {
  forced = false;
  watchers = new Set();
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    get matches() {
      return query === "(forced-colors: active)" && forced;
    },
    addEventListener: (_type: string, listener: () => void) => watchers.add(listener),
    removeEventListener: (_type: string, listener: () => void) => watchers.delete(listener),
  }));
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element, pseudo?: string | null) => {
    const asked = (element as HTMLElement).style?.color ?? "";
    const token = /^var\((--c-[\w-]+)\)$/.exec(asked)?.[1];
    const system = Object.keys(SYSTEM).find((name) => name.toLowerCase() === asked.toLowerCase());
    if (!token && !system) return real(element, pseudo);
    let optedOut = false;
    for (let box: HTMLElement | null = element as HTMLElement; box; box = box.parentElement) optedOut ||= box.style.getPropertyValue("forced-color-adjust") === "none";
    if (system) return { color: SYSTEM[system] } as CSSStyleDeclaration;
    return { color: forced && !optedOut ? SYSTEM.CanvasText : TOKENS[token as string] } as CSSStyleDeclaration;
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const toggle = (on: boolean) => {
  forced = on;
  for (const watcher of [...watchers]) watcher();
};

describe("the terminal under forced colors", () => {
  it("reads a token's own color, not the text color the system puts in its place", () => {
    forced = true;
    expect(resolveCssColor("--c-editor")).toBe("#ffffff");
    expect(resolveCssColor("--c-ink")).toBe("#171717");
  });

  it("takes its colors from the contrast theme, so text and what is behind it differ", () => {
    forced = true;
    const { theme } = terminalColorOptions();
    expect(theme).toMatchObject({
      background: "#000000",
      foreground: "#ffffff",
      cursor: "#ffffff",
      cursorAccent: "#000000",
      selectionBackground: "#00b8cc",
      selectionInactiveBackground: "#00b8cc",
      selectionForeground: "#000000",
    });
  });

  it("keeps a program's own colors readable against the contrast theme, and leaves them alone otherwise", () => {
    expect(terminalColorOptions().minimumContrastRatio).toBe(1);
    forced = true;
    expect(terminalColorOptions().minimumContrastRatio).toBe(7);
  });

  it("is in the app's colors without a contrast theme", () => {
    const { theme } = terminalColorOptions();
    expect(theme).toMatchObject({ background: "#ffffff", foreground: "#171717", cursor: "#171717", selectionBackground: "rgba(107, 107, 107, 0.25)" });
    expect(theme).not.toHaveProperty("selectionForeground");
  });

  it("recolors an open terminal when a contrast theme goes on and off, and stops listening when closed", () => {
    const terminal = { options: {} } as unknown as Terminal;
    const view = renderHook(() => useTerminalTheme(terminal));
    act(() => toggle(true));
    expect(terminal.options.theme?.background).toBe("#000000");
    expect(terminal.options.minimumContrastRatio).toBe(7);
    act(() => toggle(false));
    expect(terminal.options.theme?.background).toBe("#ffffff");
    expect(terminal.options.minimumContrastRatio).toBe(1);
    view.unmount();
    expect(watchers.size).toBe(0);
  });

  it("draws itself in those colors with either renderer: the system does not repaint its box", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const box = document.body.appendChild(document.createElement("div"));
    const display = createXtermDisplay(new Terminal(), new FitAddon(), box);
    expect(box.classList).toContain("forced-color-adjust-none");
    display.dispose();
    box.remove();
  });
});
