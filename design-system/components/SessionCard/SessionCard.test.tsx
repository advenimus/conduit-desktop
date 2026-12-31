import { createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button, EntryChip, IconButton, SessionCard, StatusDot } from "../..";
import { ownFocusLook } from "../../test/focusRing";

afterEach(cleanup);

const chip = <EntryChip type="ssh" />;

describe("SessionCard", () => {
  it("is one button named by its words, never by its picture", () => {
    const onClick = vi.fn();
    const ref = createRef<HTMLButtonElement>();
    render(
      <SessionCard ref={ref} name="web-01" description="Opened by you" chip={chip} onClick={onClick} data-cv-hook="x">
        <pre>deploy@web-01:~$ uptime</pre>
      </SessionCard>,
    );
    const card = screen.getByRole("button");
    expect(card).toHaveAccessibleName(/web-01.*Opened by you/);
    expect(card).not.toHaveAccessibleName(/uptime/);
    expect(card).toHaveAttribute("type", "button");
    expect(card).toHaveAttribute("data-cv-hook", "x");
    expect(ref.current).toBe(card);
    fireEvent.click(screen.getByText(/uptime/));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("leaves the second line as words, so a hyphen in a vault's name stays narrow", () => {
    render(<SessionCard name="web-01" description="Opened by you · Acme-Prod" chip={chip} />);
    expect(screen.getByText("Opened by you · Acme-Prod")).not.toHaveClass("tabular-nums");
  });

  it("the picture is only looked at: out of reach for the keyboard, and cut off rather than scrolled", () => {
    render(
      <SessionCard name="web-01" chip={chip}>
        <pre>picture</pre>
      </SessionCard>,
    );
    const box = screen.getByText("picture").parentElement as HTMLElement;
    expect(box).toHaveAttribute("aria-hidden", "true");
    expect(box).toHaveAttribute("inert");
    expect(box.classList).toContain("overflow-clip");
  });

  it("shows the green dot unless given another state", () => {
    const { container, rerender } = render(<SessionCard name="web-01" chip={chip} />);
    expect(container.querySelector("[data-cv-state]")).toHaveAttribute("data-cv-state", "connected");
    rerender(<SessionCard name="web-01" chip={chip} status={<StatusDot state="connecting" title="Reconnecting..." />} />);
    expect([...container.querySelectorAll("[data-cv-state]")].map((dot) => dot.getAttribute("data-cv-state"))).toEqual(["connecting"]);
  });

  it("keeps its actions out of the button, so pressing one does not show the session", () => {
    const onClick = vi.fn();
    const onInfo = vi.fn();
    render(<SessionCard name="web-01" chip={chip} onClick={onClick} actions={<IconButton size="sm" icon="infoCircle" label="View info" onClick={onInfo} />} />);
    const info = screen.getByRole("button", { name: "View info" });
    expect(info.parentElement?.closest("button")).toBeNull();
    expect(info.parentElement).toHaveClass("absolute", "pointer-events-none", "[&>button]:pointer-events-auto", "group-focus-within/session:opacity-100");
    fireEvent.click(info);
    expect(onInfo).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("className places the card, and never lands on the button", () => {
    const { container } = render(<SessionCard name="web-01" chip={chip} className="col-span-2" />);
    expect(container.firstElementChild).toHaveClass("col-span-2");
    expect(screen.getByRole("button")).not.toHaveClass("col-span-2");
  });

  it("has its ring outside, where the picture cannot cover it", () => {
    render(<SessionCard name="web-01" chip={chip} />);
    expect(ownFocusLook(screen.getByRole("button"))).toBe("outside");
  });

  it("as a panel only the picture is the button, and the control stands beside the words", () => {
    const onClick = vi.fn();
    const onControl = vi.fn();
    const { container } = render(
      <SessionCard layout="panel" name="db-01" description="Agent is using it" chip={chip} control={<Button size="sm" onClick={onControl}>Take over</Button>} aria-label="Show session" onClick={onClick} className="mt-2">
        <pre>picture</pre>
      </SessionCard>,
    );
    expect(container.firstElementChild).toHaveClass("mt-2");
    const [control, picture] = screen.getAllByRole("button");
    expect(control).toHaveAccessibleName("Take over");
    expect(picture).toHaveAccessibleName("Show session");
    expect(picture).not.toHaveTextContent("db-01");
    fireEvent.click(control);
    expect(onClick).not.toHaveBeenCalled();
    fireEvent.click(picture);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onControl).toHaveBeenCalledTimes(1);
  });

  it("a panel has the same green dot in the same place, before its control, and none once closed", () => {
    const { container, rerender } = render(<SessionCard layout="panel" name="db-01" chip={chip} control={<Button size="sm">Take over</Button>} />);
    const dot = container.querySelector("[data-cv-state]")!;
    expect(dot).toHaveAttribute("data-cv-state", "connected");
    expect(dot.previousElementSibling).toHaveTextContent("db-01");
    expect(dot.nextElementSibling).toHaveTextContent("Take over");
    rerender(<SessionCard layout="panel" name="db-01" chip={chip} status={null} />);
    expect(container.querySelector("[data-cv-state]")).toBeNull();
  });

  it("a panel without a picture is only its words, with nothing to press", () => {
    render(<SessionCard layout="panel" name="lb-01" description="This session is closed." chip={chip} aria-label="Show session" />);
    expect(screen.getByText("This session is closed.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
