import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFadingScrollbar } from "../useFadingScrollbar";

function Scroller() {
  return <div data-testid="scroller" onScroll={useFadingScrollbar()} />;
}

const bar = () => Number(screen.getByTestId("scroller").style.getPropertyValue("--sb-opacity"));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useFadingScrollbar", () => {
  it("hides the bar until the page scrolls, and fades it out after", () => {
    render(<Scroller />);
    expect(bar()).toBe(0);
    fireEvent.scroll(screen.getByTestId("scroller"));
    expect(bar()).toBe(1);
    vi.advanceTimersByTime(790);
    expect(bar()).toBe(1);
    vi.advanceTimersByTime(500);
    expect(bar()).toBeGreaterThan(0.3);
    expect(bar()).toBeLessThan(0.7);
    vi.advanceTimersByTime(700);
    expect(bar()).toBe(0);
  });

  it("shows it whole again when the page scrolls during the fade", () => {
    render(<Scroller />);
    fireEvent.scroll(screen.getByTestId("scroller"));
    vi.advanceTimersByTime(1300);
    fireEvent.scroll(screen.getByTestId("scroller"));
    vi.advanceTimersByTime(700);
    expect(bar()).toBe(1);
  });

  it("stops when the page goes", () => {
    const { unmount } = render(<Scroller />);
    fireEvent.scroll(screen.getByTestId("scroller"));
    vi.advanceTimersByTime(1000);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
