import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Banner } from "../..";

afterEach(cleanup);

describe("Banner", () => {
  it("keeps role=status, span.flex-1 with data-cv-banner-text and exact button labels", () => {
    const onReview = vi.fn();
    render(
      <Banner tone="warn" actions={[{ label: "Review", onClick: onReview, primary: true }, { label: "Not Now", onClick: () => {} }]}>
        3 changes need review
      </Banner>,
    );
    const banner = screen.getByRole("status");
    const text = banner.querySelector("span.flex-1");
    expect(text).toHaveAttribute("data-cv-banner-text");
    expect(text).toHaveTextContent("3 changes need review");
    const labels = [...banner.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(labels).toEqual(["Review", "Not Now"]);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(onReview).toHaveBeenCalled();
    expect(banner).toHaveClass("bg-waiting");
  });

  it("draws actions as small buttons, filled where primary", () => {
    render(
      <Banner tone="lock" actions={[{ label: "Use here instead", onClick: () => {}, primary: true }, { label: "Later", onClick: () => {}, disabled: true }]}>
        This vault is open on another device.
      </Banner>,
    );
    const primary = screen.getByRole("button", { name: "Use here instead" }).className.split(" ");
    const secondary = screen.getByRole("button", { name: "Later" });
    expect(primary).toEqual(expect.arrayContaining(["h-control-sm", "bg-btn-primary"]));
    expect(primary).not.toContain("underline");
    expect(screen.getByRole("button", { name: "Later" }).parentElement).toHaveClass("ml-auto", "pl-2", "gap-2");
    expect(secondary.className.split(" ")).toEqual(expect.arrayContaining(["h-control-sm", "bg-(--c-btn-secondary-bg)"]));
    expect(secondary).toBeDisabled();
  });

  it('status={false} leaves out role="status" for the offline banners', () => {
    render(
      <Banner tone="warn" icon="wifiOff" status={false} align="center" actions={[{ label: "Reconnect", onClick: () => {} }]}>
        Offline: working with cached features.
      </Banner>,
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeInTheDocument();
  });

  it('align="center" centers icon, text and actions as one group, the text not growing', () => {
    const { container } = render(
      <Banner tone="warn" status={false} align="center" actions={[{ label: "Reconnect", onClick: () => {} }]}>
        Offline
      </Banner>,
    );
    const row = container.firstElementChild as HTMLElement;
    expect(row.className.split(" ")).toContain("justify-center");
    expect(row).not.toHaveClass("flex-wrap");
    expect(screen.getByRole("button", { name: "Reconnect" }).parentElement).toHaveClass("ml-2");
    const text = row.querySelector("[data-cv-banner-text]") as HTMLElement;
    expect(text.className).not.toMatch(/flex-1|basis-/);
    expect(row.querySelector("span.flex-1")).toBeNull();
  });

  it("info and lock are quiet gray; only a warning takes the amber", () => {
    render(
      <>
        <Banner tone="info">Info</Banner>
        <Banner tone="lock">Locked</Banner>
      </>,
    );
    for (const el of screen.getAllByRole("status")) {
      expect(el).toHaveClass("bg-tray");
      expect(el.className).not.toContain("bg-waiting");
    }
  });

  it("is 36px tall with one line: 5 + 3 + 20 + 3 + 5, with the line under it drawn inside instead of added", () => {
    render(<Banner tone="info">Info</Banner>);
    const classes = screen.getByRole("status").className.split(" ");
    expect(classes).toContain("min-h-(--c-banner-h)");
    expect(classes).toContain("shadow-[inset_0_-1px_0_var(--c-hairline)]");
    expect(classes).not.toContain("border-b");
    expect(classes).toContain("text-body");
    expect(classes).toContain("py-1.25");
    expect(screen.getByText("Info")).toHaveClass("py-0.75");
  });

  it("at the top of the window, actions that would squeeze the words go on a line of their own, at the right edge", () => {
    render(
      <Banner tone="info" actions={[{ label: "Stop waiting for Office iMac", onClick: () => {} }]}>
        Waiting for the newest copy.
      </Banner>,
    );
    expect(screen.getByRole("status")).toHaveClass("flex-wrap", "gap-y-1");
    expect(screen.getByText("Waiting for the newest copy.")).toHaveClass("min-w-0", "flex-1", "basis-[calc-size(max-content,min(size,15rem))]");
    expect(screen.getByRole("button").parentElement).toHaveClass("ml-auto", "min-w-0", "flex-wrap", "justify-end");
  });

  it("a banner without actions keeps its drawing beside the words in the narrowest pane", () => {
    render(<Banner>Team invite</Banner>);
    expect(screen.getByRole("status")).not.toHaveClass("flex-wrap");
  });

  it('inset="page" stands on the page\'s edges and lets the actions go under the words', () => {
    render(
      <Banner tone="warn" inset="page" actions={[{ label: "Encrypt now", onClick: () => {} }]}>
        1 secret is stored unencrypted.
      </Banner>,
    );
    const banner = screen.getByRole("status");
    // The drawing's 16px and the 8px after it hang in the left padding: 40 - 24 = 16px, 48 - 24 = 24px.
    expect(banner).toHaveClass("flex-wrap", "gap-x-2", "pl-10", "pr-4", "@xl:pl-12", "@xl:pr-6");
    expect(banner).not.toHaveClass("pr-2");
    expect(banner.firstElementChild).toHaveClass("-ml-6");
    const text = banner.querySelector("span.flex-1");
    expect(text).toHaveAttribute("data-cv-banner-text");
    expect(text).not.toHaveClass("py-2");
    expect(screen.getByRole("button", { name: "Encrypt now" }).parentElement).toHaveClass("flex-wrap", "min-w-0");
  });

  it("has no close button unless onDismiss is set", () => {
    render(<Banner>Info</Banner>);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("with onDismiss, ends with a small Dismiss button that calls it, on the same line when it stands alone", () => {
    const onDismiss = vi.fn();
    render(<Banner tone="warn" onDismiss={onDismiss}>Owner check skipped</Banner>);
    const button = screen.getByRole("button", { name: "Dismiss" });
    expect(button).toHaveClass("size-6");
    expect(screen.getByRole("status")).not.toHaveClass("flex-wrap");
    fireEvent.click(button);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("puts the close button after the actions and takes a dismissLabel", () => {
    render(
      <Banner inset="page" actions={[{ label: "Clean up", onClick: () => {} }]} onDismiss={() => {}} dismissLabel="Hide this notice">
        Info
      </Banner>,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons).toEqual([screen.getByRole("button", { name: "Clean up" }), screen.getByRole("button", { name: "Hide this notice" })]);
    expect(buttons[1]).toHaveClass("-mr-1");
  });

  it("has no empty box for actions when there are none", () => {
    render(<Banner actions={[]}>Info</Banner>);
    expect(screen.getByRole("status").children).toHaveLength(2);
  });
});
