import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render, screen, fireEvent, cleanup } from "@testing-library/react";
import {
  Callout,
  CodeBlock,
  Dialog,
  Disclosure,
  EmptyState,
  FieldLabel,
  Hint,
  InlineCode,
  ChoiceCard,
  ChoiceGroup,
  InlineNote,
  ListRow,
  Menu,
  MenuHeader,
  MenuItem,
  MenuSeparator,
  NavList,
  PageHeader,
  SectionHeader,
  Select,
  StatusDot,
  StatusText,
  SubTab,
  SubTabList,
  TreeRow,
  FIELD_LABEL_CLASS,
  HINT_CLASS,
  SECTION_LABEL_CLASS,
} from "..";
import { freezeHolders } from "../../../lib/native-freeze";

afterEach(() => {
  cleanup();
  expect(freezeHolders()).toEqual([]);
});

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("DialogHeader (design system v2)", () => {
  it("draws no tinted tile: an info dialog shows no icon even when one is passed", () => {
    render(
      <Dialog open onClose={() => {}} title="Rename vault" icon="pencil">
        <p>Body</p>
      </Dialog>,
    );
    const header = screen.getByRole("heading", { level: 2, name: "Rename vault" }).parentElement!;
    expect(header.querySelector("svg:not(button svg)")).toBeNull();
    expect(document.querySelector('[data-dialog-content] [class*="bg-info-fill"]')).toBeNull();
    expect(classes(screen.getByRole("heading", { level: 2 }))).toEqual(expect.arrayContaining(["text-heading", "font-semibold"]));
  });

  it("shows a 16px inline icon in the tone color for warn and danger, with no fill behind it", () => {
    render(
      <Dialog open onClose={() => {}} title="Delete this vault" tone="danger">
        <p>Body</p>
      </Dialog>,
    );
    const header = screen.getByRole("heading", { level: 2, name: "Delete this vault" }).parentElement!;
    const icon = header.querySelector(":scope > svg, :scope > span > svg") as SVGElement;
    expect(icon).not.toBeNull();
    expect(icon.getAttribute("width")).toBe("16");
    const holder = icon.closest("span") ?? icon;
    expect(holder.getAttribute("class")).toContain("text-danger");
    expect(holder.getAttribute("class") ?? "").not.toMatch(/bg-/);
  });
});

describe("Menu (design system v2)", () => {
  it("has 28px items with a 6px radius and the neutral hover, no accent outline", () => {
    render(
      <Menu aria-label="Vault menu">
        <MenuHeader>Recent</MenuHeader>
        <MenuItem onSelect={() => {}} end="⌘L">
          Lock
        </MenuItem>
        <MenuSeparator />
      </Menu>,
    );
    const item = classes(screen.getByRole("menuitem", { name: /Lock/ }));
    expect(item).toEqual(expect.arrayContaining(["h-7", "rounded-md", "focus:bg-(--c-menu-hover-bg)"]));
    expect(item.some((c) => c.includes("outline") || c.includes("accent"))).toBe(false);
    expect(classes(screen.getByText("Recent"))).toEqual(expect.arrayContaining(["h-7", ...SECTION_LABEL_CLASS.split(" ")]));
    expect(classes(document.querySelector("[role=separator]"))).toContain("my-1");
  });
});

describe("rows (design system v2)", () => {
  it("ListRow is 28px with an 8px gap and a 6px radius, 32px at size lg and 44px with a description", () => {
    render(
      <>
        <ListRow leading="server">Side pane</ListRow>
        <ListRow size="lg">Content</ListRow>
        <ListRow description="Second line">Two lines</ListRow>
      </>,
    );
    expect(classes(screen.getByText("Side pane").closest("div.group\\/row"))).toEqual(expect.arrayContaining(["h-row", "gap-2", "rounded-md"]));
    expect(classes(screen.getByText("Content").closest("div.group\\/row"))).toContain("h-row-lg");
    expect(classes(screen.getByText("Two lines").closest("div.group\\/row"))).toContain("h-row-2line");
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
      <ListRow checked onCheckedChange={onCheckedChange} disabled>
        web-01
      </ListRow>,
    );
    expect(screen.getByRole("checkbox", { name: /web-01/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /web-01/ })).toBeDisabled();
    expect(classes(screen.getByRole("checkbox", { name: /web-01/ }).closest("label"))).toContain("opacity-40");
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

  it("TreeRow dropTarget draws the drop fill and accent outline; dimmed fades an unselected row", () => {
    render(
      <>
        <TreeRow depth={0} dropTarget>
          Drop here
        </TreeRow>
        <TreeRow depth={0} dimmed>
          Locked
        </TreeRow>
        <TreeRow depth={0} dimmed selected>
          Locked selected
        </TreeRow>
      </>,
    );
    const [drop, dim, dimSelected] = screen.getAllByRole("treeitem");
    expect(classes(drop)).toEqual(expect.arrayContaining(["bg-(--c-drop-bg)", "outline-accent"]));
    expect(classes(drop)).not.toContain("hover:bg-hover");
    expect(classes(dim)).toEqual(expect.arrayContaining(["opacity-60", "text-ink-muted"]));
    expect(classes(dimSelected)).not.toContain("opacity-60");
    expect(classes(dimSelected)).toContain("bg-selected");
    for (const row of [drop, dim, dimSelected]) expect(classes(row).some((c) => c.endsWith("!"))).toBe(false);
  });

  it("NavList labels use the one section label look", () => {
    render(<NavList value="a" onChange={() => {}} items={[{ kind: "label", id: "l", label: "Workspace" }, { id: "a", label: "General" }]} />);
    expect(classes(screen.getByText("Workspace"))).toEqual(expect.arrayContaining(SECTION_LABEL_CLASS.split(" ")));
    expect(classes(screen.getByRole("button", { name: "General" }))).toEqual(expect.arrayContaining(["h-row", "rounded-md"]));
  });
});

describe("SectionHeader", () => {
  it("is 12/16, 600, muted and never uppercase", () => {
    render(<SectionHeader title="Recent connections" />);
    const cls = classes(screen.getByRole("heading", { level: 3 }));
    expect(cls).toEqual(expect.arrayContaining(["text-meta", "font-semibold", "text-ink-muted"]));
    expect(cls).not.toContain("uppercase");
  });

  it("spacing sets the space under it: md 8px by default, sm 4px, none", () => {
    const { container } = render(
      <>
        <SectionHeader title="Default" />
        <SectionHeader title="Small" spacing="sm" />
        <SectionHeader title="None" spacing="none" />
      </>,
    );
    const [md, sm, none] = [...container.children];
    expect(classes(md)).toContain("mb-2");
    expect(classes(sm)).toContain("mb-1");
    expect(classes(none).some((c) => c.startsWith("mb-"))).toBe(false);
  });
});

describe("EmptyState", () => {
  it("by default shows a 20px muted icon, the title and one line", () => {
    const { container } = render(<EmptyState icon="folder" title="No entries yet" description="Add a connection to get started." />);
    expect(container.querySelector("svg")?.getAttribute("width")).toBe("20");
    expect(screen.getByText("No entries yet")).toBeInTheDocument();
    expect(screen.getByText("Add a connection to get started.")).toBeInTheDocument();
  });

  it("compact is one muted line with an optional action and never an icon", () => {
    const { container } = render(<EmptyState compact icon="folder" title="No chats yet" action={<button type="button">New chat</button>} />);
    expect(container.querySelector("svg")).toBeNull();
    expect(classes(screen.getByText("No chats yet"))).toEqual(expect.arrayContaining(["text-ink-muted"]));
    expect(screen.getByRole("button", { name: "New chat" })).toBeInTheDocument();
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

  it("neutral is the raised surface with a hairline and a muted glyph", () => {
    const { container } = render(<Callout tone="neutral">Nothing is shared yet.</Callout>);
    const root = container.firstElementChild!;
    expect(classes(root)).toEqual(expect.arrayContaining(["bg-overlay", "border-card-border", "rounded-lg"]));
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

describe("InlineNote", () => {
  it("is one line with no box: an optional icon, muted text and a trailing action", () => {
    const { container } = render(
      <InlineNote icon="notes" action={<button type="button">Review</button>}>
        Saved a memory
      </InlineNote>,
    );
    const root = container.firstElementChild!;
    expect(classes(root)).toEqual(expect.arrayContaining(["text-ink-muted", "min-h-7"]));
    expect(classes(root).some((c) => /^(border|rounded|bg-)/.test(c))).toBe(false);
    expect(root.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(root.lastElementChild).toContainElement(screen.getByRole("button", { name: "Review" }));
  });

  it("tone colours the icon only, emphasis lifts the text, and sm is a 24px meta line", () => {
    const { container } = render(
      <>
        <InlineNote icon="alertCircle" tone="danger" emphasis="strong">
          The agent stopped
        </InlineNote>
        <InlineNote icon="notes" size="sm">
          3 memories
        </InlineNote>
      </>,
    );
    const [error, small] = [...container.children];
    expect(classes(error.querySelector("svg"))).toContain("text-danger");
    expect(classes(error)).toContain("text-ink-secondary");
    expect(classes(error)).not.toContain("text-danger");
    expect(classes(small)).toEqual(expect.arrayContaining(["min-h-6", "text-meta", "text-ink-muted"]));
    expect(classes(small)).not.toContain("min-h-7");
    expect(classes(small.querySelector("svg")).some((c) => c.startsWith("text-"))).toBe(false);
  });
});

describe("Disclosure", () => {
  it("is a closed one-line row with no box, and opens its content in a well", () => {
    const onOpenChange = vi.fn();
    render(
      <Disclosure label="run_command" meta="Done" onOpenChange={onOpenChange}>
        Output
      </Disclosure>,
    );
    const row = screen.getByRole("button", { name: /run_command/ });
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(classes(row).some((c) => /^(border|bg-)/.test(c))).toBe(false);
    expect(screen.queryByText("Output")).toBeNull();
    fireEvent.click(row);
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(row).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByText("Output");
    expect(classes(panel)).toEqual(expect.arrayContaining(["bg-well", "rounded-md"]));
    expect(row).toHaveAttribute("aria-controls", panel.id);
  });

  it("flush opens its content on the page, without the well", () => {
    render(
      <Disclosure label="Also applies" flush defaultOpen>
        Rows
      </Disclosure>,
    );
    const panel = screen.getByText("Rows");
    expect(classes(panel).some((c) => c === "bg-well" || c.startsWith("p-") || c === "rounded-md")).toBe(false);
  });

  it("follows a controlled open value", () => {
    const { rerender } = render(
      <Disclosure label="read_file" open={false}>
        Lines
      </Disclosure>,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(screen.queryByText("Lines")).toBeNull();
    rerender(
      <Disclosure label="read_file" open>
        Lines
      </Disclosure>,
    );
    expect(screen.getByText("Lines")).toBeInTheDocument();
  });

  it("shows summary lines under the row, open or closed, above the panel", () => {
    render(
      <Disclosure label="ls -la" summary={<span>run_command</span>}>
        Output
      </Disclosure>,
    );
    const summary = screen.getByText("run_command");
    expect(classes(summary.parentElement)).toEqual(expect.arrayContaining(["text-meta", "text-ink-muted", "pl-6"]));
    fireEvent.click(screen.getByRole("button", { name: /ls -la/ }));
    expect(summary.parentElement!.compareDocumentPosition(screen.getByText("Output")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keepMounted keeps the closed panel in the DOM, hidden", () => {
    render(
      <Disclosure label="read_file" keepMounted>
        Lines
      </Disclosure>,
    );
    const panel = screen.getByText("Lines");
    expect(panel).not.toBeVisible();
    expect(screen.getByRole("button")).toHaveAttribute("aria-controls", panel.id);
    fireEvent.click(screen.getByRole("button"));
    expect(panel).toBeVisible();
  });
});

describe("text helpers", () => {
  it("FieldLabel, Hint and InlineCode carry the one definition of their look", () => {
    render(
      <>
        <FieldLabel htmlFor="f">Backup folder</FieldLabel>
        <input id="f" />
        <Hint>Older backups are removed.</Hint>
        <p>
          Run <InlineCode>ls</InlineCode>
        </p>
      </>,
    );
    expect(screen.getByLabelText("Backup folder")).toBeInTheDocument();
    expect(classes(screen.getByText("Backup folder"))).toEqual(expect.arrayContaining(FIELD_LABEL_CLASS.split(" ")));
    expect(classes(screen.getByText("Older backups are removed."))).toEqual(expect.arrayContaining(HINT_CLASS.split(" ")));
    const code = screen.getByText("ls");
    expect(code.tagName).toBe("CODE");
    expect(classes(code)).toEqual(expect.arrayContaining(["font-mono", "bg-code", "allow-select"]));
  });

  it("CodeBlock is selectable mono text in a well, with actions at the top right", () => {
    render(<CodeBlock actions={<button type="button">Copy</button>}>ssh-keygen -t ed25519</CodeBlock>);
    const pre = screen.getByText("ssh-keygen -t ed25519").closest("pre")!;
    expect(classes(pre)).toEqual(expect.arrayContaining(["font-mono", "bg-code", "allow-select", "overflow-x-auto"]));
    expect(screen.getByRole("button", { name: "Copy" }).parentElement?.className).toContain("absolute");
  });
});

describe("PageHeader", () => {
  it("has a 20/28 title, one meta line and actions on the right", () => {
    render(<PageHeader title="Northwind Infrastructure" meta="19 entries and 5 folders" actions={<button type="button">New entry</button>} />);
    expect(classes(screen.getByRole("heading", { level: 1, name: "Northwind Infrastructure" }))).toEqual(expect.arrayContaining(["text-title", "font-semibold"]));
    expect(classes(screen.getByText("19 entries and 5 folders"))).toEqual(expect.arrayContaining(["text-meta", "text-ink-muted"]));
    expect(screen.getByRole("button", { name: "New entry" })).toBeInTheDocument();
    expect(screen.queryByRole("banner")).toBeNull();
  });
});

describe("StatusDot and StatusText", () => {
  it("draws the 8px dot in the state color; only connecting moves, and a dropped connection is a triangle", () => {
    const { container } = render(
      <>
        <StatusDot state="connected" />
        <StatusDot state="connecting" />
        <StatusDot state="disconnected" />
        <StatusDot state="idle" />
      </>,
    );
    const dots = [...container.querySelectorAll("[data-cv-state]")];
    expect(dots.map((d) => d.getAttribute("data-cv-state"))).toEqual(["connected", "connecting", "disconnected", "idle"]);
    expect(dots.map((d) => d.className.includes("animate-pulse"))).toEqual([false, true, false, false]);
    expect(dots[0].className).toContain("text-(--c-state-connected)");
    expect(dots[2].className).toContain("text-(--c-state-error)");
    for (const dot of dots) expect(dot.querySelector("svg")?.getAttribute("width")).toBe("12");
  });

  it("StatusText is a dot or a 16px icon, then one word, in the tone color", () => {
    const { container } = render(
      <>
        <StatusText dot="connected">Connected</StatusText>
        <StatusText tone="warning" icon="alertTriangle">
          Needs you
        </StatusText>
      </>,
    );
    expect(screen.getByText("Connected").querySelector("[data-cv-state=connected]")).not.toBeNull();
    const warn = screen.getByText("Needs you");
    expect(classes(warn)).toEqual(expect.arrayContaining(["text-warning", "text-meta"]));
    expect(warn.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(container.querySelectorAll("svg")).toHaveLength(2);
  });

  it("StatusText spinner is a turning 16px loader that stops for reduced motion", () => {
    render(<StatusText spinner>Running</StatusText>);
    const svg = screen.getByText("Running").querySelector("svg")!;
    expect(svg.getAttribute("width")).toBe("16");
    const turning = svg.closest(".animate-spin");
    expect(turning).toBeInstanceOf(HTMLElement);
    expect(turning).toHaveClass("motion-reduce:animate-none");
  });
});

describe("SubTabs", () => {
  it("a plain sub-tab is the tab button; a closable one holds the select button first, then Close", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(
      <SubTabList label="Sessions of this chat">
        <SubTab selected onSelect={() => {}} icon="message" label="Chat" data-cv-chat-subtab="chat" />
        <SubTab selected={false} onSelect={onSelect} label="web-01" onClose={onClose} closeLabel="Close web-01" data-cv-chat-subtab="s1" />
      </SubTabList>,
    );
    expect(screen.getByRole("tablist", { name: "Sessions of this chat" })).toBeInTheDocument();
    const chat = document.querySelector('[data-cv-chat-subtab="chat"]')!;
    expect(chat.tagName).toBe("BUTTON");
    expect(chat).toHaveAttribute("role", "tab");
    expect(chat).toHaveAttribute("aria-selected", "true");
    const tab = document.querySelector('[data-cv-chat-subtab="s1"]')!;
    expect(tab).toHaveAttribute("role", "tab");
    expect(tab).toHaveAttribute("aria-selected", "false");
    fireEvent.click(tab.querySelector(":scope > button:first-child")!);
    expect(onSelect).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Close web-01" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent(tab, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("draws icons at 16px and marks the selected tab with the page surface", () => {
    render(
      <SubTabList label="Open articles">
        <SubTab selected onSelect={() => {}} icon="notes" label="Info" />
        <SubTab selected={false} onSelect={() => {}} label="Restart" />
      </SubTabList>,
    );
    const [info, restart] = screen.getAllByRole("tab");
    expect(info.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(classes(info)).toEqual(expect.arrayContaining(["bg-editor", "text-ink", "h-7"]));
    expect(classes(restart)).toEqual(expect.arrayContaining(["border-transparent", "text-ink-muted"]));
  });
});

describe("SubTabList keeps the selected tab in view", () => {
  const strip = (selected: string) => (
    <SubTabList label="Open articles">
      {["a", "b", "c"].map((id) => (
        <SubTab key={id} selected={id === selected} onSelect={() => {}} label={id} data-tab={id} />
      ))}
    </SubTabList>
  );
  const tab = (id: string) => document.querySelector(`[data-tab="${id}"]`);

  it("scrolls a newly selected tab into view, and not again while it stays selected", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    try {
      const { rerender } = render(strip("a"));
      expect(scroll.mock.contexts).toEqual([tab("a")]);
      rerender(strip("a"));
      expect(scroll).toHaveBeenCalledTimes(1);
      rerender(strip("c"));
      expect(scroll.mock.contexts).toEqual([tab("a"), tab("c")]);
      expect(scroll).toHaveBeenLastCalledWith({ block: "nearest", inline: "nearest" });
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("scrolls the selected tab back into view when the strip changes size", () => {
    const watched = new Map<Element, ResizeObserverCallback>();
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly cb: ResizeObserverCallback) {}
      observe(el: Element) { watched.set(el, this.cb); }
      unobserve(el: Element) { watched.delete(el); }
      disconnect() { watched.clear(); }
    });
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    try {
      render(strip("b"));
      scroll.mockClear();
      act(() => watched.get(screen.getByRole("tablist"))?.([], {} as ResizeObserver));
      expect(scroll.mock.contexts).toEqual([tab("b")]);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      vi.unstubAllGlobals();
    }
  });
});

describe("Select width", () => {
  it("fills its container by default; sm, md and lg are fixed and do not shrink", () => {
    const { container } = render(
      <>
        <Select aria-label="Full" />
        <Select aria-label="Row" width="md" />
        <Select aria-label="Picker" width="lg" />
        <Select aria-label="Mode" width="sm" />
      </>,
    );
    const wrappers = [...container.children];
    expect(classes(wrappers[0])).toContain("w-full");
    expect(classes(wrappers[1])).toEqual(expect.arrayContaining(["w-52", "shrink-0"]));
    expect(classes(wrappers[2])).toEqual(expect.arrayContaining(["w-56", "shrink-0"]));
    expect(classes(wrappers[3])).toEqual(expect.arrayContaining(["w-40", "shrink-0"]));
    for (const w of wrappers) expect(classes(w).some((c) => c.endsWith("!"))).toBe(false);
  });
});

describe("ChoiceCard selection", () => {
  it("is neutral: a stronger hairline and a check after the label, never the accent", () => {
    render(
      <ChoiceGroup value="modern" onChange={() => {}} aria-label="Scheme">
        <ChoiceCard value="modern" label="Modern" />
        <ChoiceCard value="slate" label="Slate" />
      </ChoiceGroup>,
    );
    const checked = screen.getByRole("radio", { name: "Modern" });
    expect(classes(checked)).toContain("border-ink-muted");
    expect(classes(checked).some((c) => /accent|selected/.test(c))).toBe(false);
    expect(checked.querySelector("svg")).not.toBeNull();
    expect(screen.getByRole("radio", { name: "Slate" }).querySelector("svg")).toBeNull();
  });
});
