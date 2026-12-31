/** The chat pane stays mounted while the open chat changes: nothing shown for one chat's messages may show under another's. */
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent } from "../../../lib/chatEvents";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({
  invoke,
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn(() => () => undefined),
}));
const screens = vi.hoisted(() => new Map<string, string[]>());
vi.mock("../../sessions/TerminalView", () => ({
  terminalPicture: (sessionId: string) => screens.get(sessionId)?.map((text) => [{ text }]) ?? null,
}));
vi.mock("../../../lib/sessionPreview", () => ({
  watchPreview: (refresh: () => void) => {
    refresh();
    return () => undefined;
  },
  screenCanvas: () => null,
  fitWithin: () => ({ width: 0, height: 0 }),
}));

import ChatView from "../ChatView";
import { useChatStore } from "../../../stores/chatStore";
import { useOpenSessionsStore } from "../../../stores/openSessionsStore";
import { useSessionStore } from "../../../stores/sessionStore";

const initial = useChatStore.getState();

function openedSession(session: string, entry: string): ChatEvent[] {
  return [
    { type: "user_message", text: `Check ${entry}` },
    { type: "tool_call", id: `t-${session}`, name: "mcp__conduit__connection_open_entry", input: { entry_id: entry } },
    { type: "tool_result", id: `t-${session}`, output: JSON.stringify({ id: session, connection_type: "ssh" }), isError: false },
    { type: "text_delta", text: "Done." },
    { type: "turn_ended", outcome: "done" },
  ];
}

const saved = (chatId: string, events: ChatEvent[]) => ({ chatId, provider: "claude", events, skipped: 0, live: true });

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.IntersectionObserver = undefined as never;
  // A picture is drawn once its box has a size.
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(370);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(108);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 100, height: 12 } as DOMRect);
  screens.clear();
  screens.set("s-a", ["fake-screen-of-chat-a"]);
  screens.set("s-b", ["fake-screen-of-chat-b"]);
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string, args?: { chatId?: string }) => {
    if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: saved("chat-1", openedSession("s-a", "e-a")) };
    if (channel === "chat_saved_read" && args?.chatId === "chat-2") return { chat: saved("chat-2", openedSession("s-b", "e-b")) };
    return undefined;
  });
  useChatStore.setState(initial, true);
  useSessionStore.setState({ sessions: [] });
  useOpenSessionsStore.setState({
    sessions: [
      { sessionId: "s-a", name: "alpha", connectionType: "ssh", vault: null, entryId: "e-a", openedBy: { kind: "external_agent", name: "Claude" }, takenOver: false },
      { sessionId: "s-b", name: "bravo", connectionType: "ssh", vault: null, entryId: "e-b", openedBy: { kind: "external_agent", name: "Claude" }, takenOver: false },
    ],
  });
});

afterEach(() => void vi.restoreAllMocks());

describe("switching the open chat", () => {
  it("shows each chat's session card with its own screen, also when going back to a chat already open", async () => {
    render(<ChatView />);
    await screen.findByText("fake-screen-of-chat-a");

    await act(async () => useChatStore.getState().openChat("chat-2"));
    await screen.findByText("fake-screen-of-chat-b");
    expect(screen.queryByText("fake-screen-of-chat-a")).toBeNull();

    await act(async () => useChatStore.getState().openChat("chat-1"));
    expect(document.querySelector("[data-cv-session-card-id]")?.getAttribute("data-cv-session-card-id")).toBe("s-a");
    expect(screen.queryByText("fake-screen-of-chat-b")).toBeNull();
    expect(screen.getByText("fake-screen-of-chat-a")).toBeTruthy();
  });
});
