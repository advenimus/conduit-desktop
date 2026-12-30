import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Button, EmptyState } from "../..";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("EmptyState props", () => {
  it("EmptyState shows its title, description and action", () => {
    render(<EmptyState icon="folder" title="No entries" description="Add one to get started" action={<Button>New entry</Button>} />);
    expect(screen.getByText("No entries")).toBeInTheDocument();
    expect(screen.getByText("Add one to get started")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New entry" })).toBeInTheDocument();
  });

  it("EmptyState compact flush drops the side inset, without an important override", () => {
    const view = render(<EmptyState compact title="No chats yet" data-testid="empty" />);
    expect(screen.getByTestId("empty").className.split(" ")).toContain("px-2");
    view.rerender(<EmptyState compact flush title="No chats yet" data-testid="empty" />);
    const cls = screen.getByTestId("empty").className.split(" ");
    expect(cls).not.toContain("px-2");
    expect(cls.some((c) => c.endsWith("!"))).toBe(false);
  });

  it("EmptyState passes titleProps to the title in both looks", () => {
    const view = render(<EmptyState title="Nothing to review" titleProps={{ "data-testid": "title", "data-cv-empty-title": "" }} />);
    expect(screen.getByTestId("title")).toHaveTextContent("Nothing to review");
    expect(screen.getByTestId("title")).toHaveAttribute("data-cv-empty-title");
    view.rerender(<EmptyState compact title="No chats yet" titleProps={{ "data-testid": "title" }} />);
    expect(screen.getByTestId("title").tagName).toBe("P");
    expect(screen.getByTestId("title")).toHaveTextContent("No chats yet");
  });
});

describe("EmptyState", () => {
  it("by default shows a 24px muted icon in a plain chip, the title and one line", () => {
    const { container } = render(<EmptyState icon="folder" title="No entries yet" description="Add a connection to get started." />);
    const icon = container.querySelector("svg")!;
    expect(icon.getAttribute("width")).toBe("24");
    expect(classes(icon)).toContain("text-ink-muted");
    expect(classes(icon.closest("span.rounded-lg"))).toEqual(expect.arrayContaining(["size-11", "border", "border-plate-line"]));
    expect(screen.getByText("No entries yet")).toBeInTheDocument();
    expect(screen.getByText("Add a connection to get started.")).toBeInTheDocument();
  });

  it("compact is one muted line with an optional action and never an icon", () => {
    const { container } = render(<EmptyState compact icon="folder" title="No chats yet" action={<button type="button">New chat</button>} />);
    expect(container.querySelector("svg")).toBeNull();
    expect(classes(screen.getByText("No chats yet"))).toEqual(expect.arrayContaining(["text-ink-muted"]));
    expect(screen.getByRole("button", { name: "New chat" })).toBeInTheDocument();
  });

  // The lines are centered, so each is as wide as its longest word. Only "anywhere" counts a long word as breakable there.
  it("breaks a long word instead of growing wider than the pane", () => {
    const { rerender } = render(<EmptyState title="Northwind_Infrastructure" description="Nothing_is_in_this_vault" />);
    expect(classes(screen.getByText("Northwind_Infrastructure"))).toContain("wrap-anywhere");
    expect(classes(screen.getByText("Nothing_is_in_this_vault"))).toContain("wrap-anywhere");
    rerender(<EmptyState compact title="Northwind_Infrastructure" />);
    expect(classes(screen.getByText("Northwind_Infrastructure"))).toContain("wrap-anywhere");
  });
});
