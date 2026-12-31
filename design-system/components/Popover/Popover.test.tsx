import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRef, useRef, useState, type RefObject } from "react";
import { act, render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Dialog, Menu, MenuHeader, MenuItem, MenuSeparator, Popover } from "../..";
import { withFocusFrom } from "../../test/keyboardFocus";
import { installRecordingHost, type RecordingHost } from "../../test/recordingHost";

let host: RecordingHost;

beforeEach(() => {
  host = installRecordingHost();
});

afterEach(() => {
  cleanup();
  expect(host.freezes()).toEqual([]);
  expect(host.openDialogs()).toBe(0);
});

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

describe("Popover", () => {
  describe('freeze="auto" probes the panes\' [data-cv-session-area]', () => {
    function mockRects(boxes: Record<string, DOMRect>) {
      return vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        for (const [selector, box] of Object.entries(boxes)) if (this.matches(selector)) return box;
        return new DOMRect(0, 0, 0, 0);
      });
    }

    it("freezes while the panel overlaps a session area", () => {
      const rects = mockRects({ "[data-context-menu]": new DOMRect(10, 10, 200, 150), "[data-cv-session-area]": new DOMRect(0, 0, 800, 600) });
      render(
        <>
          <div data-cv-session-area="" />
          <VaultMenu />
        </>,
      );
      open();
      expect(host.freezes()).toEqual([expect.objectContaining({ reason: "popover" })]);
      cleanup();
      rects.mockRestore();
    });

    it("does not freeze over the retired card hook or away from every session area", () => {
      const rects = mockRects({
        "[data-context-menu]": new DOMRect(10, 10, 200, 150),
        "[data-cv-editor-card]": new DOMRect(0, 0, 800, 600),
        "[data-cv-session-area]": new DOMRect(900, 0, 300, 600),
      });
      render(
        <>
          <div data-cv-editor-card="" />
          <div data-cv-session-area="" />
          <VaultMenu />
        </>,
      );
      open();
      expect(host.freezes()).toEqual([]);
      cleanup();
      rects.mockRestore();
    });
  });

  it("renders in a portal on the popover layer with the overlay look", () => {
    render(<VaultMenu />);
    open();
    const panel = screen.getByRole("menu").parentElement as HTMLElement;
    expect(panel.parentElement).toBe(document.body);
    expect(panel.className).toContain("z-(--c-z-popover)");
    expect(panel.className).toContain("bg-overlay");
    expect(panel.className).toContain("rounded-lg");
    expect(panel.className).toContain("animate-pop-in");
  });

  it("fades out when closed, out of reach, with focus back on the button that opened it", async () => {
    render(<VaultMenu />);
    open();
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    const leaving = document.querySelector("[data-context-menu]") as HTMLElement;
    expect(leaving.className).toContain("animate-pop-out");
    expect(leaving).toHaveAttribute("aria-hidden", "true");
    expect(leaving).toHaveAttribute("inert");
    expect(document.activeElement).toBe(screen.getByText("Vaults"));
  });

  it("closeOnEscape={false}: Escape neither closes it nor reaches the dialog under it; a press outside still closes it", () => {
    const anchorRef = createRef<HTMLButtonElement>();
    const onClose = vi.fn();
    const onCloseDialog = vi.fn();
    const form = (open: boolean) => (
      <Dialog open title="Edit entry" onClose={onCloseDialog}>
        <button ref={anchorRef} type="button">
          Default color
        </button>
        <p>Name</p>
        <Popover anchorRef={anchorRef} open={open} onClose={onClose} closeOnEscape={false}>
          <button type="button">Use default</button>
        </Popover>
      </Dialog>
    );
    const { rerender } = render(form(false));
    rerender(form(true));
    fireEvent.keyDown(screen.getByText("Use default"), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(onCloseDialog).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByText("Name"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves focus alone when it has already moved elsewhere", () => {
    render(<VaultMenu />);
    open();
    const elsewhere = screen.getByText("Elsewhere");
    elsewhere.focus();
    fireEvent.mouseDown(elsewhere);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('freeze={true} holds a popover freeze while open; "auto" does not without a session area under it', async () => {
    const a = render(<VaultMenu freeze />);
    open();
    expect(host.freezes()).toEqual([expect.objectContaining({ reason: "popover" })]);
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    // The panel still paints while it fades out, so the web view stays hidden until it is gone.
    expect(host.freezes()).toHaveLength(1);
    // jsdom plays no animation, so the exit ends on the fallback timer.
    await act(() => new Promise((resolve) => setTimeout(resolve, 250)));
    expect(document.querySelector("[data-context-menu]")).toBeNull();
    expect(host.freezes()).toEqual([]);
    a.unmount();

    render(<VaultMenu />);
    open();
    expect(host.freezes()).toEqual([]);
  });

  describe("with the keyboard", () => {
    const CHECKS = ["Acme", "Northwind"];

    /** "Can reach" between two other controls; `menu` puts a menu in it instead of checkboxes. */
    function Page({ menu = false, boxed = false }: { menu?: boolean; boxed?: boolean }) {
      const anchor = useRef<HTMLElement>(null);
      const [open, setOpen] = useState(false);
      const close = () => setOpen(false);
      const button = (
        <button ref={boxed ? undefined : (anchor as RefObject<HTMLButtonElement>)} type="button" onClick={() => setOpen((o) => !o)}>
          Can reach
        </button>
      );
      return (
        <>
          <button type="button">Before</button>
          {boxed ? <span ref={anchor}>{button}</span> : button}
          <button type="button">After</button>
          <Popover anchorRef={anchor} open={open} onClose={close} data-context-menu="">
            {menu ? (
              <Menu onClose={close}>
                <MenuItem onSelect={() => {}}>Opus</MenuItem>
              </Menu>
            ) : (
              CHECKS.map((name) => <input key={name} type="checkbox" aria-label={name} />)
            )}
          </Popover>
        </>
      );
    }

    const press = (key: string, init = {}) => fireEvent.keyDown(document.activeElement as Element, { key, ...init });
    const button = () => screen.getByText("Can reach");
    const isOpen = () => document.querySelector("[data-context-menu]:not([inert])") !== null;
    const openIt = (keyboard: boolean) => {
      button().focus();
      withFocusFrom(keyboard ? "keyboard" : "pointer", () => void fireEvent.click(button()));
    };

    it("opened from it, the first control has the focus; opened with the pointer, the button keeps it and Tab goes in", () => {
      render(<Page />);
      openIt(true);
      expect(screen.getByLabelText("Acme")).toHaveFocus();
      press("Escape");
      expect(button()).toHaveFocus();
      openIt(false);
      expect(button()).toHaveFocus();
      expect(press("Tab")).toBe(false);
      expect(screen.getByLabelText("Acme")).toHaveFocus();
    });

    it("Tab goes through its controls, then on to what follows the button, and closes it", () => {
      render(<Page />);
      openIt(true);
      press("Tab");
      expect(screen.getByLabelText("Northwind")).toHaveFocus();
      expect(isOpen()).toBe(true);
      // Not prevented: from the button the browser itself goes on to the next control.
      expect(press("Tab")).toBe(true);
      expect(button()).toHaveFocus();
      expect(isOpen()).toBe(false);
    });

    it("Shift and Tab on the first control goes back to the button and closes it", () => {
      render(<Page />);
      openIt(true);
      expect(press("Tab", { shiftKey: true })).toBe(false);
      expect(button()).toHaveFocus();
      expect(isOpen()).toBe(false);
    });

    it.each([false, true])("Tab leaves a menu from the button it hangs on and closes it (a box around the button: %s)", (boxed) => {
      render(<Page menu boxed={boxed} />);
      openIt(true);
      expect(screen.getByRole("menuitem")).toHaveFocus();
      expect(press("Tab")).toBe(true);
      expect(button()).toHaveFocus();
      expect(isOpen()).toBe(false);
    });

    it("in a dialog Tab goes on to the control after the button, and stays in the dialog at its end", () => {
      render(
        <Dialog open title="Settings" hideClose onClose={() => {}}>
          <Page menu />
        </Dialog>,
      );
      openIt(true);
      expect(press("Tab")).toBe(true);
      expect(isOpen()).toBe(false);
      expect(button()).toHaveFocus();
      screen.getByText("After").focus();
      press("Tab");
      expect(screen.getByText("Before")).toHaveFocus();
    });

    it("initialFocusRef takes the focus however it was opened", () => {
      const anchorRef = createRef<HTMLButtonElement>();
      const chosen = createRef<HTMLButtonElement>();
      const page = (open: boolean) => (
        <>
          <button ref={anchorRef} type="button">
            Default color
          </button>
          <Popover anchorRef={anchorRef} open={open} onClose={() => {}} initialFocusRef={chosen}>
            <button type="button">Close</button>
            <button ref={chosen} type="button">
              Use default
            </button>
          </Popover>
        </>
      );
      const { rerender } = render(page(false));
      rerender(page(true));
      expect(chosen.current).toHaveFocus();
    });
  });
});
