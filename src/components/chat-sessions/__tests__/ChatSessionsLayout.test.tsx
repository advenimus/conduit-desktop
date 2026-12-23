/** The Chat tab: the chat with its own sessions as sub-tabs beside it; only the shown one may go live. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async (_channel: string, _args?: unknown) => null));
vi.mock("../../../lib/electron", () => ({ invoke, listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));
vi.mock("../../layout/SessionView", () => ({
  default: ({ session, isActive }: { session: { id: string }; isActive: boolean }) => (
    <div data-stub-session={session.id} data-live={isActive ? "" : undefined} />
  ),
}));

import ChatSessionsLayout from "../ChatSessionsLayout";
import { useSessionStore, type Session } from "../../../stores/sessionStore";
import { getAllLeaves, useLayoutStore } from "../../../stores/layoutStore";
import { useChatSessionTabsStore } from "../../../stores/chatSessionTabsStore";

const sub = (id: string, chatId: string, title = id): Session => ({ id, type: "ssh", title, status: "connected", chatId });

const WIDE = 1200;
const NARROW = 600;
/** What the browser gives a box behind another tab. */
const HIDDEN = 0;
let width = WIDE;
const realGetRect = HTMLElement.prototype.getBoundingClientRect;
const boxWatchers = new Set<() => void>();

beforeEach(() => {
  invoke.mockClear();
  width = WIDE;
  boxWatchers.clear();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly report: () => void) {}
    observe() { boxWatchers.add(this.report); }
    disconnect() { boxWatchers.delete(this.report); }
  });
  HTMLElement.prototype.getBoundingClientRect = function () {
    return { width, height: 600, left: 0, top: 0, right: width, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  };
  useSessionStore.getState().clearAll();
  useLayoutStore.getState().resetLayout();
  useChatSessionTabsStore.setState({ ...useChatSessionTabsStore.getInitialState(), shownByChat: {}, collapsed: new Set(), chatShare: 0.42 });
});

afterEach(() => {
  HTMLElement.prototype.getBoundingClientRect = realGetRect;
  vi.unstubAllGlobals();
});

function addSubTabs(...sessions: Session[]) {
  act(() => {
    for (const session of sessions) useSessionStore.getState().addSession(session, { activate: false });
  });
}

const layoutKind = () => document.querySelector("[data-cv-chat-layout]")?.getAttribute("data-cv-chat-layout");
const subTabs = () => [...document.querySelectorAll<HTMLElement>("[data-cv-chat-subtab]")].map((t) => t.dataset.cvChatSubtab);
const live = () => [...document.querySelectorAll<HTMLElement>("[data-stub-session][data-live]")].map((s) => s.dataset.stubSession);
const drawn = (id: string) => document.querySelector<HTMLElement>(`[data-cv-chat-session="${id}"]`);
const chatColumn = () => document.querySelector<HTMLElement>("[data-cv-chat-column]")!;
const sessionColumn = () => document.querySelector<HTMLElement>("[data-cv-chat-sessions]")!;

function resizeTo(next: number) {
  width = next;
  act(() => boxWatchers.forEach((report) => report()));
}

const tab = (chatId: string | null, visible = true) => (
  <ChatSessionsLayout chatId={chatId} visible={visible}>
    <div data-stub-chat="" />
  </ChatSessionsLayout>
);
const renderTab = (chatId: string | null, visible = true) => render(tab(chatId, visible));

describe("a chat with no sessions", () => {
  it("fills the tab, with no strip", () => {
    addSubTabs(sub("s-other", "chat-2"));
    renderTab("chat-1");
    expect(layoutKind()).toBe("chat");
    expect(subTabs()).toEqual([]);
    expect(sessionColumn().hidden).toBe(true);
    expect(live()).toEqual([]);
  });
});

describe("a chat with sessions, side by side", () => {
  it("shows its own sessions as sub-tabs beside the chat, the first shown and live", () => {
    addSubTabs(sub("s-1", "chat-1", "web-01"), sub("s-2", "chat-1", "db-01"), sub("s-x", "chat-2"));
    renderTab("chat-1");
    expect(layoutKind()).toBe("side-by-side");
    expect(subTabs()).toEqual(["s-1", "s-2"]);
    expect(chatColumn().hidden).toBe(false);
    expect(chatColumn().style.flex).toBe("0 0 42%");
    expect(screen.getByRole("separator", { name: "Resize the chat and its sessions" })).toBeTruthy();
    expect(live()).toEqual(["s-1"]);
  });

  it("switches the shown session from its sub-tab, hiding web views first", () => {
    addSubTabs(sub("s-1", "chat-1", "web-01"), sub("s-2", "chat-1", "db-01"));
    renderTab("chat-1");
    fireEvent.click(screen.getByText("db-01"));
    expect(useChatSessionTabsStore.getState().shownByChat["chat-1"]).toBe("s-2");
    expect(invoke).toHaveBeenCalledWith("web_session_hide_all");
    expect(live()).toEqual(["s-2"]);
    expect(drawn("s-1")!.style.display).toBe("none");
    expect(drawn("s-2")!.style.display).toBe("flex");
  });

  it("keeps the session in view when the agent opens another", () => {
    addSubTabs(sub("s-1", "chat-1"));
    renderTab("chat-1");
    addSubTabs(sub("s-2", "chat-1"));
    expect(subTabs()).toEqual(["s-1", "s-2"]);
    expect(live()).toEqual(["s-1"]);
  });

  it("lets no session go live while the Chat tab is not in front", () => {
    addSubTabs(sub("s-1", "chat-1"));
    renderTab("chat-1", false);
    expect(drawn("s-1")!.style.display).toBe("flex");
    expect(live()).toEqual([]);
  });

  it("keeps a chat's sessions mounted, and closes none, when another chat shows", () => {
    addSubTabs(sub("s-1", "chat-1"), sub("s-2", "chat-2"));
    const view = renderTab("chat-1");
    view.rerender(
      <ChatSessionsLayout chatId="chat-2" visible>
        <div data-stub-chat="" />
      </ChatSessionsLayout>,
    );
    expect(subTabs()).toEqual(["s-2"]);
    expect(drawn("s-1")).not.toBeNull();
    expect(drawn("s-1")!.style.display).toBe("none");
    expect(live()).toEqual(["s-2"]);
    view.rerender(
      <ChatSessionsLayout chatId={null} visible>
        <div data-stub-chat="" />
      </ChatSessionsLayout>,
    );
    expect(layoutKind()).toBe("chat");
    expect(live()).toEqual([]);
    expect(invoke.mock.calls.map(([channel]) => channel).filter((c) => /close|disconnect/.test(String(c)))).toEqual([]);
    expect(useSessionStore.getState().sessions.map((s) => s.id)).toEqual(["s-1", "s-2"]);
  });

  it("pops the shown session out to a tab of its own", () => {
    addSubTabs(sub("s-1", "chat-1", "web-01"));
    renderTab("chat-1");
    fireEvent.click(screen.getByRole("button", { name: "Pop out to its own tab" }));
    expect(useSessionStore.getState().sessions.find((s) => s.id === "s-1")?.chatId).toBeUndefined();
    expect(getAllLeaves(useLayoutStore.getState().root)[0]).toMatchObject({ sessionIds: ["s-1"], activeSessionId: "s-1" });
    expect(layoutKind()).toBe("chat");
    expect(drawn("s-1")).toBeNull();
  });
});

describe("a narrow chat tab", () => {
  it("takes turns: the strip leads with the chat, a new session never moves the user off it", () => {
    width = NARROW;
    addSubTabs(sub("s-1", "chat-1", "web-01"));
    renderTab("chat-1");
    expect(layoutKind()).toBe("one-at-a-time");
    expect(subTabs()).toEqual(["chat", "s-1"]);
    expect(screen.getByRole("tab", { name: /Chat/ }).getAttribute("aria-selected")).toBe("true");
    expect(chatColumn().hidden).toBe(false);
    expect(sessionColumn().hidden).toBe(true);
    expect(live()).toEqual([]);

    fireEvent.click(screen.getByText("web-01"));
    expect(chatColumn().hidden).toBe(true);
    expect(sessionColumn().hidden).toBe(false);
    expect(live()).toEqual(["s-1"]);

    fireEvent.click(screen.getByRole("tab", { name: /Chat/ }));
    expect(chatColumn().hidden).toBe(false);
    expect(live()).toEqual([]);
  });
});

describe("a chat tab behind another tab", () => {
  const isDrawn = (id: string) => drawn(id)!.style.display !== "none";
  const saysWide = () => useChatSessionTabsStore.getState().wide;

  it("draws no session nobody picked when it was narrow before, nor when it comes back", () => {
    width = NARROW;
    addSubTabs(sub("s-1", "chat-1"));
    const { rerender } = renderTab("chat-1");
    rerender(tab("chat-1", false));
    resizeTo(HIDDEN);
    expect(isDrawn("s-1")).toBe(false);
    expect(saysWide()).toBe(false);
    width = NARROW;
    rerender(tab("chat-1"));
    expect(live()).toEqual([]);
    resizeTo(NARROW);
    expect(isDrawn("s-1")).toBe(false);
  });

  it("keeps the session the user picked in a narrow tab", () => {
    width = NARROW;
    addSubTabs(sub("s-1", "chat-1", "web-01"));
    renderTab("chat-1");
    fireEvent.click(screen.getByText("web-01"));
    resizeTo(HIDDEN);
    resizeTo(NARROW);
    expect(live()).toEqual(["s-1"]);
  });

  it("stays side by side when it was wide before", () => {
    addSubTabs(sub("s-1", "chat-1"));
    renderTab("chat-1");
    resizeTo(HIDDEN);
    expect(layoutKind()).toBe("side-by-side");
    expect(isDrawn("s-1")).toBe(true);
    expect(saysWide()).toBe(true);
  });

  it("picks no session before it was ever on screen", () => {
    width = HIDDEN;
    addSubTabs(sub("s-1", "chat-1"));
    renderTab("chat-1", false);
    expect(isDrawn("s-1")).toBe(false);
    expect(saysWide()).toBe(false);
  });

  it.each([
    ["narrow", NARROW, "one-at-a-time", []],
    ["wide", WIDE, "side-by-side", ["s-1"]],
  ])("lays itself out as it comes on screen for the first time, %s", (_kind, shownAt, kind, shown) => {
    width = HIDDEN;
    addSubTabs(sub("s-1", "chat-1"));
    const { rerender } = renderTab("chat-1", false);
    width = shownAt;
    rerender(tab("chat-1"));
    expect(layoutKind()).toBe(kind);
    expect(live()).toEqual(shown);
    expect(chatColumn().hidden).toBe(false);
  });

  it("draws no session when the window got narrow meanwhile, before the browser reports the new size", () => {
    addSubTabs(sub("s-1", "chat-1"));
    const { rerender } = renderTab("chat-1");
    rerender(tab("chat-1", false));
    resizeTo(HIDDEN);
    width = NARROW;
    rerender(tab("chat-1"));
    expect(layoutKind()).toBe("one-at-a-time");
    expect(live()).toEqual([]);
  });
});
