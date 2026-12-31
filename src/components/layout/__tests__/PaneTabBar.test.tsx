import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, fireEvent, act, waitFor, within } from "@testing-library/react";
import PaneTabBar from "../PaneTabBar";
import { DragProvider } from "../DragContext";
import type { PaneEdges } from "../LayoutRenderer";
import { useSessionStore, type Session } from "../../../stores/sessionStore";
import { findLeaf, useLayoutStore } from "../../../stores/layoutStore";
import { useShellStore } from "../../../stores/shellStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { useEntryStore } from "../../../stores/entryStore";
import { showContextMenu, type PopupMenuItem } from "../../../utils/contextMenu";
import { useChatSessionTabsStore } from "../../../stores/chatSessionTabsStore";
import { CHAT_SESSION_ID, HOME_SESSION_ID, folderViewSessionId } from "../../../lib/dashboardSessions";
import { useOpenSessionsStore } from "../../../stores/openSessionsStore";
import { InfoCircleIcon, setIconPack } from "@conduit/design-system/icons";

// The real one caches the version per window; these tests change it between renders.
vi.mock("../../../lib/appVersion", () => ({ getAppVersion: async () => window.electron.invoke("app_get_version") }));

vi.mock("../../../utils/contextMenu", () => ({ showContextMenu: vi.fn() }));
vi.mock("../../../stores/chatStore", () => ({ useChatStore: { getState: () => ({ openChat: vi.fn(async () => undefined) }) } }));
vi.mock("../../common/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const PANE = "pane-1";
const menu = vi.mocked(showContextMenu);
const { addSession: realAddSession } = useSessionStore.getState();

const SESSIONS: Session[] = [
  { id: "s-term", type: "local_shell", title: "Terminal", status: "connected" },
  { id: "s-doc", type: "document", title: "Runbook", status: "connecting" },
  { id: "s-web", type: "ssh", title: "web-01", status: "disconnected", error: "connect ECONNREFUSED 127.0.0.1:1", entryId: "e-web" },
  { id: "s-rdp", type: "rdp", title: "DC-01", status: "connected", entryId: "e-rdp", metadata: { reconnecting: true } },
];

type LeftPane = "shown" | "hidden";

function setLeftPane(mode: LeftPane) {
  useShellStore.setState({
    chatsOpen: mode === "shown",
    vaultsOpen: true,
    viewportWidth: 1440,
    vaultWidth: 288,
  });
}

interface SetupOptions {
  active?: string;
  leftPane?: LeftPane;
  rightSlot?: React.ReactNode;
  sessions?: Session[];
  edges?: PaneEdges;
}

function setup({ active = "s-term", leftPane = "hidden", rightSlot, sessions = SESSIONS, edges }: SetupOptions = {}) {
  useSessionStore.setState({ sessions, updateSessionTitle: vi.fn(), closeSession: vi.fn(async () => undefined) });
  useLayoutStore.setState({
    root: { type: "leaf", id: PANE, sessionIds: sessions.map((s) => s.id), activeSessionId: active },
    focusedPaneId: PANE,
  });
  useEntryStore.setState({ entries: [] });
  setLeftPane(leftPane);
  const view = render(<PaneTabBar paneId={PANE} isFocused rightSlot={rightSlot} edges={edges} />);
  const bar = view.container.querySelector("[data-tabbar]") as HTMLElement;
  const tabs = () => [...bar.querySelectorAll<HTMLElement>("[data-cv-tab]")];
  const tab = (id: string) => bar.querySelector<HTMLElement>(`[data-cv-tab="${id}"]`)!;
  return { ...view, bar, tabs, tab };
}

async function openTabMenu(tab: HTMLElement, choice: string | null = null): Promise<PopupMenuItem[]> {
  menu.mockResolvedValueOnce(choice);
  fireEvent.contextMenu(tab);
  await waitFor(() => expect(menu).toHaveBeenCalled());
  return menu.mock.calls[menu.mock.calls.length - 1][2];
}

// Icons are told apart here by the classes Lucide puts on them.
beforeAll(() => setIconPack("lucide"));

beforeEach(() => {
  menu.mockReset();
});

describe("PaneTabBar title bar role", () => {
  it("a pane along the top is part of the title bar; one lower down is not", () => {
    expect(setup({ edges: { top: true, left: false, right: false } }).bar.hasAttribute("data-cv-titlebar")).toBe(true);
  });

  it("a lower pane is not part of the title bar", () => {
    const { bar } = setup({ edges: { top: false, left: true, right: false } });
    expect(bar.hasAttribute("data-cv-titlebar")).toBe(false);
    expect(bar.hasAttribute("data-cv-window-lead")).toBe(false);
  });

  it("the top-left pane leaves room for the window buttons while no side pane is on its left", () => {
    expect(setup({ edges: { top: true, left: true, right: false } }).bar.hasAttribute("data-cv-window-lead")).toBe(true);
  });

  it("an open chat list takes the window buttons instead", () => {
    expect(setup({ edges: { top: true, left: true, right: false }, leftPane: "shown" }).bar.hasAttribute("data-cv-window-lead")).toBe(false);
  });

  it("a pane with no window edge is neither", () => {
    const { bar } = setup();
    expect(bar.hasAttribute("data-cv-titlebar")).toBe(false);
    expect(bar.hasAttribute("data-cv-window-lead")).toBe(false);
  });
});

describe("PaneTabBar drag state", () => {
  it("clears a tab's dragging mark when the drag ends elsewhere", () => {
    const { tab } = setup();
    fireEvent.dragStart(tab("s-doc"), { dataTransfer: { setData: vi.fn(), effectAllowed: "" } });
    expect(tab("s-doc").hasAttribute("data-dragging")).toBe(true);

    act(() => {
      document.dispatchEvent(new CustomEvent("conduit:drag-change", { detail: false }));
    });
    expect(tab("s-doc").hasAttribute("data-dragging")).toBe(false);
  });
});

describe("PaneTabBar strip", () => {
  it("is a cv-tabstrip that keeps data-tabbar", () => {
    const { bar } = setup();
    expect(bar.className).toBe("cv-tabstrip");
  });

  it("puts + and then the right slot in the last cv-tabstrip-slot", () => {
    const { bar } = setup({ rightSlot: <button type="button" title="Show vaults">V</button> });
    const slots = bar.querySelectorAll(".cv-tabstrip-slot");
    const last = slots[slots.length - 1];
    const plus = last.querySelector("[data-cv-new-tab]") as HTMLElement;
    expect(plus.getAttribute("title")).toBe("New local shell");
    expect([...last.children].map((el) => el.getAttribute("title"))).toEqual(["New local shell", "Show vaults"]);
    expect(bar.lastElementChild).toBe(last);
  });

  it("takes a tab from another pane on the empty bar after its last tab", () => {
    const { bar } = setup();
    const moveSessionToPane = vi.spyOn(useLayoutStore.getState(), "moveSessionToPane").mockImplementation(() => {});
    const dataTransfer = { getData: vi.fn(() => "s-elsewhere"), dropEffect: "" };
    fireEvent.drop(bar.querySelector(".cv-tabs-room")!, { dataTransfer });
    expect(moveSessionToPane).toHaveBeenCalledWith("s-elsewhere", PANE);
    moveSessionToPane.mockRestore();
  });

  it("maps a vertical wheel to horizontal scrolling of the tabs row", () => {
    const { bar } = setup();
    const row = bar.querySelector(".cv-tabs") as HTMLElement;
    fireEvent.wheel(row, { deltaY: 40, deltaX: 0 });
    expect(row.scrollLeft).toBe(40);
    fireEvent.wheel(row, { deltaY: 2, deltaX: 0, deltaMode: 1 });
    expect(row.scrollLeft).toBe(72);
    fireEvent.wheel(row, { deltaY: 30, deltaX: 10 });
    expect(row.scrollLeft).toBe(72);
  });

  // Four 128px tabs 4px apart with 4px padding in 300px of room: tabs 4..528, then the end padding.
  function laidOut(row: HTMLElement) {
    (row.closest(".cv-tabs-room") as HTMLElement).getBoundingClientRect = () => ({ left: 0, width: 300 }) as DOMRect;
    row.getBoundingClientRect = () => ({ left: 0 }) as DOMRect;
    [...row.querySelectorAll<HTMLElement>("[data-cv-tab]")].forEach((t, i) => {
      t.getBoundingClientRect = () => ({ left: 4 + i * 132 - row.scrollLeft, right: 132 + i * 132 - row.scrollLeft }) as DOMRect;
    });
    row.style.paddingLeft = "4px";
  }

  it("rests the row with the active tab whole and the tail of the tab before the first whole one showing", () => {
    const { bar } = setup();
    const row = bar.querySelector(".cv-tabs") as HTMLElement;
    laidOut(row);
    const track = row.closest(".cv-tabs-track") as HTMLElement;
    act(() => useLayoutStore.getState().setActiveSessionInPane(PANE, "s-rdp"));
    // DC-01 spans 400..528. The row could end at 232; it rests 24px before Runbook's end instead, and the track ends right after DC-01.
    expect(row.scrollLeft).toBe(240);
    expect(track.style.maxWidth).toBe("calc(100% - 8px)");
    act(() => useLayoutStore.getState().setActiveSessionInPane(PANE, "s-term"));
    expect(row.scrollLeft).toBe(0);
    expect(track.style.maxWidth).toBe("");
  });

  it("gives a cut name the room that is empty after the last tab, and not to the tab that only peeks", () => {
    const { bar, tab } = setup();
    const row = bar.querySelector(".cv-tabs") as HTMLElement;
    laidOut(row);
    for (const id of ["s-term", "s-doc", "s-web", "s-rdp"]) {
      const name = tab(id).querySelector(".cv-tab-label")!;
      vi.spyOn(name, "clientWidth", "get").mockReturnValue(50);
      vi.spyOn(name, "scrollWidth", "get").mockReturnValue(id === "s-web" ? 50 : 70);
    }
    const given = () => ["s-term", "s-doc", "s-web", "s-rdp"].map((id) => tab(id).style.getPropertyValue("--cv-tab-room"));
    expect(given()).toEqual(["", "", "", ""]);
    act(() => useLayoutStore.getState().setActiveSessionInPane(PANE, "s-rdp"));
    // The row rests on Runbook's tail with 8px empty after DC-01, whose name lacks 20. web-01 fits but for what rounding hides.
    expect(row.scrollLeft).toBe(240);
    expect(given()).toEqual(["", "", "1px", "7px"]);
    act(() => useLayoutStore.getState().setActiveSessionInPane(PANE, "s-term"));
    expect(given()).toEqual(["", "", "", ""]);
  });

  it("opens the tab that peeks at the row's start, and brings back the open tab a person scrolled away", () => {
    const { bar, tab } = setup();
    const row = bar.querySelector(".cv-tabs") as HTMLElement;
    laidOut(row);
    act(() => useLayoutStore.getState().setActiveSessionInPane(PANE, "s-rdp"));
    expect(tab("s-doc")).toHaveAttribute("data-cv-tab-peek");
    fireEvent.click(tab("s-doc"));
    expect(tab("s-doc")).toHaveAttribute("data-active");
    expect(row.scrollLeft).toBe(108);

    row.scrollLeft = 240;
    fireEvent.scroll(row);
    expect(tab("s-doc")).toHaveAttribute("data-cv-tab-peek");
    fireEvent.click(tab("s-doc"));
    expect(row.scrollLeft).toBe(108);
  });

  it("makes the tab peeking at the row's start a cue with no close button to hit, and only that tab", () => {
    const { bar } = setup();
    const row = bar.querySelector(".cv-tabs") as HTMLElement;
    laidOut(row);
    const peeks = () => [...row.querySelectorAll<HTMLElement>("[data-cv-tab]")].map((t) => t.hasAttribute("data-cv-tab-peek"));
    act(() => useLayoutStore.getState().setActiveSessionInPane(PANE, "s-rdp"));
    expect(row.scrollLeft).toBe(240);
    expect(peeks().slice(-4)).toEqual([false, true, false, false]);
    row.scrollLeft = 160;
    fireEvent.scroll(row);
    expect(peeks().slice(-4)).toEqual([false, false, false, false]);
    row.scrollLeft = 108;
    fireEvent.scroll(row);
    expect(peeks().slice(-4)).toEqual([true, false, false, false]);
  });

  describe("when sizes change", () => {
    let resize: (el: Element) => void;

    beforeEach(() => {
      const observers = new Set<{ cb: ResizeObserverCallback; watched: Set<Element> }>();
      vi.stubGlobal("ResizeObserver", class {
        readonly watched = new Set<Element>();
        constructor(readonly cb: ResizeObserverCallback) { observers.add(this); }
        observe(el: Element) { this.watched.add(el); }
        unobserve(el: Element) { this.watched.delete(el); }
        disconnect() { this.watched.clear(); }
      });
      resize = (el) => act(() => {
        for (const { cb, watched } of observers) if (watched.has(el)) cb([{ target: el } as unknown as ResizeObserverEntry], {} as ResizeObserver);
      });
    });
    afterEach(() => vi.unstubAllGlobals());

    const partsOf = (bar: HTMLElement) => ({
      room: bar.querySelector(".cv-tabs-room") as HTMLElement,
      track: bar.querySelector(".cv-tabs-track") as HTMLElement,
      row: bar.querySelector(".cv-tabs") as HTMLElement,
    });

    it("settles the row again when its room changes", () => {
      const { bar } = setup({ active: "s-web" });
      const { room, row } = partsOf(bar);
      laidOut(row);
      row.scrollLeft = 49;
      resize(room);
      expect(row.scrollLeft).toBe(108);
    });

    it("leaves a row whose tabs all fit alone, however its own width is rounded", () => {
      const { bar, tabs } = setup({ active: "s-rdp" });
      const { room, track, row } = partsOf(bar);
      room.getBoundingClientRect = () => ({ left: 0, width: 600 }) as DOMRect;
      Object.defineProperty(row, "clientWidth", { configurable: true, value: 371 });
      row.style.paddingLeft = "3px";
      row.getBoundingClientRect = () => ({ left: 0, width: 371.16 }) as DOMRect;
      const ends = [80, 160, 280, 368.16];
      tabs().forEach((t, i) => {
        t.getBoundingClientRect = () => ({ left: i ? ends[i - 1] + 2 : 3, right: ends[i] }) as DOMRect;
      });
      for (let i = 0; i < 2; i++) {
        resize(room);
        expect(track.style.maxWidth).toBe("");
        expect(row.scrollLeft).toBe(0);
      }
    });

    it("settles the row again when a name gets shorter, unless the person scrolled the open tab away", () => {
      const { bar, tab } = setup({ active: "s-rdp" });
      const { room, track, row } = partsOf(bar);
      laidOut(row);
      resize(room);
      expect(track.style.maxWidth).toBe("calc(100% - 8px)");

      row.scrollLeft = 0;
      fireEvent.scroll(row);
      expect(track.style.maxWidth).toBe("");
      resize(tab("s-term"));
      expect(row.scrollLeft).toBe(0);

      row.scrollLeft = 232;
      fireEvent.scroll(row);
      resize(tab("s-term"));
      expect(row.scrollLeft).toBe(240);
    });
  });

  describe("the word on failed tabs", () => {
    let room: number;
    let nameRoom: number;
    let resize: () => void;

    // Names of 60px, whole unless a test gives them less. Tabs of 100px edge to edge and no padding. A word adds 40px to its tab while the row says the words show.
    beforeEach(() => {
      room = 0;
      nameRoom = 60;
      const observers = new Set<ResizeObserverCallback>();
      vi.stubGlobal("ResizeObserver", class {
        constructor(private readonly cb: ResizeObserverCallback) { observers.add(cb); }
        observe() {}
        unobserve() {}
        disconnect() { observers.delete(this.cb); }
      });
      resize = () => act(() => {
        const roomEl = document.querySelector(".cv-tabs-room")!;
        for (const cb of observers) cb([{ target: roomEl } as unknown as ResizeObserverEntry], {} as ResizeObserver);
      });
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        if (this.matches(".cv-tabs-room")) return new DOMRect(0, 0, room, 40);
        if (this.matches(".cv-tab-label")) return new DOMRect(0, 0, nameRoom, 16);
        if (this.matches(".cv-tab-label > span")) return new DOMRect(0, 0, 60, 16);
        if (this.matches(".cv-tab-failed > span")) return new DOMRect(0, 0, 40, 16);
        if (!this.matches("[data-cv-tab]")) return new DOMRect();
        const row = this.parentElement!;
        const widthOf = (t: Element) => (row.hasAttribute("data-cv-failed-words") && t.querySelector(".cv-tab-failed") ? 140 : 100);
        const before = [...row.children].slice(0, [...row.children].indexOf(this));
        return new DOMRect(before.reduce((sum, t) => sum + widthOf(t), 0) - row.scrollLeft, 0, widthOf(this), 28);
      });
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    const at = (width: number) => {
      room = width;
      resize();
    };
    const wordsShow = (bar: HTMLElement) => bar.querySelector(".cv-tabs")!.hasAttribute("data-cv-failed-words");

    it("shows only while the whole row has room for it, and screen readers hear it once either way", () => {
      const { bar, tab } = setup();
      const seen = [600, 440, 439, 300, 439, 440].map((width) => {
        at(width);
        expect(tab("s-web").textContent).toBe("web-01Failed");
        return wordsShow(bar);
      });
      expect(seen).toEqual([true, true, false, false, false, true]);
    });

    it("needs room for every failed tab, and is looked at again when one more fails, though nothing changed size", () => {
      const { bar } = setup();
      at(479);
      expect(wordsShow(bar)).toBe(true);
      act(() => useSessionStore.getState().updateSessionStatus("s-term", "disconnected", "read ECONNRESET"));
      expect(wordsShow(bar)).toBe(false);
      at(480);
      expect(wordsShow(bar)).toBe(true);
    });

    it("stays away while a name is cut, though the tabs themselves would leave it room", () => {
      const { bar } = setup();
      nameRoom = 30;
      at(440);
      expect(wordsShow(bar)).toBe(false);
      nameRoom = 60;
      at(440);
      expect(wordsShow(bar)).toBe(true);
    });

    it("leaves a row with no failed tab unmarked", () => {
      const { bar } = setup({ sessions: SESSIONS.filter((s) => s.id !== "s-web") });
      at(1000);
      expect(wordsShow(bar)).toBe(false);
    });
  });

  it("brings a tab whose close button gets the keyboard clear of the fades", () => {
    const { bar, tab } = setup();
    const row = bar.querySelector(".cv-tabs") as HTMLElement;
    laidOut(row);
    const close = tab("s-web").querySelector(".cv-tab-close") as HTMLElement;
    const byKeyboard = vi.spyOn(close, "matches").mockReturnValue(false);
    fireEvent.focusIn(close);
    expect(row.scrollLeft).toBe(0);
    byKeyboard.mockReturnValue(true);
    fireEvent.focusIn(close);
    expect(row.scrollLeft).toBe(396 + 16 - 300);
  });

  it("shows where a tab from another pane lands: after the last one", () => {
    useSessionStore.setState({ sessions: SESSIONS });
    const leaf = (id: string, sessionIds: string[]) => ({ type: "leaf" as const, id, sessionIds, activeSessionId: sessionIds[0] });
    useLayoutStore.setState({
      root: { type: "branch", id: "b", direction: "horizontal", sizes: [50, 50], children: [leaf(PANE, ["s-term"]), leaf("pane-2", ["s-doc", "s-web"])] },
      focusedPaneId: PANE,
    });
    const { container } = render(<DragProvider><PaneTabBar paneId={PANE} isFocused /><PaneTabBar paneId="pane-2" isFocused={false} /></DragProvider>);
    const [here, there] = [...container.querySelectorAll<HTMLElement>("[data-tabbar]")];
    const tabIn = (bar: HTMLElement, id: string) => bar.querySelector<HTMLElement>(`[data-cv-tab="${id}"]`)!;
    const marked = (bar: HTMLElement) => bar.querySelector("[data-drop-end]") !== null;
    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };

    fireEvent.dragStart(tabIn(here, "s-term"), { dataTransfer });
    fireEvent.dragOver(tabIn(there, "s-doc"), { dataTransfer });
    expect(marked(there)).toBe(true);
    expect(there.querySelector("[data-drop-target]")).toBeNull();
    fireEvent.dragLeave(tabIn(there, "s-doc"), { dataTransfer });
    expect(marked(there)).toBe(false);

    fireEvent.dragOver(here.querySelector(".cv-tabs-room")!, { dataTransfer });
    expect(marked(here)).toBe(false);
    fireEvent.dragOver(there.querySelector(".cv-tabs-room")!, { dataTransfer });
    fireEvent.dragEnd(tabIn(here, "s-term"), { dataTransfer });
    expect(marked(there)).toBe(false);
  });
});

describe("PaneTabBar plate", () => {
  // Tabs 100px wide, side by side; each tab's plate is as wide as the tab.
  function laidOut(bar: HTMLElement) {
    [...bar.querySelectorAll<HTMLElement>("[data-cv-tab]")].forEach((t, i) => {
      const place = () => ({ left: i * 100, right: i * 100 + 100, width: 100 }) as DOMRect;
      t.getBoundingClientRect = place;
      t.querySelector<HTMLElement>(".cv-tab-fill")!.getBoundingClientRect = place;
    });
  }
  const sliding = (bar: HTMLElement) => [...bar.querySelectorAll<HTMLElement>("[data-cv-tab-slide]")].map((t) => t.dataset.cvTab);
  const open = (id: string) => act(() => useLayoutStore.getState().setActiveSessionInPane(PANE, id));

  it("comes from the tab that was open to the one that opens", () => {
    const { bar, tab } = setup();
    laidOut(bar);
    expect(sliding(bar)).toEqual([]);
    open("s-web");
    expect(sliding(bar)).toEqual(["s-web"]);
    expect(tab("s-web").querySelector<HTMLElement>(".cv-tab-fill")!.style.getPropertyValue("--cv-slide-x")).toBe("-200px");
    open("s-doc");
    expect(sliding(bar)).toEqual(["s-doc"]);
  });

  it("does not slide when a tab opens, closes or moves", () => {
    const { bar } = setup();
    const layout = () => useLayoutStore.getState();
    laidOut(bar);
    act(() => useLayoutStore.setState({ root: { type: "leaf", id: PANE, sessionIds: ["s-term", "s-doc", "s-web"], activeSessionId: "s-term" } }));
    laidOut(bar);
    expect(sliding(bar)).toEqual([]);
    act(() => useLayoutStore.setState({ root: { type: "leaf", id: PANE, sessionIds: ["s-term", "s-doc", "s-web", "s-rdp"], activeSessionId: "s-rdp" } }));
    laidOut(bar);
    expect(sliding(bar)).toEqual([]);
    act(() => layout().reorderSessionInPane(PANE, 0, 2));
    expect(sliding(bar)).toEqual([]);
  });

  it("is only on the front pane's strip while there are several panes", () => {
    const { bar, rerender } = setup();
    expect(bar).not.toHaveAttribute("data-cv-pane-behind");
    act(() => useLayoutStore.getState().splitPane(PANE, "horizontal", "s-rdp"));
    rerender(<PaneTabBar paneId={PANE} isFocused={false} />);
    expect(bar).toHaveAttribute("data-cv-pane-behind");
    rerender(<PaneTabBar paneId={PANE} isFocused />);
    expect(bar).not.toHaveAttribute("data-cv-pane-behind");
  });
});

describe("PaneTabBar tabs", () => {
  it("marks only the active tab with data-active", () => {
    const { tabs } = setup({ active: "s-doc" });
    expect(tabs().filter((t) => t.hasAttribute("data-active")).map((t) => t.dataset.cvTab)).toEqual(["s-doc"]);
    expect(tabs().every((t) => t.classList.contains("cv-tab"))).toBe(true);
  });

  it("gives every tab a label, its icon, dot and a visible close button in that order", () => {
    const { tabs } = setup();
    for (const t of tabs()) {
      const title = SESSIONS.find((s) => s.id === t.dataset.cvTab)!.title;
      const kids = [...t.children];
      expect(kids[0].className).toBe("cv-tab-fill");
      expect(kids[2].className).toBe("cv-tab-label");
      expect(kids[2].textContent).toBe(title);
      const close = t.querySelector(".cv-tab-close") as HTMLElement;
      expect(kids[kids.length - 1]).toBe(close);
      expect(close.getAttribute("aria-label")).toBe(`Close ${title}`);
      expect(close.className).not.toMatch(/opacity-0|invisible|hidden|group-hover/);
      expect(close.className).not.toMatch(/text-ink/);
      expect(t.querySelectorAll(".cv-tab-label")).toHaveLength(1);
    }
  });

  it("draws a dot for every status with today's tooltips", () => {
    const { tab } = setup();
    const dot = (id: string) => tab(id).children[3] as HTMLElement;
    expect(dot("s-term").getAttribute("title")).toBe("Connected");
    expect(dot("s-term").className).toContain("text-(--c-state-connected)");
    expect(dot("s-doc").getAttribute("title")).toBe("Connecting...");
    expect(dot("s-doc").className).toContain("text-(--c-state-connecting)");
    expect(dot("s-doc").className).toContain("animate-pulse");
    expect(dot("s-doc").className).toContain("motion-reduce:animate-none");
    expect(dot("s-web").getAttribute("title")).toBe("Disconnected: connect ECONNREFUSED 127.0.0.1:1");
    expect(dot("s-web").className).toContain("text-(--c-state-error)");
    expect(dot("s-rdp").getAttribute("title")).toBe("Reconnecting...");
    for (const id of ["s-term", "s-doc", "s-web", "s-rdp"]) expect(dot(id).querySelector("svg")).not.toBeNull();
  });

  it("says Failed in words beside the red mark, once, and on no other tab", () => {
    const { tab } = setup();
    const failed = tab("s-web");
    const word = within(failed).getByText("Failed");
    expect(failed.textContent).toBe("web-01Failed");
    expect(word.closest("[aria-hidden]")).toBeNull();
    expect(word.parentElement!.previousElementSibling).toBe(failed.querySelector('[data-cv-state="disconnected"]'));
    expect(word.parentElement!.nextElementSibling).toBe(within(failed).getByRole("button", { name: "Close web-01" }));
    for (const id of ["s-term", "s-doc", "s-rdp"]) expect(tab(id)).not.toHaveTextContent("Failed");
  });

  it("follows the session: Failed comes when it drops and goes when it is tried again", () => {
    const { tab } = setup();
    act(() => useSessionStore.getState().updateSessionStatus("s-term", "disconnected", "read ECONNRESET"));
    expect(within(tab("s-term")).getByText("Failed")).toBeInTheDocument();
    act(() => useSessionStore.getState().updateSessionStatus("s-term", "connecting"));
    expect(tab("s-term")).not.toHaveTextContent("Failed");
  });

  it("does not call a command that ran to its end, or a session being reconnected, failed", () => {
    const { tab } = setup({
      sessions: [
        { id: "s-ran", type: "command", title: "uptime", status: "disconnected" },
        { id: "s-broke", type: "command", title: "backup", status: "disconnected", error: "spawn ENOENT" },
        { id: "s-again", type: "ssh", title: "db-01", status: "disconnected", metadata: { reconnecting: true } },
      ],
    });
    expect(tab("s-ran")).not.toHaveTextContent("Failed");
    expect(tab("s-broke")).toHaveTextContent("Failed");
    expect(tab("s-again")).not.toHaveTextContent("Failed");
  });

  it("tells a disconnected tab from a connected one by its shape as well as its colour", () => {
    const { tab } = setup();
    const mark = (id: string) => tab(id).children[3] as HTMLElement;
    expect(mark("s-web").getAttribute("data-cv-state")).toBe("disconnected");
    expect(mark("s-term").getAttribute("data-cv-state")).toBe("connected");
    expect(mark("s-web").innerHTML).not.toBe(mark("s-term").innerHTML);
  });

  it("draws no dot on Home, folder view and entry info tabs, but keeps their close button", () => {
    const pages: Session[] = [
      { id: HOME_SESSION_ID, type: "dashboard", title: "Home", status: "connected" },
      { id: folderViewSessionId("f1"), type: "dashboard", title: "Production", status: "connected", metadata: { folderId: "f1" } },
      { id: "dashboard::e1", type: "dashboard", title: "web-01", status: "connected", entryId: "e1" },
      SESSIONS[0],
    ];
    const { tab } = setup({ sessions: pages, active: HOME_SESSION_ID });
    for (const s of pages.slice(0, 3)) expect(tab(s.id).querySelector('[title="Connected"]')).toBeNull();
    expect(tab(folderViewSessionId("f1")).querySelector(".cv-tab-close")).not.toBeNull();
    expect(tab("dashboard::e1").querySelector(".cv-tab-close")).not.toBeNull();
    expect(tab("s-term").querySelector('[title="Connected"]')).not.toBeNull();
  });

  it("closes a tab from its close button without selecting it", () => {
    const { tab } = setup();
    fireEvent.click(tab("s-web").querySelector(".cv-tab-close")!);
    expect(useSessionStore.getState().closeSession).toHaveBeenCalledWith("s-web");
    expect(tab("s-web").hasAttribute("data-active")).toBe(false);
  });

  it("marks the drop position with data-drop-target and adds no width", () => {
    const { tab } = setup();
    const before = tab("s-web").className;
    const dataTransfer = { setData: vi.fn(), getData: vi.fn(() => ""), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(tab("s-term"), { dataTransfer });
    fireEvent.dragOver(tab("s-web"), { dataTransfer });
    expect(tab("s-web").hasAttribute("data-drop-target")).toBe(true);
    expect(tab("s-web").className).toBe(before);
    expect(tab("s-term").hasAttribute("data-dragging")).toBe(true);

    const css = readFileSync(resolve(__dirname, "../../../styles/components/tabs.css"), "utf8");
    const rule = css.slice(css.indexOf(".cv-tab[data-drop-target]::before"));
    expect(rule.slice(0, rule.indexOf("}"))).toContain("position: absolute");
  });
});

describe("PaneTabBar Show chats", () => {
  const TOP_LEFT_EDGES: PaneEdges = { top: true, left: true, right: false };

  it("is absent while a side pane is on the left", () => {
    const { bar } = setup({ leftPane: "shown", edges: TOP_LEFT_EDGES });
    expect(bar.querySelector("[data-cv-show-chats]")).toBeNull();
    expect(bar.querySelectorAll(".cv-tabstrip-slot")).toHaveLength(1);
  });

  it("shows the chat list from the first slot of the top-left pane", () => {
    const toggleChats = vi.fn();
    useShellStore.setState({ toggleChats });
    const { bar } = setup({ leftPane: "hidden", edges: TOP_LEFT_EDGES });
    const show = bar.querySelector("[data-cv-show-chats]") as HTMLElement;
    expect(bar.querySelector(".cv-tabstrip-slot")!.contains(show)).toBe(true);
    expect(show.getAttribute("title")).toBe("Show chats");
    expect(show.querySelector("svg")!.getAttribute("class")).toContain("lucide-panel-left-open");
    fireEvent.click(show);
    expect(toggleChats).toHaveBeenCalledTimes(1);
  });

  it("stays off the other panes", () => {
    expect(setup({ leftPane: "hidden", edges: { top: true, left: false, right: false } }).bar.querySelector("[data-cv-show-chats]")).toBeNull();
    expect(setup({ leftPane: "hidden", edges: { top: false, left: true, right: false } }).bar.querySelector("[data-cv-show-chats]")).toBeNull();
  });
});

describe("PaneTabBar rename", () => {
  it("renames from the tab menu: Enter commits, Escape cancels, blur commits", async () => {
    const { tab } = setup();
    await openTabMenu(tab("s-term"), "rename");
    const input = await waitFor(() => tab("s-term").querySelector("input.cv-tab-rename") as HTMLInputElement);
    expect(document.activeElement).toBe(input);
    expect(tab("s-term").getAttribute("draggable")).toBe("false");
    expect(tab("s-term")).toHaveAttribute("data-cv-renaming");
    fireEvent.change(input, { target: { value: "Build" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(useSessionStore.getState().updateSessionTitle).toHaveBeenCalledWith("s-term", "Build");
    expect(tab("s-term").querySelector("input")).toBeNull();

    await openTabMenu(tab("s-term"), "rename");
    const again = await waitFor(() => tab("s-term").querySelector("input.cv-tab-rename") as HTMLInputElement);
    fireEvent.change(again, { target: { value: "Ignored" } });
    fireEvent.keyDown(again, { key: "Escape" });
    expect(useSessionStore.getState().updateSessionTitle).toHaveBeenCalledTimes(1);
    expect(tab("s-term").querySelector(".cv-tab-label")!.textContent).toBe("Terminal");

    await openTabMenu(tab("s-term"), "rename");
    const third = await waitFor(() => tab("s-term").querySelector("input.cv-tab-rename") as HTMLInputElement);
    fireEvent.change(third, { target: { value: "Blurred" } });
    fireEvent.blur(third);
    expect(useSessionStore.getState().updateSessionTitle).toHaveBeenLastCalledWith("s-term", "Blurred");
  });
});

describe("PaneTabBar with a second vault in front", () => {
  const LAB = { id: "e-lab", name: "db-01", entry_type: "ssh", icon: null, color: null, credential_type: null, username: "postgres", credential_id: null };
  const TAB: Session = { id: "s-lab", type: "ssh", title: "db-01", status: "connected", entryId: "e-lab", vaultId: "lab" };

  function behind() {
    const view = setup({ sessions: [TAB], active: "s-lab" });
    act(() => {
      useVaultStore.setState({ activeVaultId: "work" });
      useEntryStore.setState({ shownVaultId: "work", byVault: { lab: { entries: [LAB as never], hiddenEntries: [], folders: [] } } });
    });
    return view;
  }

  afterEach(() => {
    useVaultStore.setState({ activeVaultId: null });
    useEntryStore.setState({ shownVaultId: null, byVault: {} });
  });

  it("keeps the type's color on the tab of an entry in the other vault", () => {
    const { tab } = behind();
    expect(tab("s-lab").querySelector("svg.text-entry-ssh")).not.toBeNull();
  });

  it("does not take an entry of the same id in the vault in front for it", () => {
    const { tab } = behind();
    act(() => useEntryStore.setState({ entries: [{ ...LAB, entry_type: "rdp" } as never] }));
    expect(tab("s-lab").querySelector("svg.text-entry-ssh")).not.toBeNull();
    expect(tab("s-lab").querySelector("svg.text-entry-rdp")).toBeNull();
  });

  it("offers its user name too, and brings its vault to front to show its info", async () => {
    const activateVault = vi.fn(async (id: string) => {
      useVaultStore.setState({ activeVaultId: id });
      useEntryStore.setState({ entries: [LAB as never], shownVaultId: id, byVault: {} });
    });
    const addSession = vi.fn();
    const { tab } = behind();
    useVaultStore.setState({ activateVault } as never);
    useSessionStore.setState({ addSession });
    const items = await openTabMenu(tab("s-lab"), "view_info");
    expect(items.map((i) => i.id)).toContain("copy_username");
    await waitFor(() => expect(addSession).toHaveBeenCalledWith(expect.objectContaining({ entryId: "e-lab", title: "db-01" })));
    expect(activateVault).toHaveBeenCalledWith("lab");
  });
});

describe("PaneTabBar menus", () => {
  it("passes semantic icons in the tab menu, with its own glyph for each split", async () => {
    const { tab } = setup();
    useEntryStore.setState({ entries: [{ id: "e-rdp", username: "admin", credential_id: null } as never] });
    useSessionStore.setState({ sessions: SESSIONS.map((s) => (s.id === "s-rdp" ? { ...s, metadata: {} } : s)) });
    const items = await openTabMenu(tab("s-rdp"));
    const icons = Object.fromEntries(items.filter((i) => !i.type).map((i) => [i.id, i.icon]));
    expect(icons).toEqual({
      rename: "textCursor",
      reconnect: "refresh",
      view_info: "infoCircle",
      send_cad: "keyboard",
      copy_username: "user",
      copy_password: "key",
      split_right: "splitHorizontal",
      split_down: "splitVertical",
      close: "close",
    });
    expect(items.map((i) => i.id)).toEqual([
      "rename", "reconnect", "view_info", "send_cad", "sep1", "copy_username", "copy_password",
      "sep2", "split_right", "split_down", "sep3", "close",
    ]);
  });

  it("offers no Reconnect while a tab's connect is still going, and offers it again once it is over", async () => {
    let answer!: (id: string) => void;
    vi.stubGlobal("electron", {
      invoke: async (channel: string) => (channel === "ssh_session_create" ? new Promise((resolve) => (answer = resolve)) : null),
      on: () => () => undefined,
    });
    useSessionStore.setState({ addSession: realAddSession });
    const { container } = setup({ sessions: [], active: "" });
    const tab = (id: string) => container.querySelector<HTMLElement>(`[data-cv-tab="${id}"]`)!;
    let opening!: Promise<void>;
    act(() => {
      useEntryStore.setState({ entries: [{ id: "e-new", name: "nas-01", entry_type: "ssh", config: {} } as never] });
      opening = useEntryStore.getState().openEntry("e-new");
    });
    await waitFor(() => expect(answer).toBeDefined());
    const pendingId = useSessionStore.getState().sessions[0].id;
    await waitFor(() => expect(tab(pendingId)).not.toBeNull());

    expect((await openTabMenu(tab(pendingId))).map((i) => i.id)).not.toContain("reconnect");

    await act(async () => {
      answer("new-1");
      await opening;
    });
    menu.mockClear();
    expect((await openTabMenu(tab("new-1"))).map((i) => i.id)).toContain("reconnect");
    vi.unstubAllGlobals();
  });

  it("says Reconnecting in the menu while a reconnect's connect is under way", async () => {
    vi.stubGlobal("electron", {
      invoke: async (channel: string) => (channel === "ssh_session_create" ? new Promise(() => undefined) : null),
      on: () => () => undefined,
    });
    const { tab } = setup();
    act(() => {
      useEntryStore.setState({ entries: [{ id: "e-web", name: "web-01", entry_type: "ssh", config: {} } as never] });
      void useEntryStore.getState().reconnectSession("s-web");
    });
    await waitFor(() => expect(useSessionStore.getState().sessions.find((s) => s.id === "s-web")?.status).toBe("connecting"));
    await act(async () => undefined);

    expect((await openTabMenu(tab("s-web"))).find((i) => i.id === "reconnect")?.label).toBe("Reconnecting...");
    vi.unstubAllGlobals();
  });

  it("offers Move back to chat only on a chat's session popped out to a tab, and moves it back", async () => {
    const { tab } = setup();
    useOpenSessionsStore.setState({
      sessions: [{ sessionId: "s-term", name: "Terminal", connectionType: "local_shell", vault: null, entryId: null, openedBy: { kind: "chat", chatId: "chat-1", name: "Patch" }, takenOver: false }],
    });
    expect((await openTabMenu(tab("s-web"))).map((i) => i.id)).not.toContain("back_to_chat");
    const items = await openTabMenu(tab("s-term"), "back_to_chat");
    expect(items.find((i) => i.id === "back_to_chat")).toMatchObject({ label: "Move back to chat", icon: "message" });
    await waitFor(() => expect(useSessionStore.getState().sessions.find((s) => s.id === "s-term")?.chatId).toBe("chat-1"));
    expect(useChatSessionTabsStore.getState().shownByChat["chat-1"]).toBe("s-term");
    useOpenSessionsStore.setState({ sessions: [] });
  });

  it("keeps the + popup's items with semantic icons, anchored to the right edge of +, and offers no agent folders", async () => {
    const { bar } = setup();
    menu.mockResolvedValueOnce(null);
    fireEvent.click(bar.querySelector("[data-cv-new-tab]")!);
    await waitFor(() => expect(menu).toHaveBeenCalled());
    const [, , items, opts] = menu.mock.calls[0];
    expect(opts).toEqual({ anchorRight: true });
    expect(items.filter((i) => !i.type).map((i) => [i.id, i.icon])).toEqual([
      ["quick_connect", "link"],
      ["home", "home"],
      ["browse", "folder"],
    ]);
    expect(items.map((i) => i.label)).not.toContain("Agent Directory");
  });
});

const HOME: Session = { id: HOME_SESSION_ID, type: "dashboard", title: "Home", status: "connected" };
const WITH_HOME = [HOME, ...SESSIONS];

describe("PaneTabBar Home tab", () => {
  it("shows the house icon and label with no dot and no close button", () => {
    const { tab } = setup({ sessions: WITH_HOME, active: HOME_SESSION_ID });
    const home = tab(HOME_SESSION_ID);
    expect(home.hasAttribute("data-cv-home-tab")).toBe(true);
    expect(home.getAttribute("data-cv-home-tab")).toBe("");
    expect([...home.children].map((c) => c.className)).toEqual(["cv-tab-fill", "flex", "cv-tab-label"]);
    expect(home.querySelector(".cv-tab-label")!.textContent).toBe("Home");
    expect(home.querySelector("svg")!.getAttribute("class")).not.toContain("text-link");
    expect(home.querySelector(".cv-tab-close")).toBeNull();
    expect(tab("s-term").hasAttribute("data-cv-home-tab")).toBe(false);
  });

  it("names the shortcut in its tooltip for this platform", () => {
    const { tab } = setup({ sessions: WITH_HOME });
    const isMac = navigator.platform.toUpperCase().includes("MAC");
    expect(tab(HOME_SESSION_ID).getAttribute("title")).toBe(isMac ? "Home (Cmd+Shift+H)" : "Home (Ctrl+Shift+H)");
    expect(tab("s-term").hasAttribute("title")).toBe(false);
  });

  it("is not draggable while other tabs are", () => {
    const { tab } = setup({ sessions: WITH_HOME });
    expect(tab(HOME_SESSION_ID).getAttribute("draggable")).toBe("false");
    expect(tab("s-term").getAttribute("draggable")).toBe("true");
  });

  it("shows no menu on right-click and blocks the browser menu", () => {
    const { tab } = setup({ sessions: WITH_HOME });
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    tab(HOME_SESSION_ID).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(menu).not.toHaveBeenCalled();
  });

  it("still selects Home on click", () => {
    const { tab } = setup({ sessions: WITH_HOME });
    fireEvent.click(tab(HOME_SESSION_ID));
    expect(tab(HOME_SESSION_ID).hasAttribute("data-active")).toBe(true);
  });

  it("lands a tab dropped on Home right after it and marks that slot", () => {
    const { tab } = setup({ sessions: WITH_HOME });
    const dataTransfer = { setData: vi.fn(), getData: vi.fn(() => "s-rdp"), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(tab("s-rdp"), { dataTransfer });
    fireEvent.dragOver(tab(HOME_SESSION_ID), { dataTransfer });
    expect(tab(HOME_SESSION_ID).hasAttribute("data-drop-target")).toBe(false);
    expect(tab("s-term").hasAttribute("data-drop-target")).toBe(true);
    fireEvent.drop(tab(HOME_SESSION_ID), { dataTransfer });
    expect(findLeaf(useLayoutStore.getState().root, PANE)?.sessionIds).toEqual([HOME_SESSION_ID, "s-rdp", "s-term", "s-doc", "s-web"]);
  });
});

const CHAT: Session = { id: CHAT_SESSION_ID, type: "chat", title: "Chat", status: "connected" };
const WITH_CHAT = [HOME, CHAT, ...SESSIONS];

describe("PaneTabBar chat tab", () => {
  it("follows Home with the chat icon and label, no dot and no close button", () => {
    const { tab, tabs } = setup({ sessions: WITH_CHAT, active: CHAT_SESSION_ID });
    const chat = tab(CHAT_SESSION_ID);
    expect(tabs()[1]).toBe(chat);
    expect(chat.getAttribute("data-cv-chat-tab")).toBe("");
    expect([...chat.children].map((c) => c.className)).toEqual(["cv-tab-fill", "flex", "cv-tab-label"]);
    expect(chat.querySelector(".cv-tab-label")!.textContent).toBe("Chat");
    expect(chat.querySelector(".cv-tab-close")).toBeNull();
    expect(tab("s-term").hasAttribute("data-cv-chat-tab")).toBe(false);
  });

  it("is not draggable and shows no menu on right-click", () => {
    const { tab } = setup({ sessions: WITH_CHAT });
    expect(tab(CHAT_SESSION_ID).getAttribute("draggable")).toBe("false");
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    tab(CHAT_SESSION_ID).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(menu).not.toHaveBeenCalled();
  });

  it("draws Home first, then the chat, then the session tabs", () => {
    const { tabs } = setup({ sessions: WITH_CHAT });
    expect(tabs().map((t) => t.getAttribute("data-cv-tab"))).toEqual([HOME_SESSION_ID, CHAT_SESSION_ID, "s-term", "s-doc", "s-web", "s-rdp"]);
  });

  it("lands a tab dropped on Home or the chat after both", () => {
    const { tab } = setup({ sessions: WITH_CHAT });
    const dataTransfer = { setData: vi.fn(), getData: vi.fn(() => "s-rdp"), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(tab("s-rdp"), { dataTransfer });
    fireEvent.dragOver(tab(CHAT_SESSION_ID), { dataTransfer });
    expect(tab("s-term").hasAttribute("data-drop-target")).toBe(true);
    fireEvent.drop(tab(CHAT_SESSION_ID), { dataTransfer });
    expect(findLeaf(useLayoutStore.getState().root, PANE)?.sessionIds).toEqual([HOME_SESSION_ID, CHAT_SESSION_ID, "s-rdp", "s-term", "s-doc", "s-web"]);
  });
});

describe("PaneTabBar agent mark", () => {
  afterEach(() => useOpenSessionsStore.setState({ sessions: [] }));

  it("marks only the tabs of sessions an external agent opened, naming the agent as self-declared", () => {
    useOpenSessionsStore.setState({
      sessions: [
        { sessionId: "s-rdp", name: "DC-01", connectionType: "rdp", vault: null, entryId: "e-rdp", openedBy: { kind: "external_agent", name: "Claude Code" }, takenOver: false },
        { sessionId: "s-term", name: "Local Shell", connectionType: "local_shell", vault: null, entryId: null, openedBy: { kind: "manual" }, takenOver: false },
      ],
    });
    const { tab } = setup({ sessions: WITH_CHAT });
    const mark = tab("s-rdp").querySelector<HTMLElement>("[data-cv-agent-mark]");
    expect(mark).not.toBeNull();
    expect(mark!.getAttribute("title")).toBe("Opened by Claude Code (self-declared)");
    expect(tab("s-term").querySelector("[data-cv-agent-mark]")).toBeNull();
    expect(tab("s-web").querySelector("[data-cv-agent-mark]")).toBeNull();
    // The mark's own width comes on top of the room for the name.
    expect(tab("s-rdp")).toHaveAttribute("data-cv-marked");
    expect(tab("s-term")).not.toHaveAttribute("data-cv-marked");
  });
});

describe("PaneTabBar folder view tab", () => {
  it("shows the folder icon in the folder's color", () => {
    useEntryStore.setState({ folders: [{ id: "f1", name: "Production", icon: null, color: "#ff0000" }] as never });
    const folderTab: Session = {
      id: folderViewSessionId("f1"),
      type: "dashboard",
      title: "Production",
      status: "connected",
      metadata: { folderId: "f1" },
    };
    const { tab } = setup({ sessions: [folderTab], active: folderTab.id });
    const icon = tab(folderTab.id).querySelector("svg")!;
    expect(icon.getAttribute("class")).toContain("lucide-folder");
    expect(icon.getAttribute("class")).not.toContain("text-link");
    expect(icon.getAttribute("style")).toContain("color: rgb(255, 0, 0)");
    expect(tab(folderTab.id).querySelector(".cv-tab-close")).not.toBeNull();
  });
});

describe("PaneTabBar entry info tab", () => {
  it("carries the info glyph, apart from the entry's own session tab", () => {
    useEntryStore.setState({ entries: [{ id: "e-web", name: "web-01", entry_type: "ssh" }] as never });
    const info: Session = { id: "dashboard::e-web", type: "dashboard", title: "web-01", status: "connected", entryId: "e-web" };
    const { tab } = setup({ sessions: [SESSIONS[2], info], active: info.id });
    const glyph = render(<InfoCircleIcon size={16} />).container.querySelector("svg")!.getAttribute("class");
    expect(tab(info.id).querySelector("svg")!.getAttribute("class")).toBe(glyph);
    expect(tab("s-web").querySelector("svg")!.getAttribute("class")).not.toBe(glyph);
  });
});

describe("PaneTabBar and the Beta pill", () => {
  const TOP_LEFT: PaneEdges = { top: true, left: true, right: false };
  let saved: typeof window.electron;

  beforeEach(() => {
    saved = window.electron;
    window.electron = {
      ...saved,
      invoke: vi.fn(async (channel: string) => (channel === "app_get_version" ? "0.19.0-beta.1" : null)),
    } as typeof window.electron;
  });

  afterEach(() => {
    window.electron = saved;
  });

  const pill = (bar: HTMLElement) => [...bar.querySelectorAll("button")].find((b) => b.textContent === "Beta");

  it("stays out of the tab strip on a beta build: Beta shows in About and Updates only", async () => {
    const { bar } = setup({ leftPane: "hidden", edges: TOP_LEFT });
    await act(async () => {});
    expect(bar.querySelector("[data-cv-show-chats]")).not.toBeNull();
    expect(pill(bar)).toBeUndefined();
  });

  it("stays hidden on a regular release", async () => {
    window.electron = { ...saved, invoke: vi.fn(async () => "0.19.0") } as typeof window.electron;
    const { bar } = setup({ leftPane: "hidden", edges: TOP_LEFT });
    await act(async () => {});
    expect(pill(bar)).toBeUndefined();
  });
});
