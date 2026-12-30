import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { IconButton } from "../..";
import { PLATE } from "../shared/surfaces";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

describe("IconButton", () => {
  it("uses the label as aria-label and native title", () => {
    render(<IconButton icon="close" label="Close tab (Ctrl+W)" />);
    const button = screen.getByRole("button", { name: "Close tab (Ctrl+W)" });
    expect(button).toHaveAttribute("title", "Close tab (Ctrl+W)");
    expect(button).toHaveAttribute("type", "button");
    expect(button).not.toHaveAttribute("data-cv-text-button");
  });

  it("has a 6px radius and a 16px glyph in its 24 and 28px boxes", () => {
    render(
      <>
        <IconButton icon="close" label="sm" size="sm" />
        <IconButton icon="close" label="md" />
      </>,
    );
    for (const name of ["sm", "md"]) {
      const button = screen.getByRole("button", { name });
      const cls = button.className.split(" ");
      expect(cls).toContain("rounded-md");
      expect(cls.some((c) => /^rounded(-(lg|full))?$/.test(c))).toBe(false);
      expect(button.querySelector("svg")!.getAttribute("width")).toBe("16");
    }
    expect(screen.getByRole("button", { name: "sm" }).className).toContain("size-6");
    expect(screen.getByRole("button", { name: "md" }).className).toContain("size-toolbar");
  });

  it("pressed sets aria-pressed and the pressed look", () => {
    const view = render(<IconButton icon="tool" label="Toggle AI Panel" pressed />);
    const button = screen.getByRole("button", { name: "Toggle AI Panel" });
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(button.className.split(" ")).toEqual(expect.arrayContaining(["bg-toolbar-active", "text-ink"]));

    view.rerender(<IconButton icon="tool" label="Toggle AI Panel" pressed={false} />);
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button.className).not.toMatch(/(^| )bg-toolbar-active/);
  });

  it("has no pressedLook prop any more: every pressed button shows the pressed look", () => {
    // @ts-expect-error pressedLook was removed with the glyph-swap buttons
    render(<IconButton icon="pin" label="Pin" pressed pressedLook={false} />);
    expect(screen.getByRole("button", { name: "Pin" }).className).toContain("bg-toolbar-active");
  });

  it('tone="inherit" sets no text color, so the glyph takes the color around it, and keeps the hover fill', () => {
    render(
      <>
        <IconButton icon="close" label="Close web-01" size="sm" tone="inherit" className="cv-tab-close" />
        <IconButton icon="tool" label="Pressed inherit" tone="inherit" pressed />
      </>,
    );
    for (const name of ["Close web-01", "Pressed inherit"]) {
      const classes = screen.getByRole("button", { name }).className.split(" ");
      expect(classes.filter((c) => /(^|:)text-/.test(c)), name).toEqual([]);
    }
    const close = screen.getByRole("button", { name: "Close web-01" }).className.split(" ");
    expect(close).toEqual(expect.arrayContaining(["size-6", "cv-tab-close", "enabled:hover:bg-toolbar-hover"]));
    expect(screen.getByRole("button", { name: "Pressed inherit" }).className).toContain("bg-toolbar-active");
  });

  it('tone="inherit" changes color with the words around it, and fades only its fill', () => {
    render(
      <>
        <IconButton icon="close" label="Close web-01" tone="inherit" />
        <IconButton icon="close" label="Close" />
      </>,
    );
    const fades = (name: string) => screen.getByRole("button", { name }).className.split(" ").filter((c) => c.startsWith("transition"));
    expect(fades("Close web-01")).toEqual(["transition-[background-color]"]);
    expect(fades("Close")).toEqual(["transition-[color,background-color,border-color]"]);
  });

  it('tone="success" is green, and the pointer does not change that', () => {
    render(<IconButton icon="check" label="Copy host" size="sm" tone="success" />);
    const classes = screen.getByRole("button", { name: "Copy host" }).className.split(" ");
    expect(classes.filter((c) => /(^|:)text-/.test(c))).toEqual(["text-success"]);
    expect(classes).toContain("enabled:hover:bg-toolbar-hover");
  });

  it('tone="favorite" has the favorite color, and the pointer does not change that', () => {
    render(<IconButton icon="starFilled" label="Remove from favorites" tone="favorite" />);
    const classes = screen.getByRole("button", { name: "Remove from favorites" }).className.split(" ");
    expect(classes.filter((c) => /(^|:)text-/.test(c))).toEqual(["text-favorite"]);
    expect(classes).toContain("enabled:hover:bg-toolbar-hover");
  });

  it('tone="secondary" is the plain Button\'s plate in the same box as the primary one, with no key color', () => {
    render(<IconButton icon="playerStopFilled" label="Stop" tone="secondary" />);
    const button = screen.getByRole("button", { name: "Stop" });
    const classes = button.className.split(" ");
    expect(classes).toEqual(expect.arrayContaining(["size-toolbar", ...PLATE.split(" "), "enabled:hover:bg-(--c-btn-secondary-hover)"]));
    expect(classes).not.toContain("text-ink-muted");
    expect(classes).not.toContain("enabled:hover:bg-toolbar-hover");
    expect(classes.some((c) => c.includes("btn-primary"))).toBe(false);
    expect(ownFocusLook(button)).toBe("inside");
  });

  it("explains why it is disabled in its title", () => {
    render(<IconButton icon="plus" label="New entry" disabled disabledReason="View-only access" />);
    const button = screen.getByRole("button", { name: "New entry" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "View-only access");
  });

  it('tone="primary" is the accent fill with white glyph and its own hover, not the toolbar hover', () => {
    render(<IconButton icon="arrowUp" label="Send" tone="primary" />);
    const classes = screen.getByRole("button", { name: "Send" }).className.split(" ");
    expect(classes).toEqual(expect.arrayContaining(["bg-btn-primary", "text-white", "enabled:hover:bg-btn-primary-hover"]));
    expect(classes).toEqual(expect.arrayContaining(["border-btn-primary-edge", "bg-btn-shade", "shadow-button"]));
    expect(classes).not.toContain("enabled:hover:bg-toolbar-hover");
    expect(classes).not.toContain("text-ink-muted");
    expect(classes.some((c) => c.endsWith("!"))).toBe(false);
  });

  it("fades when disabled but still takes the pointer, so its reason can be read", () => {
    render(<IconButton icon="plus" label="New entry" disabled disabledReason="View-only access" />);
    const button = screen.getByRole("button", { name: "New entry" });
    expect(button).toHaveClass("disabled:not-aria-busy:opacity-50");
    expect(button.className).not.toContain("pointer-events-none");
  });

  it("keeps its color while it works: only aria-busy sets it apart from disabled", () => {
    render(<IconButton icon="refresh" label="Autofill" disabled aria-busy="true" />);
    const button = screen.getByRole("button", { name: "Autofill" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).not.toHaveClass("disabled:opacity-50");
  });

  it("tone=danger turns the hover color to danger", () => {
    render(<IconButton icon="trash" label="Delete" tone="danger" />);
    expect(screen.getByRole("button", { name: "Delete" }).className).toContain("hover:text-danger");
  });
});

describe("IconButton focus ring", () => {
  it("keeps the inset ring, on any page", () => {
    render(<IconButton icon="close" label="Close" />);
    const control = screen.getByRole("button");
    expect(ownFocusLook(control)).toBe("inside");
    expect(pageFocusLook(control)).toBe("inside");
  });

  it("rings the filled one outside, since the ring has the fill's color", () => {
    render(<IconButton icon="arrowUp" label="Send" tone="primary" />);
    const control = screen.getByRole("button");
    expect(ownFocusLook(control)).toBe("outside");
    expect(pageFocusLook(control)).toBe("outside");
  });

  it("the ring appears at once: outline-color is never animated", () => {
    // Tailwind v4's transition-colors includes outline-color, so a new ring would fade in from the text color.
    render(<IconButton icon="plus" label="Add" />);
    const classes = screen.getByRole("button").className;
    expect(classes).not.toContain("transition-colors");
    expect(classes).toContain("transition-[color,background-color,border-color]");
  });

  it("never removes the outline with outline-none", () => {
    const { container } = render(<IconButton icon="plus" label="Add" />);
    expect(container.querySelector(".outline-none")).toBeNull();
  });
});
