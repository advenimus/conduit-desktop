import { createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScrollArea } from "../..";

afterEach(cleanup);

describe("ScrollArea", () => {
  it("draws a line over the rows only while some of them are scrolled away", () => {
    render(<ScrollArea data-testid="area" lineProps={{ "data-cv-line": "" }}>web-01</ScrollArea>);
    const area = screen.getByTestId("area");
    const line = document.querySelector("[data-cv-line]")!;
    expect(line).toBe(area.nextElementSibling);
    expect(line).toHaveAttribute("aria-hidden", "true");
    expect(line).toHaveClass("bg-hairline", "opacity-0", "peer-data-scrolled:opacity-100");
    expect(area).toHaveClass("peer");
    for (const [top, scrolled] of [[40, true], [0, false]] as const) {
      area.scrollTop = top;
      fireEvent.scroll(area);
      expect(area.hasAttribute("data-scrolled")).toBe(scrolled);
    }
  });

  it("gives ref, hooks, className and the screen's own scroll handler to the box that scrolls", () => {
    const ref = createRef<HTMLDivElement>();
    const onScroll = vi.fn();
    render(
      <ScrollArea ref={ref} onScroll={onScroll} className="scroll-pb-3" data-cv-hook="x">
        web-01
      </ScrollArea>,
    );
    const area = ref.current!;
    expect(area).toHaveTextContent("web-01");
    expect(area).toHaveAttribute("data-cv-hook", "x");
    expect(area).toHaveClass("overflow-y-auto", "scroll-pb-3");
    area.scrollTop = 40;
    fireEvent.scroll(area);
    expect(onScroll).toHaveBeenCalledTimes(1);
    expect(area).toHaveAttribute("data-scrolled");
  });

  it("keeps the scroll bar's room free also without one, and has 12px for cards or 4px for rows", () => {
    render(
      <>
        <ScrollArea>Cards</ScrollArea>
        <ScrollArea inset="rows">Rows</ScrollArea>
      </>,
    );
    expect(screen.getByText("Cards")).toHaveClass("[scrollbar-gutter:stable]", "pl-3", "pr-1");
    expect(screen.getByText("Rows")).toHaveClass("[scrollbar-gutter:stable]", "pl-1");
    expect(screen.getByText("Rows")).not.toHaveClass("pl-3");
    expect(screen.getByText("Rows")).not.toHaveAttribute("inset");
  });
});
