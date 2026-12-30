import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Kbd } from "../..";

afterEach(cleanup);

describe("Kbd", () => {
  it("renders a kbd element", () => {
    render(<Kbd>Ctrl+P</Kbd>);
    expect(screen.getByText("Ctrl+P").tagName).toBe("KBD");
  });

  it("onFilled swaps the border and text for white, for a hint inside a filled button", () => {
    render(<Kbd onFilled>Ctrl+N</Kbd>);
    const cls = screen.getByText("Ctrl+N").className.split(" ");
    expect(cls).toEqual(expect.arrayContaining(["border-white/40", "text-white"]));
    expect(cls).not.toContain("border-line-strong");
    expect(cls).not.toContain("text-ink-muted");
  });

  it("is a thin box in the app's own font, on one line", () => {
    render(<Kbd>⌘⇧K</Kbd>);
    const key = screen.getByText("⌘⇧K");
    expect(key).toHaveClass("font-sans", "border-line-strong", "text-ink-muted", "whitespace-nowrap");
    expect(key).not.toHaveClass("font-mono");
  });
});
