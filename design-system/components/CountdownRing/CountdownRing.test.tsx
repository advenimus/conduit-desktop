import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CountdownRing } from "../..";

afterEach(cleanup);

const LABEL = "Time left for this code";
const circles = (ring: HTMLElement) => [...ring.querySelectorAll("circle")];
const arc = (ring: HTMLElement) => circles(ring)[1];

/** How much of the ring is drawn, from 0 to 1. */
function drawn(ring: HTMLElement): number {
  const [whole, missing] = ["stroke-dasharray", "stroke-dashoffset"].map((name) => Number(arc(ring).getAttribute(name)));
  return 1 - missing / whole;
}

describe("CountdownRing", () => {
  it("names what runs out and gives a screen reader the seconds, also when they are not shown", () => {
    render(<CountdownRing label={LABEL} remaining={12} period={30} data-cv-ring="" className="ml-2" />);
    const ring = screen.getByRole("timer", { name: LABEL });
    expect(ring).toHaveTextContent("12s");
    expect(screen.getByText("12s")).toHaveClass("sr-only");
    expect(ring).toHaveAttribute("data-cv-ring");
    expect(ring).toHaveClass("ml-2");
  });

  it("shows the seconds beside the ring when asked", () => {
    render(<CountdownRing label={LABEL} remaining={12} period={30} showSeconds />);
    expect(screen.getByText("12s")).not.toHaveClass("sr-only");
    expect(screen.getByText("12s")).toHaveClass("text-meta", "tabular-nums", "text-ink-muted");
  });

  it.each([
    [30, 30, 1],
    [15, 30, 0.5],
    [45, 30, 1],
  ])("draws %d of %d", (remaining, period, share) => {
    render(<CountdownRing label={LABEL} remaining={remaining} period={period} />);
    expect(drawn(screen.getByRole("timer"))).toBeCloseTo(share);
  });

  it.each([
    [0, 30],
    [-1, 30],
    [3, 0],
  ])("is empty, without a dot, for %d of %d", (remaining, period) => {
    render(<CountdownRing label={LABEL} remaining={remaining} period={period} />);
    expect(circles(screen.getByRole("timer"))).toHaveLength(1);
  });

  it("turns red, ring and seconds, for the last 5 seconds and not before", () => {
    const view = render(<CountdownRing label={LABEL} remaining={6} period={30} showSeconds />);
    const ring = screen.getByRole("timer");
    expect(arc(ring)).toHaveClass("text-ink-secondary");
    expect(arc(ring)).not.toHaveClass("text-danger");

    view.rerender(<CountdownRing label={LABEL} remaining={5} period={30} showSeconds />);
    expect(arc(ring)).toHaveClass("text-danger");
    expect(screen.getByText("5s")).toHaveClass("text-danger");
  });

  it("draws only what is left in a contrast theme", () => {
    render(<CountdownRing label={LABEL} remaining={12} period={30} />);
    const [track, left] = circles(screen.getByRole("timer"));
    expect(track).toHaveClass("forced-colors:text-transparent");
    expect(left).toHaveClass("forced-colors:text-[Highlight]");
  });
});
