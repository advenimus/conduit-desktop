import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import {
  Callout,
  CodeBlock,
  Dialog,
  Disclosure,
  EmptyState,
  FieldLabel,
  Hint,
  InlineCode,
  InlineNote,
  ListRow,
  Menu,
  MenuHeader,
  MenuItem,
  MenuSeparator,
  NavList,
  PageHeader,
  SectionHeader,
  StatusDot,
  StatusText,
  SubTab,
  SubTabList,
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
    expect(document.querySelector('[data-dialog-content] [class*="bg-info-bg"]')).toBeNull();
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
