import { createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Tray, TrayCard, TrayHead, TraySheet } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

const sheet = (container: HTMLElement) => container.querySelector("[data-tray-sheet]");

describe("TrayCard", () => {
  it("is a section named by its title, and forwards ref, data-* and className", () => {
    const ref = createRef<HTMLElement>();
    render(
      <TrayCard ref={ref} title="Recently connected" description="From this computer" data-cv-hook="x" className="last-class">
        rows
      </TrayCard>,
    );
    const card = screen.getByRole("region", { name: "Recently connected" });
    expect(ref.current).toBe(card);
    expect(card).toHaveAttribute("data-cv-hook", "x");
    expect(card.className.endsWith("last-class")).toBe(true);
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent("Recently connected");
  });

  it("puts the content on a sheet, and without content is only the tray", () => {
    const view = render(<TrayCard title="Client vault">rows</TrayCard>);
    expect(sheet(view.container)).toHaveTextContent("rows");
    view.rerender(<TrayCard title="Client vault" collapsible actions={<button type="button">Unlock</button>} />);
    expect(sheet(view.container)).toBeNull();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Unlock"]);
  });

  it("tells rows inside which surface they lie on, for the actions that cover their meta", () => {
    const { container } = render(<TrayCard title="Recently connected">rows</TrayCard>);
    expect(sheet(container)?.className).toContain("[--row-surface:var(--c-sheet)]");
  });

  it("opens and closes with its title, and the actions stay outside that button", () => {
    const onOpenChange = vi.fn();
    const { container } = render(
      <TrayCard title="Acme Infrastructure" description="19 entries" collapsible onOpenChange={onOpenChange} actions={<button type="button">Lock</button>}>
        rows
      </TrayCard>,
    );
    const title = screen.getByRole("button", { name: /Acme Infrastructure/ });
    expect(title).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(title.getAttribute("aria-controls") ?? "")).toBe(sheet(container));
    expect(title).not.toContainElement(screen.getByRole("button", { name: "Lock" }));

    fireEvent.click(title);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(title).toHaveAttribute("aria-expanded", "false");
    expect(title).not.toHaveAttribute("aria-controls");
    expect(sheet(container)).toBeNull();
  });

  it("follows `open` when it is given", () => {
    const onOpenChange = vi.fn();
    const { container } = render(
      <TrayCard title="Earlier" collapsible open={false} onOpenChange={onOpenChange}>
        rows
      </TrayCard>,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(sheet(container)).toBeNull();
  });

  it("the title button has its ring inside, where the tray's edge cannot cut it", () => {
    render(<TrayCard title="Earlier" collapsible>rows</TrayCard>);
    const title = screen.getByRole("button");
    expect(ownFocusLook(title)).toBe("inside");
    expect(pageFocusLook(title)).toBe("inside");
  });

  it("keeps 4px between a question and the meta that has no room beside it", () => {
    render(<TrayCard tone="waiting" title="Run a command?" meta="Always asks" />);
    expect(screen.getByText("Always asks").parentElement).toHaveClass("flex-wrap", "gap-y-1");
  });

  it("waiting is amber on both layers, and its title is never cut short", () => {
    const { container } = render(<TrayCard tone="waiting" title="Run a command?">words</TrayCard>);
    expect(screen.getByRole("region").classList).toContain("bg-waiting");
    expect(sheet(container)?.classList).toContain("border-waiting-line");
    expect(screen.getByText("Run a command?").classList).not.toContain("truncate");
  });

  it("cuts a second line that is a fact, and wraps one that says what to do", () => {
    render(
      <>
        <TrayHead title="Acme Infrastructure" description="19 entries, 2 open" />
        <TrayHead title="2 messages on hold" description="Not sent. Press Send now on one." wrap />
      </>,
    );
    expect(screen.getByText("19 entries, 2 open")).toHaveClass("truncate");
    expect(screen.getByText("Not sent. Press Send now on one.")).not.toHaveClass("truncate");
  });

  it("gives the words on the right a line of their own with wrap, when there is no room beside the title", () => {
    render(
      <>
        <TrayHead title="Agent activity" meta="12 today" />
        <TrayHead title="2 messages waiting" meta="Claude reads them after this step" wrap leading={<svg />} />
      </>,
    );
    expect(screen.getByText("12 today").parentElement).not.toHaveClass("flex-wrap");
    expect(screen.getByText("Claude reads them after this step").parentElement).toHaveClass("flex-wrap");
    expect(screen.getByText("Claude reads them after this step")).toHaveClass("pl-6");
  });

  it("runs under the next box with tucked, so its round corners do not show", () => {
    render(
      <>
        <Tray data-testid="tucked" tucked>Waiting</Tray>
        <Tray data-testid="plain">Alone</Tray>
      </>,
    );
    expect(screen.getByTestId("tucked")).toHaveClass("-mb-6.25", "pb-6");
    expect(screen.getByTestId("plain").className).not.toMatch(/mb-|pb-/);
    expect(screen.getByTestId("tucked")).not.toHaveAttribute("tucked");
  });

  it("the two layers also work alone, under a head of the screen's own", () => {
    const { container } = render(
      <Tray data-cv-hook="tray">
        <div>My own head</div>
        <TraySheet inset="none">rows</TraySheet>
      </Tray>,
    );
    expect(container.querySelector("[data-cv-hook=tray]")).toContainElement(sheet(container) as HTMLElement);
  });
});
