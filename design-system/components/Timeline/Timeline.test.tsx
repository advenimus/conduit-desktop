import { createRef } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StatusText, Timeline, TimelineItem } from "../..";
import { ownFocusLook } from "../../test/focusRing";

afterEach(cleanup);

describe("Timeline", () => {
  it("is an ordered list of what happened, in the order given", () => {
    const ref = createRef<HTMLOListElement>();
    render(
      <Timeline ref={ref} aria-label="Agent activity">
        <TimelineItem subject="web-01" time="2m ago">Ran a command</TimelineItem>
        <TimelineItem time="11m ago">Listed entries</TimelineItem>
      </Timeline>,
    );
    expect(ref.current?.tagName).toBe("OL");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Ran a command web-012m ago", "Listed entries11m ago"]);
  });

  it("is a button only when it opens something", () => {
    const onClick = vi.fn();
    render(
      <Timeline>
        <TimelineItem subject="web-01" time="2m ago" onClick={onClick} data-cv-hook="x">Ran a command</TimelineItem>
        <TimelineItem time="11m ago">Listed entries</TimelineItem>
      </Timeline>,
    );
    const button = screen.getByRole("button");
    expect(button.closest("li")).toHaveAttribute("data-cv-hook", "x");
    expect(ownFocusLook(button)).toBe("inside");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("says how it ended right before the time, and names the vault after the subject", () => {
    render(
      <Timeline>
        <TimelineItem subject="Domain Admin" place="Work" outcome={<StatusText tone="danger">Denied</StatusText>} time="41m ago">Read a credential</TimelineItem>
      </Timeline>,
    );
    const item = screen.getByRole("listitem");
    expect(item).toHaveTextContent("Read a credential Domain Admin Work");
    expect(within(item).getByText("Denied").parentElement).toHaveTextContent("Denied41m ago");
  });

  it("is sure of half the line for the words and half for the subject, so short words are never cut", () => {
    render(
      <Timeline>
        <TimelineItem subject="web-01" time="2m ago">Ran a command</TimelineItem>
        <TimelineItem time="11m ago">Listed entries</TimelineItem>
      </Timeline>,
    );
    const words = screen.getByText("Ran a command");
    expect(words).toHaveClass("truncate");
    expect(words.parentElement).toHaveClass("grid", "max-w-full", "grid-cols-[minmax(0,max-content)_minmax(0,max-content)]");
    expect(words.nextElementSibling).toHaveClass("overflow-hidden", "text-ellipsis");
  });

  it("the line goes from ring to ring and stops at the last one", () => {
    render(
      <Timeline>
        <TimelineItem time="2m ago">Listed entries</TimelineItem>
      </Timeline>,
    );
    const line = [...screen.getByRole("listitem").classList].filter((name) => name.includes("after:"));
    expect(line.length).toBeGreaterThan(0);
    expect(line.every((name) => name.startsWith("not-last:"))).toBe(true);
  });
});
