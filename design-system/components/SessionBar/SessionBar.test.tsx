import { createRef } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button, SessionBar, StatusText } from "../..";

afterEach(cleanup);

const STATES = {
  "nothing yet": null,
  words: "web-01",
  "a state": <StatusText spinner>Running</StatusText>,
  buttons: (
    <>
      <span className="flex-1">Claude Code is driving web-01</span>
      <Button size="sm">Take over</Button>
    </>
  ),
  "a very long name": <span className="truncate">{"reporting-db-01.branch-office.acme.example ".repeat(8)}</span>,
};

describe("SessionBar", () => {
  it("is as high in every state as in the next, and never gives height to what it lies over", () => {
    for (const [state, content] of Object.entries(STATES)) {
      const { container, unmount } = render(<SessionBar>{content}</SessionBar>);
      const bar = container.firstElementChild!;
      expect(bar, state).toHaveClass("h-part-title", "shrink-0");
      expect(bar.className, state).not.toMatch(/(^| )(min-h-|max-h-|h-auto|py-|flex-wrap|flex-col)/);
      unmount();
    }
  });

  it("is what its contents measure their room against, also where a screen places it", () => {
    render(<SessionBar className="mt-3" data-testid="bar" />);
    expect(screen.getByTestId("bar")).toHaveClass("@container", "h-part-title", "mt-3");
  });

  it("holds what it is given, in order, and forwards the ref and data-* to its own box", () => {
    const ref = createRef<HTMLDivElement>();
    render(
      <SessionBar ref={ref} data-cv-session-driver="agent">
        <span>Claude Code is driving web-01</span>
        <Button size="sm">Take over</Button>
      </SessionBar>,
    );
    expect(ref.current).toHaveAttribute("data-cv-session-driver", "agent");
    expect(ref.current).toHaveTextContent("Claude Code is driving web-01Take over");
    expect(screen.getByRole("button", { name: "Take over" })).toBeEnabled();
  });
});
