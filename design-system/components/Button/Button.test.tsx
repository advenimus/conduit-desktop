import { describe, it, expect, vi, afterEach } from "vitest";
import { createRef } from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Button, Kbd } from "../..";
import { SettingsIcon } from "../../icons";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

describe("Button", () => {
  it("is a type=button text button by default and forwards ref, data-* and className", () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <Button ref={ref} data-cv-hook="x" className="last-class">
        Save
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toHaveAttribute("type", "button");
    expect(button).toHaveAttribute("data-cv-text-button");
    expect(button).toHaveAttribute("data-cv-hook", "x");
    expect(button.className.endsWith("last-class")).toBe(true);
    expect(ref.current).toBe(button);
  });

  it("keeps a visible label while loading: loadingLabel when given, else the children", () => {
    const view = render(
      <Button loading loadingLabel="Opening..." icon="folder">
        Open
      </Button>,
    );
    const button = screen.getByRole("button");
    expect(button).toHaveTextContent("Opening...");
    expect(button).toBeVisible();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toBeDisabled();
    expect(button.querySelector("svg")?.closest(".animate-spin")).toBeInstanceOf(HTMLElement);

    view.rerender(<Button loading>Checking...</Button>);
    expect(screen.getByRole("button")).toHaveTextContent("Checking...");
  });

  it("draws the loader at the 16px icon size, in sm too", () => {
    const view = render(<Button loading>Saving</Button>);
    expect(screen.getByRole("button").querySelector("svg")).toHaveAttribute("width", "16");
    view.rerender(
      <Button loading size="sm">
        Saving
      </Button>,
    );
    expect(screen.getByRole("button").querySelector("svg")).toHaveAttribute("width", "16");
  });

  it("does not fire onClick while loading or disabled", () => {
    const onClick = vi.fn();
    const view = render(
      <Button loading onClick={onClick}>
        Go
      </Button>,
    );
    fireEvent.click(screen.getByRole("button"));
    view.rerender(
      <Button disabled onClick={onClick}>
        Go
      </Button>,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(onClick).not.toHaveBeenCalled();
  });

  it("renders a leading and a trailing icon from a semantic name or a component", () => {
    render(
      <Button icon="plus" iconEnd={SettingsIcon}>
        Add
      </Button>,
    );
    expect(screen.getByRole("button").querySelectorAll("svg")).toHaveLength(2);
  });

  it("maps each variant to its token classes", () => {
    render(
      <>
        <Button variant="primary">P</Button>
        <Button variant="secondary">S</Button>
        <Button variant="ghost">G</Button>
        <Button variant="danger">D</Button>
        <Button variant="link">L</Button>
        <Button variant="ghost-danger">GD</Button>
      </>,
    );
    expect(screen.getByText("P").className).toContain("bg-btn-primary");
    expect(screen.getByText("S").className).toContain("bg-(--c-btn-secondary-bg)");
    expect(screen.getByText("G").className).toContain("hover:bg-hover");
    expect(screen.getByText("D").className).toContain("bg-btn-danger");
    expect(screen.getByText("L").className).toContain("text-link");
    expect(screen.getByText("L").className).not.toContain("h-control");
    const ghostDanger = screen.getByText("GD").className.split(" ");
    expect(ghostDanger).toEqual(expect.arrayContaining(["bg-transparent", "text-danger", "hover:bg-(--c-menu-danger-hover-bg)", "active:bg-danger-pressed"]));
    expect(screen.getByText("G")).toHaveClass("active:bg-selected");
    expect(ghostDanger).not.toContain("text-ink-secondary");
  });

  it("a ghost button stays filled while its menu is open or while it is switched on", () => {
    render(
      <>
        <Button variant="ghost" aria-haspopup="menu" aria-expanded>Menu open</Button>
        <Button variant="ghost" aria-pressed>Switched on</Button>
        <Button variant="ghost" aria-haspopup="menu" aria-expanded={false}>Menu closed</Button>
        <Button variant="ghost" aria-pressed={false}>Switched off</Button>
      </>,
    );
    for (const words of ["Menu open", "Switched on"]) {
      expect(screen.getByText(words)).toHaveClass("bg-toolbar-active", "text-ink");
      expect(screen.getByText(words)).not.toHaveClass("bg-transparent");
    }
    for (const words of ["Menu closed", "Switched off"]) expect(screen.getByText(words)).toHaveClass("bg-transparent", "text-ink-secondary");
  });

  it("darkens quiet words inside it while it is filled, as a selected row does", () => {
    render(
      <>
        <Button variant="ghost" aria-haspopup="dialog" aria-expanded>Menu open</Button>
        <Button variant="ghost" aria-pressed>Switched on</Button>
        <Button variant="ghost" aria-haspopup="dialog" aria-expanded={false}>Menu closed</Button>
        <Button variant="ghost" aria-expanded>Show fewer</Button>
        <Button aria-haspopup="menu" aria-expanded>Plain</Button>
      </>,
    );
    for (const words of ["Menu open", "Switched on"]) expect(screen.getByText(words)).toHaveAttribute("data-selected");
    for (const words of ["Menu closed", "Show fewer", "Plain"]) expect(screen.getByText(words)).not.toHaveAttribute("data-selected");
  });

  it("a ghost button that only unfolds more of the page takes no fill", () => {
    render(<Button variant="ghost" aria-expanded>Show fewer</Button>);
    expect(screen.getByText("Show fewer")).toHaveClass("bg-transparent", "text-ink-secondary");
  });

  it("neutral-strong is the plain button under its older name, with no accent", () => {
    render(
      <>
        <Button variant="neutral-strong">New chat</Button>
        <Button>Cancel</Button>
      </>,
    );
    const classes = screen.getByText("New chat").className.split(" ");
    expect(classes).toEqual(screen.getByText("Cancel").className.split(" "));
    expect(classes).toEqual(expect.arrayContaining(["border-plate-line", "shadow-raised"]));
    expect(classes.some((c) => /btn-primary|accent|!$/.test(c))).toBe(false);
  });

  it("sizes: sm 26px with 12px text, md 32px, lg 36px, fullWidth", () => {
    render(
      <>
        <Button size="sm">Small</Button>
        <Button>Medium</Button>
        <Button size="lg" fullWidth>
          Large
        </Button>
      </>,
    );
    expect(screen.getByText("Small").className).toContain("h-control-sm");
    expect(screen.getByText("Small").className).toContain("text-meta");
    expect(screen.getByText("Medium").className).toContain("h-control ");
    expect(screen.getByText("Large").className).toContain("h-control-lg");
    expect(screen.getByText("Large").className).toContain("w-full");
  });

  it("takes 2px off the side a drawing sits on, so the button looks evenly filled", () => {
    render(
      <>
        <Button>Plain</Button>
        <Button icon="plus">Start</Button>
        <Button iconEnd="chevronDown">End</Button>
        <Button loading>Busy</Button>
      </>,
    );
    expect(screen.getByText("Plain")).toHaveClass("pl-3", "pr-3");
    expect(screen.getByText("Start")).toHaveClass("pl-2.5", "pr-3");
    expect(screen.getByText("End")).toHaveClass("pl-3", "pr-2.5");
    expect(screen.getByText("Busy")).toHaveClass("pl-2.5", "pr-3");
  });

  it("iconWhenNarrow hides the words in a narrow bar and is a square there, still with its name", () => {
    render(
      <>
        <Button size="sm" icon="message" iconWhenNarrow aria-label="Back to chat">Back to chat</Button>
        <Button size="sm" icon="message">Always whole</Button>
      </>,
    );
    const button = screen.getByRole("button", { name: "Back to chat" });
    expect(screen.getByText("Back to chat")).toHaveClass("hidden", "@xl:inline");
    expect(button).toHaveClass("h-control-sm", "@max-xl:aspect-square", "@xl:pl-1.5", "@xl:pr-2");
    expect(button.className).not.toMatch(/(^| )p[lrx]-/);
    expect(button).not.toHaveAttribute("iconwhennarrow");
    expect(screen.getByRole("button", { name: "Always whole" })).toHaveClass("pl-1.5", "pr-2");
  });

  it("iconWhenNarrow keeps the words of a button without an icon, which would be empty", () => {
    render(<Button iconWhenNarrow>Hand back</Button>);
    expect(screen.getByRole("button")).toHaveClass("pl-3", "pr-3");
    expect(screen.getByRole("button").querySelector(".hidden")).toBeNull();
  });

  it("is a square without a label", () => {
    render(<Button icon="plus" aria-label="New entry" />);
    const button = screen.getByRole("button", { name: "New entry" });
    expect(button).toHaveClass("h-control", "aspect-square");
    expect(button.className).not.toMatch(/(^| )p[lr]-/);
  });

  it("a busy button keeps its color; a disabled one fades", () => {
    render(
      <>
        <Button loading>Saving</Button>
        <Button disabled>Save</Button>
      </>,
    );
    expect(screen.getByText("Saving").className).not.toContain("opacity");
    expect(screen.getByText("Save")).toHaveClass("disabled:opacity-50");
  });
});

describe("a button that may be cut (truncate)", () => {
  const LONG = "Start a chat about reporting-db-01.branch-office.acme.example";
  const measure = (words: number, room: number) => {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(words);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(room);
  };
  afterEach(() => vi.restoreAllMocks());

  it("ends its words in dots, keeps its drawings and key hint whole, and is still named by all of them", () => {
    render(
      <Button truncate icon="message" iconEnd="chevronDown">
        {LONG}
        <Kbd>⌘N</Kbd>
      </Button>,
    );
    const button = screen.getByRole("button", { name: new RegExp(LONG) });
    expect(screen.getByText(LONG)).toHaveClass("min-w-0", "truncate");
    for (const drawing of button.querySelectorAll("svg")) expect(drawing.closest(".shrink-0")).not.toBeNull();
    expect(button).toHaveClass("[&_kbd]:shrink-0");
    expect(button.querySelector("kbd")).toHaveTextContent("⌘N");
    expect(button.querySelector(".truncate kbd")).toBeNull();
  });

  it("says its words in a tooltip only while they are cut", () => {
    render(<Button truncate>{LONG}</Button>);
    const words = screen.getByText(LONG);
    measure(400, 120);
    fireEvent.pointerEnter(words);
    expect(words).toHaveAttribute("title", LONG);
    measure(400, 400);
    fireEvent.pointerEnter(words);
    expect(words).not.toHaveAttribute("title");
  });

  it("keeps words that are written in pieces as one line", () => {
    const count = 12;
    render(<Button truncate>Delete {count} entries</Button>);
    expect(screen.getByRole("button").children).toHaveLength(1);
    expect(screen.getByText("Delete 12 entries")).toHaveClass("truncate");
  });

  it("in a narrow bar is still only its drawing, a square that does not give way", () => {
    render(<Button size="sm" truncate icon="message" iconWhenNarrow aria-label={LONG}>{LONG}</Button>);
    expect(screen.getByText(LONG)).toHaveClass("hidden", "@xl:inline", "truncate", "min-w-0");
    expect(screen.getByRole("button", { name: LONG })).toHaveClass("@max-xl:aspect-square", "@max-xl:shrink-0");
  });

  it("may get narrower than its words, and its className only places it", () => {
    render(<Button truncate className="mt-3">{LONG}</Button>);
    expect(screen.getByRole("button")).toHaveClass("min-w-0", "mt-3");
  });

  it("changes nothing about a button without it, whatever its place says: the words lie in it as they are", () => {
    render(
      <>
        <Button className="shrink-0">Open session</Button>
        <Button>Save</Button>
        <Button className="min-w-24">Cancel</Button>
        <Button className="min-w-0">Narrow place</Button>
      </>,
    );
    for (const words of ["Open session", "Save", "Cancel", "Narrow place"]) {
      expect(screen.getByText(words).tagName).toBe("BUTTON");
      expect(screen.getByText(words).className).not.toMatch(/truncate|kbd/);
    }
  });
});

describe("Button focus ring", () => {
  it("text buttons get the 2px outside ring", () => {
    render(<Button>Save</Button>);
    const control = screen.getByRole("button", { name: "Save" });
    expect(ownFocusLook(control)).toBe("outside");
    expect(pageFocusLook(control)).toBe("outside");
  });

  it("the ring appears at once: outline-color is never animated", () => {
    // Tailwind v4's transition-colors includes outline-color, so a new ring would fade in from the text color.
    render(<Button>One</Button>);
    const classes = screen.getByRole("button").className;
    expect(classes).not.toContain("transition-colors");
    expect(classes).toContain("transition-[color,background-color,border-color]");
  });

  it("never removes the outline with outline-none", () => {
    const { container } = render(<Button>One</Button>);
    expect(container.querySelector(".outline-none")).toBeNull();
  });
});
