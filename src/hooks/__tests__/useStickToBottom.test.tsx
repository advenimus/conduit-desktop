import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { useStickToBottom } from "../useStickToBottom";

const scrollIntoView = vi.fn();
Element.prototype.scrollIntoView = scrollIntoView;

function List({ rows, chat = "a" }: { rows: number; chat?: string }) {
  const end = useRef<HTMLDivElement>(null);
  useStickToBottom(end, [rows], chat);
  return (
    <div data-testid="scroller" style={{ overflowY: "auto" }}>
      <div>
        {rows}
        <div ref={end} />
      </div>
    </div>
  );
}

function place(el: HTMLElement, { top, height = 1000, view = 400 }: { top: number; height?: number; view?: number }) {
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: height });
  Object.defineProperty(el, "clientHeight", { configurable: true, value: view });
  el.scrollTop = top;
  fireEvent.scroll(el);
}

afterEach(() => {
  cleanup();
  scrollIntoView.mockClear();
});

describe("useStickToBottom", () => {
  it("follows the bottom as the content changes", () => {
    const { rerender } = render(<List rows={1} />);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    rerender(<List rows={2} />);
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it("stops following once the user scrolls up", () => {
    const { rerender, getByTestId } = render(<List rows={1} />);
    place(getByTestId("scroller"), { top: 100 });
    scrollIntoView.mockClear();
    rerender(<List rows={2} />);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("follows again after the user returns to the bottom", () => {
    const { rerender, getByTestId } = render(<List rows={1} />);
    const scroller = getByTestId("scroller");
    place(scroller, { top: 100 });
    place(scroller, { top: 580 });
    scrollIntoView.mockClear();
    rerender(<List rows={2} />);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("starts at the bottom again for another chat", () => {
    const { rerender, getByTestId } = render(<List rows={1} chat="a" />);
    place(getByTestId("scroller"), { top: 100 });
    scrollIntoView.mockClear();
    rerender(<List rows={2} chat="b" />);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });
});
