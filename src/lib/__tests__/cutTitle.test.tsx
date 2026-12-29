import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { titleWhenCut } from "../cutTitle";

function line(widths: { scrollWidth: number; clientWidth: number }): HTMLElement {
  render(<span data-testid="line" onPointerEnter={titleWhenCut}>Primary database server</span>);
  const el = screen.getByTestId("line");
  for (const [name, value] of Object.entries(widths)) Object.defineProperty(el, name, { configurable: true, value });
  return el;
}

describe("the tooltip of a line that may be cut", () => {
  it("says the whole text while it is cut, and goes when there is room again", () => {
    const el = line({ scrollWidth: 200, clientWidth: 100 });
    expect(el).not.toHaveAttribute("title");
    fireEvent.pointerEnter(el);
    expect(el).toHaveAttribute("title", "Primary database server");
    Object.defineProperty(el, "clientWidth", { configurable: true, value: 200 });
    fireEvent.pointerEnter(el);
    expect(el).not.toHaveAttribute("title");
  });
});
