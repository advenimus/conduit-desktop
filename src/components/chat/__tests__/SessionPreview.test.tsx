import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

const screenLines = vi.hoisted(() => vi.fn((_id: string, rows: number) => Array.from({ length: rows }, (_, i) => `line ${i + 1}`)));
vi.mock("../../sessions/TerminalView", () => ({ terminalScreenLines: screenLines }));
vi.mock("../../../lib/sessionPreview", () => ({
  fitWithin: vi.fn(),
  screenCanvas: vi.fn(() => null),
  watchPreview: (refresh: () => void) => {
    refresh();
    return () => undefined;
  },
}));

const { default: SessionPreview, TERMINAL_ROWS } = await import("../SessionPreview");

describe("a session card's terminal picture", () => {
  it("shows only whole lines: every row it asks for fits the card's height with its padding", () => {
    const { container } = render(<SessionPreview sessionId="s1" connectionType="ssh" />);
    const card = container.querySelector("[data-cv-session-preview]") as HTMLElement;
    const pre = card.querySelector("pre") as HTMLElement;
    expect(pre.className).toContain("py-2");
    expect(pre.className).toContain("text-meta");
    expect(screenLines).toHaveBeenLastCalledWith("s1", TERMINAL_ROWS);
    // text-meta lines are 16px; py-2 is 8px top and bottom.
    expect(TERMINAL_ROWS * 16 + 2 * 8).toBeLessThanOrEqual(parseInt(card.style.height, 10));
    expect(pre.textContent?.split("\n")).toHaveLength(TERMINAL_ROWS);
  });
});
