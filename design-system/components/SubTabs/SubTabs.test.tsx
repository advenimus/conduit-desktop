import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { SubTab, SubTabList } from "../..";
import { isInView, offsetToShow } from "./useChosenInView";
import { ownFocusLook } from "../../test/focusRing";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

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

  it("draws icons at 16px and marks the selected tab with a line under it", () => {
    render(
      <SubTabList label="Open articles">
        <SubTab selected onSelect={() => {}} icon="notes" label="Info" />
        <SubTab selected={false} onSelect={() => {}} label="Restart" />
      </SubTabList>,
    );
    const [info, restart] = screen.getAllByRole("tab");
    expect(info.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(classes(info)).toContain("after:bg-(--c-tab-underline)");
    expect(classes(restart)).not.toContain("after:bg-(--c-tab-underline)");
    expect(ownFocusLook(info)).toBe("inside");
  });

  it("draws no line box on an unchosen tab, so choosing a tab never changes its width", () => {
    render(
      <SubTabList label="Open articles">
        <SubTab selected={false} onSelect={() => {}} label="Info" />
        <SubTab selected={false} onSelect={() => {}} label="Restart" onClose={() => {}} closeLabel="Close Restart" />
      </SubTabList>,
    );
    for (const tab of screen.getAllByRole("tab")) expect(classes(tab).filter((name) => name.startsWith("after:"))).toEqual([]);
  });

  it("the close button says what it does under the pointer, not the tab's name", () => {
    render(
      <SubTabList label="Pages of this session">
        <SubTab selected title="Grafana, all dashboards" onSelect={() => {}} label="Grafana" onClose={() => {}} closeLabel="Close tab" />
        <SubTab selected={false} title="Wiki, start page" onSelect={() => {}} label="Wiki" onClose={() => {}} />
      </SubTabList>,
    );
    expect(screen.getByRole("button", { name: "Close tab" })).toHaveAttribute("title", "Close tab");
    expect(screen.getByRole("button", { name: "Close" })).toHaveAttribute("title", "Close");
    expect(screen.getByRole("tab", { selected: true })).toHaveAttribute("title", "Grafana, all dashboards");
  });

  it("keeps every tab at its own width unless it is asked to shrink", () => {
    render(
      <SubTabList label="Open articles">
        <SubTab selected onSelect={() => {}} label="Restart" onClose={() => {}} closeLabel="Close Restart" />
        <SubTab selected={false} onSelect={() => {}} label="Info" />
      </SubTabList>,
    );
    for (const tab of screen.getAllByRole("tab")) {
      expect(classes(tab)).toContain("shrink-0");
      expect(tab.className).not.toContain("min-w-");
    }
  });

  it("a shrinking tab gives up words only, down to a width that still holds its drawing and close button", () => {
    render(
      <SubTabList label="Pages of this session">
        <SubTab shrinks selected onSelect={() => {}} icon="globe" label="Storage on the file server" onClose={() => {}} closeLabel="Close tab" />
      </SubTabList>,
    );
    const tab = screen.getByRole("tab");
    expect(tab.parentElement).toBe(screen.getByRole("tablist").firstElementChild);
    expect(classes(tab)).not.toContain("shrink-0");
    expect(classes(tab)).toContain("min-w-[calc-size(max-content,min(size,7.5rem))]");
    expect(classes(tab)).toContain("max-w-48");
    const [select, close] = [...tab.querySelectorAll("button")];
    expect(classes(select)).toContain("min-w-0");
    expect(classes(select.querySelector("span.truncate"))).toContain("truncate");
    expect(classes(select.querySelector("svg")!.closest("span"))).toContain("shrink-0");
    expect(classes(close)).toContain("shrink-0");
  });

  it("marks where a dragged tab would land and fades the one being dragged", () => {
    render(
      <SubTabList label="Pages of this session">
        <SubTab dropBefore selected={false} onSelect={() => {}} label="Status" onClose={() => {}} closeLabel="Close tab" />
        <SubTab dragging selected={false} onSelect={() => {}} label="Reports" />
      </SubTabList>,
    );
    const [target, dragged] = screen.getAllByRole("tab");
    expect(target.querySelector("[data-drop-mark]")).not.toBeNull();
    expect(dragged.querySelector("[data-drop-mark]")).toBeNull();
    expect(classes(dragged)).toContain("opacity-50");
    expect(classes(target)).not.toContain("opacity-50");
    expect(target).toHaveTextContent(/^Status$/);
  });

  it("gives both buttons of a closable tab their own focus ring", () => {
    render(
      <SubTabList label="Open articles">
        <SubTab selected={false} onSelect={() => {}} label="Restart" onClose={() => {}} closeLabel="Close Restart" />
      </SubTabList>,
    );
    for (const button of screen.getAllByRole("button")) expect(ownFocusLook(button)).toBe("inside");
  });
});

describe("SubTabList with more tabs than fit", () => {
  const VIEW = 300;
  const FADE = 16;
  let widths: Record<string, number>;
  let observers: { watched: Set<Element>; changed: () => void }[];

  const strip = (chosen: string, ids = ["a", "b", "c", "d", "e"]) => (
    <SubTabList label="Pages of this session" className="border-b">
      {ids.map((id) => (
        <div key={id} role="presentation">
          <SubTab selected={id === chosen} onSelect={() => {}} label={id} data-tab={id} />
        </div>
      ))}
    </SubTabList>
  );
  const list = () => screen.getByRole("tablist");
  const row = () => list().firstElementChild as HTMLElement;
  const tabs = () => [...row().querySelectorAll<HTMLElement>("[data-tab]")];
  const contentWidth = () => tabs().reduce((sum, tab) => sum + widths[tab.dataset.tab!], 0);
  const startOf = (id: string) => {
    const before = tabs().slice(0, tabs().findIndex((tab) => tab.dataset.tab === id));
    return before.reduce((sum, tab) => sum + widths[tab.dataset.tab!], 0);
  };
  const sizesChange = (of: Element) => act(() => observers.filter(({ watched }) => watched.has(of)).forEach(({ changed }) => changed()));
  const titleLoads = (id: string, width: number) => {
    widths = { ...widths, [id]: width };
    sizesChange(document.querySelector(`[data-tab="${id}"]`)!.parentElement!);
  };
  const personScrolls = (to: number) => {
    row().scrollLeft = to;
    fireEvent.scroll(row());
  };

  beforeEach(() => {
    widths = { a: 100, b: 100, c: 100, d: 100, e: 100 };
    observers = [];
    vi.stubGlobal("ResizeObserver", class {
      private readonly own: { watched: Set<Element>; changed: () => void };
      constructor(changed: () => void) {
        this.own = { watched: new Set(), changed };
        observers.push(this.own);
      }
      observe(el: Element) { this.own.watched.add(el); }
      unobserve(el: Element) { this.own.watched.delete(el); }
      disconnect() { this.own.watched.clear(); }
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(VIEW);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(() => contentWidth());
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const id = this.dataset.tab;
      return id ? new DOMRect(startOf(id) - row().scrollLeft, 0, widths[id], 26) : new DOMRect(0, 0, VIEW, 30);
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("brings a newly chosen tab into view, clear of the fade, and leaves the row alone while it stays chosen", () => {
    const { rerender } = render(strip("a"));
    expect(row().scrollLeft).toBe(0);
    rerender(strip("d"));
    expect(row().scrollLeft).toBe(400 + FADE - VIEW);
    personScrolls(0);
    rerender(strip("d"));
    expect(row().scrollLeft).toBe(0);
    personScrolls(200);
    rerender(strip("b"));
    expect(row().scrollLeft).toBe(100 - FADE);
  });

  it("keeps the chosen tab in view when a title before it loads or the strip gets narrower", () => {
    render(strip("c"));
    const before = row().scrollLeft;
    titleLoads("a", 180);
    expect(row().scrollLeft).toBe(before + 80);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(VIEW - 50);
    sizesChange(row());
    expect(row().scrollLeft).toBe(before + 130);
  });

  it("does not pull the row back to a tab the person scrolled away, until another is chosen", () => {
    const { rerender } = render(strip("a"));
    personScrolls(200);
    titleLoads("b", 180);
    expect(row().scrollLeft).toBe(200);
    sizesChange(row());
    expect(row().scrollLeft).toBe(200);
    rerender(strip("b"));
    expect(row().scrollLeft).toBe(100 - FADE);
  });

  it("follows the chosen tab again once the person scrolls back to it", () => {
    render(strip("d"));
    personScrolls(0);
    personScrolls(150);
    titleLoads("a", 180);
    expect(row().scrollLeft).toBe(480 + FADE - VIEW);
  });

  it("does not take a title that loads in the same frame as its own scroll for the person scrolling away", () => {
    render(strip("d"));
    widths = { ...widths, a: 180 };
    fireEvent.scroll(row());
    sizesChange(row());
    expect(row().scrollLeft).toBe(480 + FADE - VIEW);
  });

  it("watches tabs that come later", async () => {
    const { rerender } = render(strip("a", ["a", "b"]));
    rerender(strip("c", ["a", "b", "c", "d"]));
    const added = document.querySelector('[data-tab="c"]')!.parentElement!;
    await waitFor(() => expect(observers.some(({ watched }) => watched.has(added))).toBe(true));
    titleLoads("c", 180);
    expect(row().scrollLeft).toBe(380 + FADE - VIEW);
  });

  // jsdom reads no calc() in a mask, so only the fade at the start can be seen here.
  it("fades a cut edge, inside a rule the screen draws on the strip", () => {
    render(strip("a"));
    personScrolls(200);
    expect(row().style.maskImage).toMatch(/^linear-gradient\(to right, transparent, \S.* 16px, /);
    expect(list().style.maskImage).toBe("");
    expect(classes(list())).toContain("border-b");
  });

  it("scrolls sideways with the wheel and shows no scrollbar, so its height never changes", () => {
    render(strip("a"));
    fireEvent.wheel(row(), { deltaY: 60 });
    expect(row().scrollLeft).toBe(60);
    fireEvent.wheel(row(), { deltaY: 2, deltaMode: 1 });
    expect(row().scrollLeft).toBe(92);
    fireEvent.wheel(row(), { deltaX: 40, deltaY: 10 });
    expect(row().scrollLeft).toBe(92);
    expect(classes(row())).toContain("[scrollbar-width:none]");
  });
});

describe("where a chosen tab is shown", () => {
  it("shows the start of a tab too wide for the row", () => {
    const wide = { start: 300, end: 520, width: 200 };
    expect(offsetToShow(wide, 0)).toBe(284);
    expect(isInView(wide, 284)).toBe(true);
    expect(isInView(wide, 0)).toBe(false);
  });

  it("counts a tab cut by either edge as out of view", () => {
    const tab = { start: 100, end: 200, width: 300 };
    expect(isInView(tab, 0)).toBe(true);
    expect(isInView(tab, 100)).toBe(true);
    expect(isInView(tab, 130)).toBe(false);
    expect(isInView({ ...tab, start: 250, end: 350 }, 0)).toBe(false);
  });
});
