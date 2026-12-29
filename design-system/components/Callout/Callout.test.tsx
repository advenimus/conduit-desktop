import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Button, Callout } from "../..";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("Callout", () => {
  it("danger callouts put their text in p[data-cv-error]", () => {
    render(<Callout tone="danger">That password did not work.</Callout>);
    const error = document.querySelector("[data-cv-error]");
    expect(error?.tagName).toBe("P");
    expect(error).toHaveTextContent("That password did not work.");
  });

  it("other tones have no error hook, and actions are small buttons", () => {
    const onRetry = vi.fn();
    render(
      <Callout tone="info" title="Heads up" actions={<Button size="sm" onClick={onRetry}>Retry</Button>}>
        Sync is paused.
      </Callout>,
    );
    expect(document.querySelector("[data-cv-error]")).toBeNull();
    expect(screen.getByText("Heads up").className).toContain("font-semibold");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("each tone sits on its own tint and line; only the icon carries the tone color", () => {
    const tones = ["info", "warning", "danger", "success"] as const;
    const tint = {
      info: ["bg-info-bg", "border-info-border"],
      warning: ["bg-waiting", "border-waiting-line"],
      danger: ["bg-danger-bg", "border-danger-border"],
      success: ["bg-success-bg", "border-success-border"],
    };
    const { container } = render(<>{tones.map((t) => <Callout key={t} tone={t} title={t}>Body</Callout>)}</>);
    const boxes = [...container.children] as HTMLElement[];
    tones.forEach((tone, i) => {
      const cls = boxes[i].className.split(" ");
      expect(cls).toEqual(expect.arrayContaining(tint[tone]));
      expect(cls.some((c) => /^text-(info|warning|danger|success)$/.test(c))).toBe(false);
      expect(boxes[i].querySelector("svg")?.closest(`.text-${tone}`)).not.toBeNull();
    });
  });

  it("has no close button unless onDismiss is set", () => {
    render(<Callout title="Heads up">Sync is paused.</Callout>);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("with onDismiss, ends with a small Dismiss button that calls it", () => {
    const onDismiss = vi.fn();
    const onStart = vi.fn();
    const { container } = render(
      <Callout size="sm" title="Try Pro free for 30 days" onDismiss={onDismiss} actions={<Button size="sm" onClick={onStart}>Start free trial</Button>} />,
    );
    const dismiss = screen.getByRole("button", { name: "Dismiss" });
    expect(dismiss).toHaveAttribute("title", "Dismiss");
    expect(dismiss.className).toContain("size-6");
    expect(container.firstElementChild?.lastElementChild).toBe(dismiss);

    fireEvent.click(dismiss);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onStart).not.toHaveBeenCalled();
  });

  it("takes a dismissLabel and keeps the danger error hook", () => {
    const onDismiss = vi.fn();
    render(
      <Callout tone="danger" onDismiss={onDismiss} dismissLabel="Hide this error">
        That password did not work.
      </Callout>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Hide this error" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(document.querySelector("p[data-cv-error]")).toHaveTextContent("That password did not work.");
  });
});

describe("Callout", () => {
  it("shows the tone glyph by default and no icon with icon={null}", () => {
    const { container, rerender } = render(<Callout tone="warning">Check this</Callout>);
    expect(container.querySelector("svg")).not.toBeNull();
    rerender(<Callout tone="warning" icon={null}>Check this</Callout>);
    expect(container.querySelector("svg")).toBeNull();
    expect(classes(container.firstElementChild)).toContain("rounded-lg");
  });

  it("neutral is a see-through gray with a line and a muted glyph", () => {
    const { container } = render(<Callout tone="neutral">Nothing is shared yet.</Callout>);
    const root = container.firstElementChild!;
    expect(classes(root)).toEqual(expect.arrayContaining(["bg-hover", "border-line", "rounded-lg"]));
    expect(classes(root.querySelector("svg"))).toContain("text-ink-muted");
  });

  it("plain is one unboxed line with the tone's glyph, the text and the actions inline", () => {
    const { container } = render(
      <Callout plain tone="warning" size="sm" data-cv-plan="" actions={<button type="button">See plans</button>}>
        Scheduled chats run on Pro and Team.
      </Callout>,
    );
    const root = container.firstElementChild!;
    expect(root).toHaveAttribute("data-cv-plan");
    expect(classes(root)).toEqual(expect.arrayContaining(["flex", "items-center", "min-h-7", "text-meta"]));
    expect(classes(root).some((c) => /^(border|rounded|bg-|p-)/.test(c))).toBe(false);
    expect(classes(root.querySelector("svg"))).toContain("text-warning");
    expect(root.lastElementChild).toContainElement(screen.getByRole("button", { name: "See plans" }));
  });

  it("plain danger keeps its text in <p data-cv-error> for the harness", () => {
    render(<Callout plain tone="danger">That password did not work.</Callout>);
    expect(screen.getByText("That password did not work.")).toHaveAttribute("data-cv-error");
  });
});

describe("Callout as wide as a page", () => {
  it("has its actions beside the words, and keeps the tone, the hooks and the close button", () => {
    const { container } = render(
      <Callout wide tone="danger" title="Local backup failed" data-cv-hook="x" actions={<Button size="sm">Open Backup settings</Button>} onDismiss={() => {}}>
        Disk full
      </Callout>,
    );
    const root = container.firstElementChild!;
    expect(root).toHaveAttribute("data-cv-hook", "x");
    expect(classes(root)).toEqual(expect.arrayContaining(["bg-danger-bg", "border-danger-border"]));
    expect(screen.getByText("Disk full")).toHaveAttribute("data-cv-error");
    const words = screen.getByText("Disk full").parentElement!;
    expect(words.nextElementSibling).toContainElement(screen.getByRole("button", { name: "Open Backup settings" }));
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeInTheDocument();
  });

  it("opens a sheet under the words without drawing the button again, so it keeps the focus", () => {
    const notice = (open: boolean) => (
      <Callout wide tone="warning" title="2 passwords" actions={<Button size="sm">Show entries</Button>} details={open && <p>Domain Admin</p>} />
    );
    const { rerender } = render(notice(false));
    const button = screen.getByRole("button");
    button.focus();
    rerender(notice(true));
    expect(button).toHaveFocus();
    expect(classes(screen.getByText("Domain Admin").parentElement)).toEqual(expect.arrayContaining(["bg-sheet", "border-waiting-line"]));
  });
});

describe("Callout padding", () => {
  it("takes 2px off the side the icon sits on, and none without one", () => {
    const { container, rerender } = render(<Callout tone="warning">Check this</Callout>);
    expect(classes(container.firstElementChild)).toEqual(expect.arrayContaining(["pl-2.5", "pr-3"]));
    rerender(<Callout tone="warning" icon={null}>Check this</Callout>);
    expect(classes(container.firstElementChild)).toEqual(expect.arrayContaining(["pl-3", "pr-3"]));
    rerender(<Callout tone="warning" size="sm">Check this</Callout>);
    expect(classes(container.firstElementChild)).toEqual(expect.arrayContaining(["pl-2", "pr-2.5", "text-meta"]));
  });

  it("keeps every action reachable in a narrow pane by letting them wrap", () => {
    render(<Callout actions={<button type="button">Review</button>}>Check this</Callout>);
    expect(classes(screen.getByRole("button", { name: "Review" }).parentElement)).toContain("flex-wrap");
  });

  it("stands the actions of a small one closer together, so two fit in a side pane", () => {
    const { rerender } = render(<Callout actions={<button type="button">Review</button>}>Check this</Callout>);
    const gap = () => classes(screen.getByRole("button", { name: "Review" }).parentElement).filter((c) => c.startsWith("gap-"));
    expect(gap()).toEqual(["gap-2"]);
    rerender(<Callout size="sm" actions={<button type="button">Review</button>}>Check this</Callout>);
    expect(gap()).toEqual(["gap-1.5"]);
  });
});
