import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useRef, useState } from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Dialog, Menu, MenuHeader, MenuItem, MenuSeparator, Popover, SECTION_LABEL_CLASS } from "../..";
import { installRecordingHost, type RecordingHost } from "../../test/recordingHost";
import { pageFocusLook } from "../../test/focusRing";

let host: RecordingHost;

beforeEach(() => {
  host = installRecordingHost();
});

afterEach(() => {
  cleanup();
  expect(host.freezes()).toEqual([]);
  expect(host.openDialogs()).toBe(0);
});

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

function VaultMenu({ onLock = () => {}, freeze = "auto" as const }: { onLock?: () => void; freeze?: "auto" | true | false }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={anchor} type="button" onClick={() => setOpen((o) => !o)}>
        Vaults
      </button>
      <button type="button">Elsewhere</button>
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} freeze={freeze} data-context-menu="">
        <Menu aria-label="Vault menu" onClose={() => setOpen(false)}>
          <MenuHeader>Recent</MenuHeader>
          <MenuItem icon="lock" onSelect={onLock}>
            Lock Current Vault
          </MenuItem>
          <MenuItem icon="plus" onSelect={() => {}}>
            New Vault
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon="trash" danger onSelect={() => {}}>
            Delete
          </MenuItem>
          <MenuItem onSelect={() => {}} disabled>
            Disabled item
          </MenuItem>
        </Menu>
      </Popover>
    </>
  );
}

function open() {
  fireEvent.click(screen.getByText("Vaults"));
}

describe("Menu", () => {
  it("items are button[role=menuitem] inside role=menu; the separator and header are not items", () => {
    render(<VaultMenu />);
    open();
    expect(screen.getByRole("menu", { name: "Vault menu" })).toBeInTheDocument();
    const items = screen.getAllByRole("menuitem");
    expect(items.map((i) => i.tagName)).toEqual(["BUTTON", "BUTTON", "BUTTON", "BUTTON"]);
    expect(items.every((i) => i.getAttribute("type") === "button")).toBe(true);
    expect(document.querySelector("[role=separator]")).not.toBeNull();
    expect(screen.getByText("Recent").closest("[role=menuitem]")).toBeNull();
    const del = screen.getByRole("menuitem", { name: "Delete" });
    expect(del.className).toContain("text-danger");
    // The active danger item sits on the danger tint, as in the native popup menu, not the accent one.
    expect(del.className).toContain("focus:bg-(--c-menu-danger-hover-bg)");
    expect(del.className).not.toContain("focus:bg-(--c-menu-hover-bg)");
    expect(screen.getByRole("menuitem", { name: "New Vault" }).className).toContain("focus:bg-(--c-menu-hover-bg)");
    expect(document.querySelector("[data-context-menu]")).not.toBeNull();
  });

  it("the harness can click Lock Current Vault with selector button", () => {
    const onLock = vi.fn();
    render(<VaultMenu onLock={onLock} />);
    open();
    const target = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Lock Current Vault");
    fireEvent.click(target as HTMLButtonElement);
    expect(onLock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("focuses the first item on open; Up, Down, Home, End and typeahead move between enabled items", () => {
    render(<VaultMenu />);
    open();
    const [lock, newVault, del] = screen.getAllByRole("menuitem");
    expect(document.activeElement).toBe(lock);
    fireEvent.keyDown(lock, { key: "ArrowDown" });
    expect(document.activeElement).toBe(newVault);
    fireEvent.keyDown(newVault, { key: "End" });
    expect(document.activeElement).toBe(del);
    fireEvent.keyDown(del, { key: "ArrowDown" });
    expect(document.activeElement).toBe(lock);
    fireEvent.keyDown(lock, { key: "ArrowUp" });
    expect(document.activeElement).toBe(del);
    fireEvent.keyDown(del, { key: "Home" });
    expect(document.activeElement).toBe(lock);
    fireEvent.keyDown(lock, { key: "n" });
    expect(document.activeElement).toBe(newVault);
  });

  it("focuses the checked item on open, not the first one", () => {
    render(
      <Menu aria-label="Approval mode">
        <button type="button" role="menuitemradio" aria-checked={false} tabIndex={-1}>Ask</button>
        <button type="button" role="menuitemradio" aria-checked tabIndex={-1}>Ask for changes</button>
        <button type="button" role="menuitemradio" aria-checked={false} tabIndex={-1}>Full auto</button>
      </Menu>,
    );
    expect(document.activeElement).toBe(screen.getByRole("menuitemradio", { name: "Ask for changes" }));
  });

  it("a checked item is a menuitemcheckbox that keeps the menu open and joins arrow-key moves", () => {
    const onClose = vi.fn();
    const onToggle = vi.fn();
    render(
      <Menu aria-label="Filters" onClose={onClose}>
        <MenuItem onSelect={() => {}}>Reset</MenuItem>
        <MenuItem keepOpen checked onSelect={onToggle}>Created entry</MenuItem>
        <MenuItem keepOpen checked={false} onSelect={() => {}}>Deleted entry</MenuItem>
      </Menu>,
    );
    const on = screen.getByRole("menuitemcheckbox", { name: "Created entry" });
    const off = screen.getByRole("menuitemcheckbox", { name: "Deleted entry" });
    expect(on).toHaveAttribute("aria-checked", "true");
    expect(off).toHaveAttribute("aria-checked", "false");
    expect(on.querySelector("svg")).not.toBeNull();
    expect(off.querySelector("svg")).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Reset" })).not.toHaveAttribute("aria-checked");
    expect(document.activeElement).toBe(on);
    fireEvent.keyDown(on, { key: "ArrowDown" });
    expect(document.activeElement).toBe(off);
    fireEvent.click(on);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("leaves keys typed into a field inside the menu alone (a custom model id input)", () => {
    render(
      <Menu aria-label="Models" autoFocus={false}>
        <MenuItem onSelect={() => {}}>Claude Opus</MenuItem>
        <MenuItem onSelect={() => {}}>Claude Sonnet</MenuItem>
        <input aria-label="Custom model" />
        <textarea aria-label="Notes" />
      </Menu>,
    );
    for (const field of [screen.getByRole("textbox", { name: "Custom model" }), screen.getByRole("textbox", { name: "Notes" })]) {
      field.focus();
      for (const key of ["a", "c", "Home", "End", "ArrowUp", "ArrowDown"]) {
        expect(fireEvent.keyDown(field, { key }), key).toBe(true);
        expect(document.activeElement, key).toBe(field);
      }
    }
  });

  it("Escape closes the menu only and returns focus to the anchor, even inside a dialog", () => {
    const onDialogClose = vi.fn();
    render(
      <Dialog open onClose={onDialogClose} title="Host">
        <VaultMenu />
      </Dialog>,
    );
    open();
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onDialogClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByText("Vaults"));
  });

  it("closes on a mousedown outside the popover and its anchor", () => {
    render(<VaultMenu />);
    open();
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "New Vault" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByText("Elsewhere"));
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("Menu rows", () => {
  it("has 30px rows with a round corner and the neutral hover, no accent outline", () => {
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
    expect(item).toEqual(expect.arrayContaining(["h-row", "rounded-md", "focus:bg-(--c-menu-hover-bg)"]));
    expect(item.some((c) => !c.startsWith("forced-colors:") && (c.includes("outline") || c.includes("accent")))).toBe(false);
    expect(classes(screen.getByText("Recent"))).toEqual(expect.arrayContaining(["h-7", ...SECTION_LABEL_CLASS.split(" ")]));
    expect(classes(document.querySelector("[role=separator]"))).toContain("my-1");
  });

  it("keeps the row of a side menu lit while that menu is open", () => {
    const onClose = vi.fn();
    render(
      <Menu aria-label="Entry" onClose={onClose}>
        <MenuItem aria-haspopup="menu" aria-expanded keepOpen onSelect={() => {}}>
          Open with
        </MenuItem>
      </Menu>,
    );
    const row = screen.getByRole("menuitem", { name: "Open with" });
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(classes(row)).toContain("aria-expanded:bg-(--c-menu-hover-bg)");
    fireEvent.click(row);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("takes the focus when the pointer moves, not when a row slides under a still pointer", () => {
    const onMouseEnter = vi.fn();
    const onMouseMove = vi.fn();
    render(
      <Menu aria-label="Event types">
        <MenuItem onSelect={() => {}}>Created entry</MenuItem>
        <MenuItem onSelect={() => {}} onMouseEnter={onMouseEnter} onMouseMove={onMouseMove}>
          Password changed
        </MenuItem>
      </Menu>,
    );
    const first = screen.getByRole("menuitem", { name: "Created entry" });
    const second = screen.getByRole("menuitem", { name: "Password changed" });
    fireEvent.mouseEnter(second);
    expect(onMouseEnter).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(first);
    fireEvent.mouseMove(second);
    expect(onMouseMove).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(second);
  });

  it("dims a disabled item and still lets its tooltip say why", () => {
    render(
      <Menu aria-label="Message">
        <MenuItem disabled title="Wait for the reply to end" onSelect={() => {}}>
          Rewind to here
        </MenuItem>
      </Menu>,
    );
    const item = screen.getByRole("menuitem", { name: "Rewind to here" });
    expect(item).toHaveAttribute("title", "Wait for the reply to end");
    expect(classes(item)).toContain("disabled:opacity-50");
    expect(classes(item)).not.toContain("disabled:pointer-events-none");
  });
});

describe("Menu items of two lines", () => {
  const renderModes = () =>
    render(
      <Menu aria-label="Approval mode">
        <MenuItem role="menuitemradio" checked description="Looking is free. Changing things needs your OK." onSelect={() => {}}>
          Ask for changes
        </MenuItem>
        <MenuItem aria-label="Full auto, locked" description="Locked. Allow it in Settings." end={<svg data-testid="lock" />} onSelect={() => {}}>
          Full auto
        </MenuItem>
      </Menu>,
    );

  it("are named by the label and described by the second line, which wraps", () => {
    renderModes();
    const item = screen.getByRole("menuitemradio", { name: "Ask for changes" });
    expect(item).toHaveAccessibleDescription("Looking is free. Changing things needs your OK.");
    expect(classes(item)).toEqual(expect.arrayContaining(["min-h-row-2line", "py-1"]));
    expect(classes(item)).not.toContain("h-row");
    expect(classes(screen.getByText("Looking is free. Changing things needs your OK."))).not.toContain("truncate");
    expect(item.querySelector("svg")).not.toBeNull();
  });

  it("keep a name the caller gives, and put another mark where the check would be", () => {
    renderModes();
    const item = screen.getByRole("menuitem", { name: "Full auto, locked" });
    expect(item).toHaveAccessibleDescription("Locked. Allow it in Settings.");
    expect(classes(screen.getByTestId("lock").parentElement)).not.toContain("ml-4");
  });

  it("are found by their first letters, like the others", () => {
    renderModes();
    fireEvent.keyDown(screen.getByRole("menuitemradio"), { key: "f" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem"));
  });

  it("an item of one line is as it was", () => {
    render(
      <Menu aria-label="Chat">
        <MenuItem onSelect={() => {}}>Rename</MenuItem>
      </Menu>,
    );
    const item = screen.getByRole("menuitem", { name: "Rename" });
    expect(classes(item)).toContain("h-row");
    expect(item).not.toHaveAttribute("aria-labelledby");
    expect(item).not.toHaveAttribute("aria-describedby");
  });
});

describe("Menu focus ring", () => {
  it("items show focus as the neutral fill, never the accent ring", () => {
    render(
      <Menu aria-label="Chat">
        <MenuItem onSelect={() => {}}>Rename</MenuItem>
        <MenuItem role="menuitemradio" checked onSelect={() => {}}>
          Ask for changes
        </MenuItem>
        <MenuItem checked={false} onSelect={() => {}}>
          Pin
        </MenuItem>
      </Menu>,
    );
    const items = [screen.getByRole("menuitem"), screen.getByRole("menuitemradio"), screen.getByRole("menuitemcheckbox")];
    for (const item of items) expect([item.textContent, pageFocusLook(item)]).toEqual([item.textContent, "fill"]);
  });
});
