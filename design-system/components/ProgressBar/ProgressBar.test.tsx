import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ProgressBar } from "../..";

afterEach(cleanup);

const fill = (bar: HTMLElement) => bar.firstElementChild as HTMLElement;

describe("ProgressBar", () => {
  it("tells a screen reader what it measures and how much", () => {
    render(<ProgressBar label="Trial used" value={4} max={16} valueText="4 of 16 days" data-cv-trial="" className="mt-3" />);
    const bar = screen.getByRole("progressbar", { name: "Trial used" });
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "16");
    expect(bar).toHaveAttribute("aria-valuenow", "4");
    expect(bar).toHaveAttribute("aria-valuetext", "4 of 16 days");
    expect(fill(bar).style.width).toBe("25%");
    expect(bar.parentElement).toHaveAttribute("data-cv-trial");
    expect(bar.parentElement).toHaveClass("mt-3");
  });

  it.each([
    [140, 100, "100%", "100"],
    [-5, 100, "0%", "0"],
    [3, 0, "0%", "0"],
  ])("stays inside its ends: %d of %d", (value, max, width, now) => {
    render(<ProgressBar label="Upload" value={value} max={max} />);
    const bar = screen.getByRole("progressbar");
    expect(fill(bar).style.width).toBe(width);
    expect(bar).toHaveAttribute("aria-valuenow", now);
  });

  it("runs along the bar when the amount is unknown, and stands still over all of it with reduced motion", () => {
    render(<ProgressBar label="Building" />);
    const bar = screen.getByRole("progressbar");
    expect(bar).not.toHaveAttribute("aria-valuenow");
    expect(fill(bar)).toHaveClass("animate-indeterminate", "motion-reduce:animate-none", "motion-reduce:w-full");
  });

  it("colors the bar and the word at its end, and never the words at its start", () => {
    render(<ProgressBar role="meter" label="Password strength" value={30} tone="danger" start="Strength" end="Weak" />);
    expect(fill(screen.getByRole("meter", { name: "Password strength" }))).toHaveClass("bg-danger");
    expect(screen.getByText("Weak")).toHaveClass("text-danger");
    expect(screen.getByText("Strength").parentElement).toHaveClass("text-ink-muted");
  });

  it("has no line of words without any", () => {
    render(<ProgressBar label="Upload" value={5} />);
    expect(screen.getByRole("progressbar").parentElement?.childElementCount).toBe(1);
  });

  it("keeps a line and a fill in a contrast theme", () => {
    render(<ProgressBar label="Upload" value={5} />);
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveClass("forced-colors:outline-1", "forced-colors:outline-[CanvasText]");
    expect(fill(bar)).toHaveClass("forced-colors:bg-[Highlight]");
  });
});
