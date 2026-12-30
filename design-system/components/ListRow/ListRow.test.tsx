import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { IconButton, ListRow } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("ListRow", () => {
  it("is a button when clickable, so the harness finds button[title=path]", () => {
    const onClick = vi.fn();
    render(
      <ListRow onClick={onClick} title="/Users/me/Work.conduit" leading="folder" description="/Users/me">
        Work
      </ListRow>,
    );
    const row = document.querySelector('button[title="/Users/me/Work.conduit"]') as HTMLButtonElement;
    expect(row).not.toBeNull();
    expect(row).toHaveAttribute("type", "button");
    expect(row.className).toContain("h-row-2line");
    fireEvent.click(row);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("grows to fit a detail line under the description instead of a fixed height", () => {
    render(
      <ListRow onClick={() => {}} description="admin" detail={<span>#prod</span>}>
        Domain Admin
      </ListRow>,
    );
    const row = screen.getByText("Domain Admin").closest("button") as HTMLButtonElement;
    const cls = row.className.split(" ");
    expect(cls).toEqual(expect.arrayContaining(["h-auto", "py-1"]));
    expect(cls).not.toContain("h-row-2line");
    expect(screen.getByText("admin").parentElement?.nextElementSibling).toHaveTextContent("#prod");
  });

  it("runs the detail under the meta to the right edge, with the drawing and the meta beside the name, and reads it before the meta", () => {
    render(
      <ListRow onClick={() => {}} leading="message" meta="2:23 AM" detail="From Night watch">
        Night watch
      </ListRow>,
    );
    const row = screen.getByRole("button");
    expect(row).toHaveTextContent("Night watchFrom Night watch2:23 AM");
    expect(row.querySelector("svg")?.closest(".row-start-1")).toHaveClass("col-start-1");
    expect(screen.getByText("Night watch").parentElement).toHaveClass("col-start-2", "row-start-1");
    expect(screen.getByText("2:23 AM")).toHaveClass("col-start-3", "row-start-1");
    expect(screen.getByText("From Night watch")).toHaveClass("col-start-2", "col-span-2", "row-start-2", "min-w-0");
  });

  it("keeps the actions beside the name, so the detail can still be read under the pointer", () => {
    const actions = (label: string) => ({ onClick: () => {}, trailingOverlay: true, trailing: <IconButton size="sm" icon="pin" label={label} /> });
    render(
      <>
        <ListRow {...actions("Plain")}>One</ListRow>
        <ListRow {...actions("Under a name")} detail="From Night watch">Two</ListRow>
        <ListRow {...actions("Under two lines")} description="svc-admin" detail="prod">Three</ListRow>
      </>,
    );
    const slot = (label: string) => screen.getByRole("button", { name: label }).parentElement;
    expect(slot("Plain")).toHaveClass("inset-y-0.5");
    expect(slot("Under a name")).toHaveClass("top-0.5", "h-6");
    expect(slot("Under two lines")).toHaveClass("top-0.5", "h-10");
    for (const label of ["Under a name", "Under two lines"]) expect(slot(label)).not.toHaveClass("inset-y-0.5");
  });

  it("puts the checkbox of a row with a detail beside its name", () => {
    render(
      <ListRow checked={false} onCheckedChange={() => {}} detail="prod">
        web-01
      </ListRow>,
    );
    expect(screen.getByRole("checkbox", { name: /web-01/ }).closest(".row-start-1")).toHaveClass("col-start-1");
  });

  it("lays trailing actions over the meta with trailingOverlay, so the row keeps its right edge", () => {
    render(
      <ListRow onClick={() => {}} title="row" meta="5m ago" trailingOverlay trailing={<IconButton icon="key" label="Copy password" size="sm" />}>
        web-01
      </ListRow>,
    );
    const wrapper = document.querySelector('button[title="row"]')!.parentElement as HTMLElement;
    expect(wrapper.className.split(" ")).not.toContain("pr-1");
    expect(wrapper.className.split(" ")).toContain("relative");
    const slot = screen.getByRole("button", { name: "Copy password" }).parentElement as HTMLElement;
    expect(slot.className.split(" ")).toEqual(expect.arrayContaining(["absolute", "right-0.5", "inset-y-0.5", "bg-(--row-surface,var(--c-overlay))", "opacity-0", "pointer-events-none", "[&>*]:pointer-events-auto"]));
    const meta = screen.getByText("5m ago");
    expect(meta.className).toMatch(/group-hover\/row:opacity-0/);
    expect(meta.className).toMatch(/group-focus-within\/row:opacity-0/);
  });

  it("keeps the separate trailing column without trailingOverlay", () => {
    render(
      <ListRow onClick={() => {}} title="row" meta="SSH" trailing={<IconButton icon="key" label="Copy password" size="sm" />}>
        web-01
      </ListRow>,
    );
    const wrapper = document.querySelector('button[title="row"]')!.parentElement as HTMLElement;
    expect(wrapper.className.split(" ")).toContain("pr-1");
    const slot = screen.getByRole("button", { name: "Copy password" }).parentElement as HTMLElement;
    expect(slot.className).not.toMatch(/absolute/);
    expect(screen.getByText("SSH").className).not.toMatch(/opacity-0/);
  });

  it("keeps actions in sight with trailingVisible, on the line of the name, and the row itself stays still", () => {
    render(
      <>
        <ListRow trailingVisible trailing={<IconButton icon="trash" label="Remove" size="sm" />}>
          One line
        </ListRow>
        <ListRow detail="Being sent" trailingVisible trailing={<IconButton icon="pencil" label="Edit" size="sm" />}>
          Two lines
        </ListRow>
      </>,
    );
    const slot = (label: string) => screen.getByRole("button", { name: label }).parentElement as HTMLElement;
    for (const label of ["Remove", "Edit"]) expect(slot(label).className).not.toMatch(/opacity/);
    expect(slot("Remove")).not.toHaveClass("self-start");
    expect(slot("Edit")).toHaveClass("self-start", "h-5");
    expect(screen.getByText("One line").closest(".group\\/row")?.className).not.toMatch(/hover:bg/);
  });

  it("puts trailingWraps actions on a line of their own, under the first word, only where the row is narrow", () => {
    const actions = (label: string) => ({ trailingVisible: true, trailingWraps: true, trailing: <IconButton icon="trash" label={label} size="sm" /> });
    render(
      <>
        <ListRow {...actions("Plain")} nested data-testid="plain">Check the free space</ListRow>
        <ListRow {...actions("Marked")} leading="clock" detail="Being sent" className="mt-2">Restart web-01</ListRow>
        <ListRow trailingVisible trailing={<IconButton icon="trash" label="Beside" size="sm" />}>Stays</ListRow>
      </>,
    );
    const slot = (label: string) => screen.getByRole("button", { name: label }).parentElement as HTMLElement;
    const row = screen.getByTestId("plain");
    expect(row).toHaveClass("h-row", "@max-3xs/row:h-auto", "@max-3xs/row:flex-wrap");
    expect(row.parentElement).toHaveClass("@container/row");
    expect(row.firstElementChild).toHaveTextContent("Check the free space");
    expect(row.firstElementChild).toHaveClass("@max-3xs/row:basis-full");
    expect(slot("Plain")).toHaveClass("@max-3xs/row:w-full", "@max-3xs/row:-ml-2");
    expect(slot("Marked")).toHaveClass("@max-3xs/row:pl-4");
    expect(screen.getByText("Restart web-01").closest(".mt-2")).toHaveClass("@container/row");
    expect(slot("Beside").className).not.toMatch(/@max/);
    expect(screen.getByText("Stays").closest("[class*='@container']")).toBeNull();
  });

  it("is a div when not clickable, 30px tall without a description", () => {
    render(<ListRow>Static</ListRow>);
    const row = screen.getByText("Static").closest(".h-row");
    expect(row?.tagName).toBe("DIV");
  });

  it("hides trailing actions with opacity only and never nests buttons", () => {
    render(
      <ListRow onClick={() => {}} title="row" trailing={<IconButton icon="trash" label="Remove" size="sm" />}>
        With actions
      </ListRow>,
    );
    const action = screen.getByRole("button", { name: "Remove" });
    const slot = action.parentElement as HTMLElement;
    expect(slot.className).toContain("opacity-0");
    expect(slot.className).toMatch(/group-hover\/row:opacity-100/);
    expect(slot.className).toMatch(/group-focus-within\/row:opacity-100/);
    for (const el of [slot, action]) {
      expect(el.className).not.toMatch(/(^| )(invisible|hidden)( |$)/);
      expect(el.getAttribute("style") ?? "").not.toMatch(/visibility|display/);
    }
    expect(action.closest("button[title=row]")).toBeNull();
    expect(document.querySelector('button[title="row"]')).not.toBeNull();
  });

  it("marks selection with data-selected, or aria-selected inside a listbox", () => {
    render(
      <>
        <ListRow selected>Plain</ListRow>
        <ListRow role="option" selected>
          Option
        </ListRow>
      </>,
    );
    const plain = screen.getByText("Plain").closest("[data-selected]") as HTMLElement;
    expect(plain).not.toBeNull();
    expect(plain).toHaveClass("bg-selected");
    expect(screen.getByRole("option")).toHaveAttribute("aria-selected", "true");
  });

  it("a selected row with role=tab keeps aria-selected and adds data-selected, since tabs are not re-scoped by role", () => {
    render(
      <ListRow role="tab" selected>
        Tab row
      </ListRow>,
    );
    const tab = screen.getByRole("tab");
    expect(tab).toHaveAttribute("aria-selected", "true");
    expect(tab).toHaveAttribute("data-selected");
  });
});

describe("ListRow meta and leading", () => {
  it("shows meta after the label, inside the clickable button, without hover", () => {
    render(
      <ListRow onClick={() => {}} title="/v/Work.conduit" meta={<span data-testid="badge">Pending</span>} trailing={<IconButton size="sm" icon="chevronRight" label="Open" />}>
        Work
      </ListRow>,
    );
    const button = document.querySelector('button[title="/v/Work.conduit"]') as HTMLElement;
    const badge = screen.getByTestId("badge");
    expect(button.contains(badge)).toBe(true);
    const slot = badge.parentElement as HTMLElement;
    expect(slot.className.split(" ")).toEqual(expect.arrayContaining(["shrink-0", "text-meta", "text-ink-muted"]));
    expect(slot.className).not.toMatch(/opacity-0|group-hover/);
    const label = screen.getByText("Work");
    expect(label.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(button.contains(screen.getByRole("button", { name: "Open" }))).toBe(false);
  });

  it("renders no meta slot without meta", () => {
    render(<ListRow onClick={() => {}}>Plain</ListRow>);
    expect(document.querySelector(".text-ink-muted")).toBeNull();
  });

  it("draws an icon source in a 16px box and lets an element size itself", () => {
    render(
      <>
        <ListRow leading="folder">Icon</ListRow>
        <ListRow leading={<span data-testid="tile" className="size-7 rounded-md bg-well" />} description="/Users/me">
          Tile
        </ListRow>
      </>,
    );
    const iconBox = screen.getByText("Icon").closest(".h-row")!.firstElementChild as HTMLElement;
    expect(iconBox.className.split(" ")).toContain("size-4");
    const tileSlot = screen.getByTestId("tile").parentElement as HTMLElement;
    expect(tileSlot.className.split(" ")).toContain("shrink-0");
    expect(tileSlot.className.split(" ")).not.toContain("size-4");
  });
});

describe("rows (design system v2)", () => {
  it("ListRow is 30px with an 8px gap and an 8px radius, 38px at size lg and 44px with a description", () => {
    render(
      <>
        <ListRow leading="server">Side pane</ListRow>
        <ListRow size="lg">Content</ListRow>
        <ListRow description="Second line">Two lines</ListRow>
      </>,
    );
    expect(classes(screen.getByText("Side pane").closest("div.group\\/row"))).toEqual(expect.arrayContaining(["h-row", "gap-2", "rounded-md"]));
    expect(classes(screen.getByText("Content").closest("div.group\\/row"))).toEqual(expect.arrayContaining(["min-h-row-lg", "py-1"]));
    expect(classes(screen.getByText("Two lines").closest("div.group\\/row"))).toContain("h-row-2line");
  });

  it("a page's row can grow with its words, so nothing holds its height", () => {
    render(<ListRow size="lg" onClick={() => {}}>web-01</ListRow>);
    expect(classes(screen.getByRole("button")).filter((name) => /^(max-)?h-/.test(name))).toEqual([]);
  });

  it("ListRow with onCheckedChange is a <label> with a leading checkbox, so a click anywhere toggles it", () => {
    const onCheckedChange = vi.fn();
    const { rerender } = render(
      <ListRow checked={false} onCheckedChange={onCheckedChange} description="Deleted 2 days ago">
        web-01
      </ListRow>,
    );
    const box = screen.getByRole("checkbox", { name: /web-01/ });
    const row = box.closest("label")!;
    expect(classes(row)).toEqual(expect.arrayContaining(["group/row", "h-row-2line", "gap-2"]));
    expect(row.firstElementChild).toContainElement(box);
    fireEvent.click(screen.getByText("Deleted 2 days ago"));
    expect(onCheckedChange).toHaveBeenCalledWith(true);
    rerender(
      <ListRow checked onCheckedChange={onCheckedChange} disabled meta="(already back)">
        web-01
      </ListRow>,
    );
    expect(screen.getByRole("checkbox", { name: /web-01/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /web-01/ })).toBeDisabled();
    // All but the meta, which says why the row cannot be picked.
    expect(screen.getByText("web-01").closest(".opacity-50")).not.toBeNull();
    expect(screen.getByRole("checkbox", { name: /web-01/ }).closest(".opacity-50")).not.toBeNull();
    expect(screen.getByText("(already back)").closest(".opacity-50")).toBeNull();
  });

  it("ListRow wideInset gives a one-line row the 12px inset of two-line rows", () => {
    render(
      <>
        <ListRow leading="server">Narrow</ListRow>
        <ListRow leading="server" wideInset>
          Wide
        </ListRow>
      </>,
    );
    expect(classes(screen.getByText("Narrow").closest("div.group\\/row"))).toContain("px-2");
    const wide = classes(screen.getByText("Wide").closest("div.group\\/row"));
    expect(wide).toContain("px-3");
    expect(wide).not.toContain("px-2");
  });
});

describe("ListRow under another row", () => {
  it("nested starts 24px further in, under the first word of the row above it", () => {
    render(
      <>
        <ListRow nested leading="server">In a pane</ListRow>
        <ListRow nested wideInset leading="server">In a page</ListRow>
      </>,
    );
    const sides = (words: string) => classes(screen.getByText(words).closest("div.group\\/row")).filter((name) => /^p[xlr]-/.test(name));
    expect(sides("In a pane")).toEqual(["pr-2", "pl-8"]);
    expect(sides("In a page")).toEqual(["pr-3", "pl-9"]);
    expect(document.querySelector("[nested]")).toBeNull();
  });

  it("a page's row with a detail line has 6px above and below, a pane's 4px", () => {
    render(
      <>
        <ListRow size="lg" detail="Summary">Page</ListRow>
        <ListRow detail="Summary">Pane</ListRow>
      </>,
    );
    const space = (words: string) => classes(screen.getByText(words).closest("div.group\\/row")).filter((name) => /^py-/.test(name));
    expect(space("Page")).toEqual(["py-1.5"]);
    expect(space("Pane")).toEqual(["py-1"]);
  });
});

describe("ListRow focus ring", () => {
  it("rows keep the inset ring", () => {
    render(<ListRow onClick={() => {}}>Row</ListRow>);
    const control = screen.getByRole("button", { name: "Row" });
    expect(ownFocusLook(control)).toBe("inside");
    expect(pageFocusLook(control)).toBe("inside");
  });

  it("a list option shows focus as the neutral fill, never the accent ring", () => {
    render(
      <div role="listbox" aria-label="Vaults">
        <ListRow role="option" onClick={() => {}}>
          Personal
        </ListRow>
      </div>,
    );
    const option = screen.getByRole("option");
    expect(ownFocusLook(option)).toBe("fill");
    expect(pageFocusLook(option)).toBe("fill");
  });

  it("never removes the outline with outline-none", () => {
    const { container } = render(<ListRow onClick={() => {}}>Four</ListRow>);
    expect(container.querySelector(".outline-none")).toBeNull();
  });
});

describe("ListRow states", () => {
  it("answers the pointer only when a click does something", () => {
    render(
      <>
        <ListRow onClick={() => {}}>Opens</ListRow>
        <ListRow onClick={() => {}} disabled>
          Disabled
        </ListRow>
        <ListRow>Shows</ListRow>
      </>,
    );
    const row = (text: string) => screen.getByText(text).closest(".group\\/row");
    expect(row("Opens")).toHaveClass("hover:bg-hover", "active:bg-selected");
    for (const still of ["Disabled", "Shows"]) expect(row(still)?.className).not.toMatch(/hover:bg|active:bg/);
  });

  it("shows a press of the row, not of the actions beside it", () => {
    render(
      <ListRow onClick={() => {}} trailing={<IconButton size="sm" icon="close" label="Close" />}>
        web-01
      </ListRow>,
    );
    const wrapper = screen.getByText("web-01").closest(".group\\/row");
    expect(wrapper).toHaveClass("has-[>button:active]:bg-selected");
    expect(wrapper?.className.split(" ")).not.toContain("active:bg-selected");
  });

  it("names in a page are ink at 500; in a side pane they stay quiet", () => {
    render(
      <>
        <ListRow description="10.0.10.11">web-01</ListRow>
        <ListRow wideInset>Runbook</ListRow>
        <ListRow size="lg">DC-01</ListRow>
        <ListRow>Side pane</ListRow>
      </>,
    );
    for (const name of ["web-01", "Runbook", "DC-01"]) expect(screen.getByText(name)).toHaveClass("font-medium", "text-ink");
    expect(screen.getByText("Side pane")).not.toHaveClass("font-medium");
  });

  it("lines up the digits of an address under the name, and leaves a user or a host as words", () => {
    render(
      <>
        <ListRow description="10.0.10.11" meta="17m ago">
          web-01
        </ListRow>
        <ListRow description="svc-admin">Domain Admin</ListRow>
        <ListRow description="grafana.acme-prod.example">Grafana</ListRow>
      </>,
    );
    for (const lined of ["10.0.10.11", "17m ago"]) expect(screen.getByText(lined)).toHaveClass("tabular-nums");
    for (const words of ["svc-admin", "grafana.acme-prod.example"]) expect(screen.getByText(words)).not.toHaveClass("tabular-nums");
  });

  it("in a side pane only the chosen name is ink at 500, also over a second line", () => {
    render(
      <>
        <ListRow onClick={() => {}} selected>
          Chosen
        </ListRow>
        <ListRow onClick={() => {}}>Other</ListRow>
        <ListRow onClick={() => {}} detail="From Night watch" selected>
          Chosen run
        </ListRow>
        <ListRow onClick={() => {}} detail="From Night watch">
          Other run
        </ListRow>
      </>,
    );
    for (const name of ["Chosen", "Chosen run"]) expect(screen.getByText(name)).toHaveClass("font-medium", "text-ink");
    for (const name of ["Other", "Other run"]) expect(screen.getByText(name).className).not.toMatch(/font-|text-ink/);
  });
});
