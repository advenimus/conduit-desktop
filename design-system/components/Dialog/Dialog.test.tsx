import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRef, StrictMode, useRef, useState } from "react";
import { act, render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Button, CodeBlock, Dialog, DialogBody, DialogFooter, DialogHeader, Menu, MenuItem, Popover, Textarea } from "../..";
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

function panel(): HTMLElement {
  const el = document.querySelector<HTMLElement>("[data-dialog-content]");
  if (!el) throw new Error("no dialog panel");
  return el;
}

describe("Dialog close button", () => {
  it("stays level with the title's first line, above a description and beside a title that wraps", () => {
    const { unmount } = render(
      <Dialog open onClose={() => {}} title="New scheduled chat" description="It runs by itself on a timer.">
        <p>Body</p>
      </Dialog>,
    );
    expect(screen.getByRole("button", { name: "Close" })).toHaveClass("self-start", "-mt-1");
    expect(panel().querySelector("h2")).not.toHaveClass("py-1");
    unmount();
    render(
      <Dialog open onClose={() => {}} title="Rename vault">
        <p>Body</p>
      </Dialog>,
    );
    expect(screen.getByRole("button", { name: "Close" })).toHaveClass("self-start");
    expect(screen.getByRole("button", { name: "Close" })).not.toHaveClass("-mt-1");
    // 20px of words and 4px on both sides: as high as the button, so one line stands in its middle.
    expect(panel().querySelector("h2")).toHaveClass("py-1");
  });
});

describe("Dialog markup (harness contract)", () => {
  it("renders a labelled role=dialog panel with an h2 title and the footer as its last child", () => {
    render(
      <Dialog open onClose={() => {}} title="Rename vault" footer={<Button>Cancel</Button>}>
        <p>Body text</p>
      </Dialog>,
    );
    const el = panel();
    expect(el).toHaveAttribute("role", "dialog");
    expect(el).toHaveAttribute("aria-modal", "true");
    const title = el.querySelector("h2");
    expect(title).toHaveTextContent("Rename vault");
    expect(el).toHaveAttribute("aria-labelledby", title?.id);
    expect(el).not.toHaveAttribute("aria-label");
    const footer = el.lastElementChild;
    expect(footer).toHaveAttribute("data-cv-dialog-footer");
    expect(footer?.tagName).toBe("DIV");
    expect(el.querySelector(":scope > div:last-child button")).toHaveTextContent("Cancel");
  });

  it("sets aria-label only when harnessLabel is passed", () => {
    render(<Dialog open onClose={() => {}} title="Review changes" harnessLabel="Review changes" />);
    expect(document.querySelector('[role=dialog][aria-label="Review changes"]')).toBe(panel());
  });

  it("puts data-cv-layer and the layer's z-index on the scrim", () => {
    render(<Dialog open onClose={() => {}} title="Recently deleted" layer="stacked" />);
    const scrim = panel().parentElement as HTMLElement;
    expect(scrim).toHaveAttribute("data-cv-layer", "stacked");
    expect(scrim.className).toContain("z-(--c-z-dialog-stacked)");
  });

  it("portals to document.body by default and renders in place with portal={false}", () => {
    const { container, rerender } = render(
      <div data-testid="host">
        <Dialog open onClose={() => {}} title="Portal" />
      </div>,
    );
    expect(container.querySelector("[data-dialog-content]")).toBeNull();
    expect(document.body.querySelector("[data-dialog-content]")).not.toBeNull();

    rerender(
      <div data-testid="host">
        <Dialog open onClose={() => {}} title="In place" portal={false} />
      </div>,
    );
    expect(screen.getByTestId("host").querySelector("[data-dialog-content]")).not.toBeNull();
  });

  it("forwards data-* hooks and className to the panel", () => {
    render(<Dialog open onClose={() => {}} title="Settings" data-cv-settings="" className="extra-class" />);
    expect(panel()).toHaveAttribute("data-cv-settings");
    expect(panel().className.endsWith("extra-class")).toBe(true);
  });

  it("renders nothing and holds no freeze while closed", () => {
    render(<Dialog open={false} onClose={() => {}} title="Closed" />);
    expect(document.querySelector("[data-dialog-content]")).toBeNull();
    expect(host.freezes()).toEqual([]);
  });
});

describe("Dialog and the app around it", () => {
  it("tells the host while any dialog is open, until the last one closes", () => {
    const dialogs = (first: boolean, second: boolean) => (
      <>
        <Dialog open={first} onClose={() => {}} title="Settings" />
        <Dialog open={second} onClose={() => {}} title="Discard changes?" layer="stacked" />
      </>
    );
    const { rerender } = render(dialogs(false, false));
    expect(host.openDialogs()).toBe(0);
    rerender(dialogs(true, false));
    expect(host.openDialogs()).toBe(1);
    rerender(dialogs(true, true));
    expect(host.openDialogs()).toBe(2);
    rerender(dialogs(false, true));
    expect(host.openDialogs()).toBe(1);
    rerender(dialogs(false, false));
    expect(host.openDialogs()).toBe(0);
  });
});

describe("Dialog with onSubmit", () => {
  it("wraps header, body and footer in one form so the submit button is inside it", () => {
    const onSubmit = vi.fn();
    render(
      <Dialog
        open
        onClose={() => {}}
        title="Unlock"
        onSubmit={onSubmit}
        footer={
          <>
            <Button>Cancel</Button>
            <Button type="submit" variant="primary">
              Unlock
            </Button>
          </>
        }
      >
        <input aria-label="Password" />
      </Dialog>,
    );
    const el = panel();
    expect(el.children).toHaveLength(1);
    const form = el.firstElementChild as HTMLFormElement;
    expect(form.tagName).toBe("FORM");
    expect(form).toHaveAttribute("data-cv-dialog-form");
    expect(form.querySelector("h2")).toHaveTextContent("Unlock");
    expect(form.lastElementChild).toHaveAttribute("data-cv-dialog-footer");

    const submit = document.querySelector<HTMLButtonElement>("[data-dialog-content] form button[type=submit]");
    expect(submit).toHaveTextContent("Unlock");
    expect(submit).toBeVisible();

    fireEvent.click(submit as HTMLButtonElement);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].defaultPrevented).toBe(true);
  });
});

describe("Dialog behavior", () => {
  it("holds a dialog freeze while mounted", () => {
    const view = render(<Dialog open onClose={() => {}} title="Frozen" />);
    expect(host.freezes()).toHaveLength(1);
    expect(host.freezes()).toEqual([expect.objectContaining({ reason: "dialog", label: "Frozen" })]);
    view.unmount();
    expect(host.freezes()).toEqual([]);
  });

  it("closes on Escape through the layer stack, only the top dialog", () => {
    const under = vi.fn();
    const over = vi.fn();
    render(
      <>
        <Dialog open onClose={under} title="Settings" />
        <Dialog open onClose={over} title="Confirm" layer="stacked" />
      </>,
    );
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(over).toHaveBeenCalledTimes(1);
    expect(under).not.toHaveBeenCalled();
  });

  it("the close button is labelled Close and calls onClose; hideClose removes it", () => {
    const onClose = vi.fn();
    const view = render(<Dialog open onClose={onClose} title="Closable" />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    view.rerender(<Dialog open onClose={onClose} title="Closable" hideClose />);
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("closes on a scrim click only with closeOnScrim", () => {
    const onClose = vi.fn();
    const view = render(<Dialog open onClose={onClose} title="About" />);
    const scrim = () => panel().parentElement as HTMLElement;
    fireEvent.mouseDown(scrim());
    fireEvent.click(scrim());
    expect(onClose).not.toHaveBeenCalled();

    view.rerender(<Dialog open onClose={onClose} title="About" closeOnScrim />);
    fireEvent.mouseDown(panel());
    fireEvent.click(scrim());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(scrim());
    fireEvent.click(scrim());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("focuses initialFocusRef, else an autofocused control, else the panel", () => {
    function WithRef() {
      const ref = useRef<HTMLInputElement>(null);
      return (
        <Dialog open onClose={() => {}} title="Ref" initialFocusRef={ref}>
          <input aria-label="first" />
          <input aria-label="target" ref={ref} />
        </Dialog>
      );
    }
    const a = render(<WithRef />);
    expect(document.activeElement).toBe(screen.getByLabelText("target"));
    a.unmount();

    const b = render(
      <Dialog open onClose={() => {}} title="Auto">
        <input aria-label="plain" />
        <input aria-label="auto" autoFocus />
      </Dialog>,
    );
    expect(document.activeElement).toBe(screen.getByLabelText("auto"));
    b.unmount();

    render(<Dialog open onClose={() => {}} title="Panel" hideClose />);
    expect(document.activeElement).toBe(panel());
  });

  it("returns focus to the opener when it closes", () => {
    function Opener() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open
          </button>
          <Dialog open={open} onClose={() => setOpen(false)} title="Opened" />
        </>
      );
    }
    render(<Opener />);
    const opener = screen.getByText("Open");
    opener.focus();
    fireEvent.click(opener);
    expect(panel().contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(document.querySelector("[data-dialog-content]")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  describe("when what opened it is out of sight by the time it closes", () => {
    // A vault's head: the name, then buttons that only show while the pointer or the focus is on the head.
    // The stylesheet of these tests does not follow :focus-within, so the head shows them itself.
    function Head({ reveals = false, offAfter = false }: { reveals?: boolean; offAfter?: boolean }) {
      const [open, setOpen] = useState(false);
      const [rest, setRest] = useState(false);
      return (
        <div>
          <button type="button">Another vault</button>
          <div
            ref={(head) => {
              if (reveals) head?.addEventListener("focusin", () => head.querySelector("span")?.style.removeProperty("display"));
            }}
          >
            <button type="button">Acme Infrastructure</button>
            <span style={rest ? { display: "none" } : undefined}>
              <button
                type="button"
                disabled={offAfter && rest}
                onClick={() => {
                  setRest(true);
                  setOpen(true);
                }}
              >
                More
              </button>
            </span>
            <button type="button">Lock</button>
          </div>
          <Dialog open={open} onClose={() => setOpen(false)} title="Rename vault" portal={false} />
        </div>
      );
    }

    const openAndClose = () => {
      const opener = screen.getByText("More");
      opener.focus();
      fireEvent.click(opener);
      expect(panel().contains(document.activeElement)).toBe(true);
      fireEvent.keyDown(panel(), { key: "Escape" });
      expect(document.querySelector("[data-dialog-content]")).toBeNull();
    };

    it("goes to the control beside it", () => {
      render(<Head />);
      openAndClose();
      expect(document.activeElement).toBe(screen.getByText("Acme Infrastructure"));
    });

    it("goes back to it when the focus on that control brings it into view", () => {
      render(<Head reveals />);
      openAndClose();
      expect(document.activeElement).toBe(screen.getByText("More"));
    });

    it("goes to the control beside it when it can no longer be pressed", () => {
      render(<Head reveals offAfter />);
      openAndClose();
      expect(document.activeElement).toBe(screen.getByText("Acme Infrastructure"));
    });
  });

  it("opened from a menu, gives the focus back to the button the menu hangs on", () => {
    function ChatMenu() {
      const anchor = useRef<HTMLButtonElement>(null);
      const [menuOpen, setMenuOpen] = useState(false);
      const [renaming, setRenaming] = useState(false);
      return (
        <>
          <button ref={anchor} type="button" onClick={() => setMenuOpen(true)}>
            More
          </button>
          <Popover anchorRef={anchor} open={menuOpen} onClose={() => setMenuOpen(false)}>
            <Menu onClose={() => setMenuOpen(false)}>
              <MenuItem onSelect={() => setRenaming(true)}>Rename</MenuItem>
            </Menu>
          </Popover>
          <Dialog open={renaming} onClose={() => setRenaming(false)} title="Rename chat" />
        </>
      );
    }
    render(<ChatMenu />);
    screen.getByText("More").focus();
    fireEvent.click(screen.getByText("More"));
    fireEvent.click(screen.getByText("Rename"));
    expect(panel()).toHaveFocus();
    // The menu is gone from the page before the dialog closes.
    fireEvent.animationEnd(document.querySelector("[role=menu]")!.parentElement!);
    fireEvent.keyDown(panel(), { key: "Escape" });
    expect(screen.getByText("More")).toHaveFocus();
  });

  it("closed together with the dialog it was opened from, gives the focus back to what opened that one", () => {
    function Settings() {
      const [open, setOpen] = useState(false);
      const [asking, setAsking] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Settings
          </button>
          <Dialog open={open} onClose={() => setAsking(true)} title="Settings page" hideClose>
            <button type="button" onClick={() => setAsking(true)}>
              Cancel
            </button>
            <Dialog open={asking} onClose={() => setAsking(false)} title="Discard your changes?">
              <button
                type="button"
                onClick={() => {
                  setAsking(false);
                  setOpen(false);
                }}
              >
                Discard
              </button>
              <button type="button" onClick={() => setAsking(false)}>
                Keep editing
              </button>
            </Dialog>
          </Dialog>
        </>
      );
    }
    render(<Settings />);
    const press = (name: string) => {
      const button = screen.getByRole("button", { name });
      button.focus();
      fireEvent.click(button);
    };
    press("Settings");
    press("Cancel");
    press("Keep editing");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    press("Cancel");
    press("Discard");
    expect(document.querySelector("[data-dialog-content]")).toBeNull();
    expect(screen.getByRole("button", { name: "Settings" })).toHaveFocus();

    // What had the focus went away with its page, so nothing has it when the question comes up.
    press("Settings");
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    press("Discard");
    expect(screen.getByRole("button", { name: "Settings" })).toHaveFocus();
  });

  it("keeps an autofocused field focused under StrictMode and still returns focus on close", () => {
    function Opener() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open
          </button>
          <Dialog open={open} onClose={() => setOpen(false)} title="Strict">
            <input aria-label="field" autoFocus />
          </Dialog>
        </>
      );
    }
    render(
      <StrictMode>
        <Opener />
      </StrictMode>,
    );
    const opener = screen.getByText("Open");
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(screen.getByLabelText("field"));
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(document.activeElement).toBe(opener);
  });

  it("traps Tab inside the panel", () => {
    render(
      <Dialog open onClose={() => {}} title="Trap" footer={<Button>Done</Button>}>
        <input aria-label="field" />
      </Dialog>,
    );
    const done = screen.getByText("Done");
    done.focus();
    fireEvent.keyDown(done, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
  });
});

describe("Dialog custom layout", () => {
  it("renders DialogHeader, DialogBody and DialogFooter from the children", () => {
    render(
      <Dialog open onClose={() => {}} title="Settings" layout="custom">
        <DialogHeader />
        <DialogBody>
          <p>Custom body</p>
        </DialogBody>
        <DialogFooter>
          <Button>Save</Button>
        </DialogFooter>
      </Dialog>,
    );
    const el = panel();
    const title = el.querySelector("h2");
    expect(title).toHaveTextContent("Settings");
    expect(el).toHaveAttribute("aria-labelledby", title?.id);
    expect(el.lastElementChild).toHaveAttribute("data-cv-dialog-footer");
    expect(screen.getByText("Custom body")).toBeInTheDocument();
    expect(el.querySelectorAll(`[id="${title?.id}"]`)).toHaveLength(1);
  });

  it("gives a divided header, body and footer one even padding, never two classes that compete", () => {
    render(
      <Dialog open onClose={() => {}} title="Settings" layout="custom">
        <DialogHeader divided />
        <DialogBody divided data-testid="body" />
        <DialogFooter divided data-testid="footer" />
      </Dialog>,
    );
    const vertical = (el: Element | null | undefined) => [...(el?.classList ?? [])].filter((name) => /^p[tby]?-/.test(name));
    expect(vertical(panel().querySelector("h2")?.parentElement)).toEqual(["py-3"]);
    expect(vertical(screen.getByTestId("body"))).toEqual(["py-4"]);
    expect(vertical(screen.getByTestId("footer")).sort()).toEqual(["pb-4", "pt-4"]);
  });

  it("a long body scrolls and leaves the header its height, and the content ends 16px from the edge with and without a scrollbar", () => {
    render(
      <Dialog open onClose={() => {}} title="New scheduled chat" description="Each run is a chat in your list." layout="custom">
        <DialogHeader />
        <DialogBody data-testid="body" />
      </Dialog>,
    );
    expect(panel().firstElementChild).toHaveClass("shrink-0", "min-h-13");
    const body = screen.getByTestId("body");
    expect(body).toHaveClass("min-h-0", "overflow-y-auto", "[scrollbar-gutter:stable]", "pl-4", "pr-[calc(1rem-var(--scrollbar-width,0px))]");
    expect(body.className).not.toMatch(/(^| )px-/);
  });

  describe("with a body that may not fit", () => {
    let resized: Array<() => void> = [];
    let contentHeight = 0;

    beforeEach(() => {
      resized = [];
      vi.stubGlobal("ResizeObserver", class {
        constructor(callback: () => void) {
          resized.push(callback);
        }
        observe(): void {}
        disconnect(): void {}
      });
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
      vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => contentHeight);
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    const setContentHeight = (height: number) => {
      contentHeight = height;
      act(() => resized.forEach((callback) => callback()));
    };
    const parts = () => ({
      header: panel().querySelector("h2")!.parentElement!,
      body: screen.getByText("Body").parentElement!,
      footer: panel().querySelector("[data-cv-dialog-footer]")!,
    });

    it("draws a line above and below the body while it is too long, with a divided dialog's space around them", () => {
      contentHeight = 300;
      render(
        <Dialog open onClose={() => {}} title="Merge a copy" footer={<Button>Merge</Button>}>
          <p>Body</p>
        </Dialog>,
      );
      expect(parts().body).toHaveClass("py-2");
      expect(parts().body).not.toHaveClass("border-y");
      expect(parts().footer).toHaveClass("pt-2");

      setContentHeight(500);
      expect(parts().header).toHaveClass("py-3");
      expect(parts().body).toHaveClass("border-y", "border-hairline", "py-4");
      expect(parts().body).not.toHaveClass("py-2");
      expect(parts().footer).toHaveClass("pt-4");

      setContentHeight(300);
      expect(parts().header).toHaveClass("pt-4", "pb-2");
      expect(parts().body).not.toHaveClass("border-y");
      expect(parts().footer).toHaveClass("pt-2");
    });

    it("has them from the first moment, and none along the panel's own edge when there is no footer", () => {
      contentHeight = 500;
      render(
        <Dialog open onClose={() => {}} title="Move web-01">
          <p>Body</p>
        </Dialog>,
      );
      expect(parts().body).toHaveClass("border-y", "last:border-b-0");
    });

    it("adds none where the screen draws its own", () => {
      contentHeight = 500;
      render(
        <Dialog open onClose={() => {}} title="Audit log" layout="custom">
          <DialogHeader divided />
          <DialogBody divided>
            <p>Body</p>
          </DialogBody>
          <DialogFooter divided />
        </Dialog>,
      );
      expect(parts().body).toHaveClass("py-4");
      expect(parts().body).not.toHaveClass("border-y");
    });

    it("still hands out the body's ref", () => {
      const ref = createRef<HTMLDivElement>();
      render(
        <Dialog open onClose={() => {}} title="Pick" layout="custom">
          <DialogBody ref={ref}>
            <p>Body</p>
          </DialogBody>
        </Dialog>,
      );
      expect(ref.current).toBe(parts().body);
    });
  });

  it("still has an accessible name without a DialogHeader, and no aria-label (the harness reads that as a sync dialog)", () => {
    render(
      <Dialog open onClose={() => {}} title="Pick an icon" layout="custom">
        <DialogBody>
          <p>Icons</p>
        </DialogBody>
        <DialogFooter>
          <Button>Done</Button>
        </DialogFooter>
      </Dialog>,
    );
    const el = panel();
    expect(screen.getByRole("dialog", { name: "Pick an icon" })).toBe(el);
    expect(el).not.toHaveAttribute("aria-label");
    expect(document.getElementById(el.getAttribute("aria-labelledby") ?? "")).not.toBeNull();
    expect(el.lastElementChild).toHaveAttribute("data-cv-dialog-footer");
  });
});

describe("Dialog subtitle and description", () => {
  it("puts the subtitle right after the title, before header children and the close button", () => {
    render(
      <Dialog open onClose={() => {}} title="Vault Settings" subtitle="Acme Infrastructure" layout="custom">
        <DialogHeader>
          <Button>Lock</Button>
        </DialogHeader>
      </Dialog>,
    );
    const title = panel().querySelector("h2")!;
    const subtitle = panel().querySelector("[data-cv-dialog-subtitle]")!;
    expect(title).toHaveTextContent(/^Vault Settings$/);
    expect(subtitle).toHaveTextContent("Acme Infrastructure");
    const order = [...panel().querySelectorAll("h2, [data-cv-dialog-subtitle], button")].map((el) => el.textContent || el.getAttribute("aria-label"));
    expect(order).toEqual(["Vault Settings", "Acme Infrastructure", "Lock", "Close"]);
    expect(title.parentElement).toBe(subtitle.parentElement);
  });

  it("puts the description on a line under the title in the standard layout", () => {
    render(
      <Dialog open onClose={() => {}} title="Change Password" description="Update the master password for this vault">
        <p>Body</p>
      </Dialog>,
    );
    const description = panel().querySelector("[data-cv-dialog-description]")!;
    expect(description).toHaveTextContent("Update the master password for this vault");
    expect(description.closest("[data-dialog-content] > div")?.querySelector("h2")).toHaveTextContent("Change Password");
    expect(panel().querySelector("h2")).toHaveTextContent(/^Change Password$/);
  });

  it("a long word wraps in the title and the body, and a title beside a subtitle keeps its line", () => {
    const name = "Northwind_Infrastructure_Production_and_Disaster_Recovery_2026";
    const { rerender } = render(<Dialog open onClose={() => {}} title={`Lock ${name}?`} />);
    expect(panel()).toHaveClass("wrap-break-word");
    expect(panel().querySelector("h2")).toHaveClass("min-w-0", "flex-1");

    rerender(<Dialog open onClose={() => {}} title="Vault settings" subtitle={name} />);
    expect(panel().querySelector("h2")).toHaveClass("shrink-0", "max-w-4/5");
    expect(panel().querySelector("[data-cv-dialog-subtitle]")).toHaveClass("min-w-0", "wrap-anywhere");

    rerender(<Dialog open onClose={() => {}} title={`Lock ${name}?`} description="Its sessions close." />);
    expect(panel().querySelector("h2")).toHaveClass("min-w-0");
    expect(panel().querySelector("h2")).not.toHaveClass("shrink-0");
  });

  it("no text ends in one lonely word, and what a person types or copies keeps its own lines", () => {
    render(
      <Dialog open onClose={() => {}} title="Trust this vault?" description="Agents can use it.">
        <p>It stays open until Conduit quits.</p>
        <Textarea aria-label="Notes" />
        <CodeBlock wrap>ssh-ed25519 AAAA</CodeBlock>
      </Dialog>,
    );
    expect(panel()).toHaveClass("text-pretty");
    expect(screen.getByLabelText("Notes")).toHaveClass("text-wrap");
    expect(panel().querySelector("pre")).toHaveClass("text-wrap");
  });

  it("keeps today's header markup without either", () => {
    render(<Dialog open onClose={() => {}} title="Rename vault" />);
    expect(panel().querySelector("h2")?.className).toContain("flex-1");
    expect(panel().querySelector("[data-cv-dialog-subtitle], [data-cv-dialog-description]")).toBeNull();
  });
});

describe("Dialog width and close behavior", () => {
  it("is at most 85% of the window high, and 60% when it is short", () => {
    const { rerender } = render(<Dialog open onClose={() => {}} title="Settings" />);
    expect(panel()).toHaveClass("max-h-[85vh]");
    rerender(<Dialog open onClose={() => {}} title="Move web-01 to" short />);
    expect(panel()).toHaveClass("max-h-[60vh]");
    expect(panel()).not.toHaveClass("max-h-[85vh]");
    expect(panel()).not.toHaveAttribute("short");
  });

  it("width overrides the size step with an inline max-width, so a dialog keeps today's width", () => {
    const { rerender } = render(<Dialog open onClose={() => {}} title="Settings" width={768} />);
    expect(panel().style.maxWidth).toBe("768px");
    expect(panel().className).not.toMatch(/max-w-\[/);

    rerender(<Dialog open onClose={() => {}} title="Settings" size="sm" />);
    expect(panel().style.maxWidth).toBe("");
    expect(panel().className).toContain("max-w-[400px]");

    rerender(<Dialog open onClose={() => {}} title="Settings" width={448} style={{ minHeight: 10 }} />);
    expect(panel().style.maxWidth).toBe("448px");
    expect(panel().style.minHeight).toBe("10px");
  });

  it("closeOnEscape={false}: Escape does not call onClose, and the layer still swallows it", () => {
    const onClose = vi.fn();
    const outer = vi.fn();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") outer();
    };
    document.addEventListener("keydown", onKey);
    render(<Dialog open onClose={onClose} title="New Entry" closeOnEscape={false} />);
    fireEvent.keyDown(panel(), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(outer).not.toHaveBeenCalled();
    document.removeEventListener("keydown", onKey);
  });

  it("closeOnEscape defaults to true", () => {
    const onClose = vi.fn();
    render(<Dialog open onClose={onClose} title="Quick Connect" />);
    fireEvent.keyDown(panel(), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a dialog that cannot be dismissed takes no onClose, no close button, no Escape and no scrim close", () => {
    render(
      <Dialog open title="Save Your Recovery Passphrase" hideClose closeOnEscape={false}>
        <p>Write it down.</p>
      </Dialog>,
    );
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    fireEvent.keyDown(panel(), { key: "Escape" });
    const scrim = panel().parentElement as HTMLElement;
    fireEvent.mouseDown(scrim);
    fireEvent.click(scrim);
    expect(document.querySelector("[data-dialog-content]")).not.toBeNull();
  });

  it("makes a missing onClose a type error unless the dialog is undismissable", () => {
    // @ts-expect-error onClose is required while the dialog shows a close button
    const a = <Dialog open title="No close handler" closeOnEscape={false} />;
    // @ts-expect-error onClose is required while Escape closes the dialog
    const b = <Dialog open title="No close handler" hideClose />;
    // @ts-expect-error an undismissable dialog cannot close on a scrim click
    const c = <Dialog open title="No close handler" hideClose closeOnEscape={false} closeOnScrim />;
    const ok = <Dialog open title="Undismissable" hideClose closeOnEscape={false} />;
    expect([a, b, c, ok]).toHaveLength(4);
  });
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
    expect(classes(screen.getByRole("heading", { level: 2 }))).toEqual(expect.arrayContaining(["text-dialog", "font-semibold"]));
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

describe("Dialog motion", () => {
  it("pops in over a scrim that fades in, and is gone at once when it closes", () => {
    const { rerender } = render(<Dialog open onClose={() => {}} title="Rename vault" />);
    expect(panel()).toHaveClass("animate-pop-in");
    expect(panel().parentElement).toHaveClass("animate-fade-in");
    rerender(<Dialog open={false} onClose={() => {}} title="Rename vault" />);
    expect(document.querySelector("[data-dialog-content]")).toBeNull();
  });
});
