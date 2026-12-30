/** The chat pane says when it takes up room on screen, so a reply nobody sees is drawn less often and is up to date once seen. */
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatEvent } from "../../../lib/chatEvents";

const main = vi.hoisted(() => new Map<string, (e: { payload: unknown }) => void>());
vi.mock("../../../lib/electron", () => ({
  invoke: vi.fn(async () => undefined),
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn((channel: string, handler: (e: { payload: unknown }) => void) => {
    main.set(channel, handler);
    return () => main.delete(channel);
  }),
}));

import ChatView from "../ChatView";
import { applyChatEvent, newTranscript } from "../../../lib/chatEvents";
import { useChatStore } from "../../../stores/chatStore";

type Report = (entries: Array<{ target: Element; contentRect: { width: number; height: number } }>) => void;

const initial = useChatStore.getState();
const watching = new Map<Element, Report>();

/** jsdom has no layout, so the test says how much room the pane takes; a hidden tab takes none. */
function paneTakes(width: number, height: number) {
  const pane = document.querySelector("[data-cv-chat]")!;
  act(() => watching.get(pane)!([{ target: pane, contentRect: { width, height } }]));
}

const emit = (event: ChatEvent) => act(() => main.get("chat:event")!({ payload: { chatId: "chat-1", event } }));
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  watching.clear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly mine = new Set<Element>();
      constructor(private readonly report: Report) {}
      observe(el: Element) {
        this.mine.add(el);
        watching.set(el, this.report);
      }
      unobserve() {}
      disconnect() {
        for (const el of this.mine) watching.delete(el);
      }
    },
  );
  vi.useFakeTimers();
  useChatStore.setState({ ...initial, savedFor: null, chatId: "chat-1", transcript: applyChatEvent(newTranscript("claude"), { type: "user_message", text: "Check the backups" }) }, true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("draws a reply less often while the pane takes no room, and whole the moment it does again", () => {
  render(<ChatView />);
  paneTakes(0, 0);
  emit({ type: "text_delta", text: "All four " });
  emit({ type: "text_delta", text: "passed." });
  pass(100);
  expect(screen.queryByText("All four passed.")).toBeNull();
  paneTakes(800, 600);
  expect(screen.getByText("All four passed.")).toBeInTheDocument();
});

it("keeps full pace in a split where the pane is on screen without the focus", () => {
  render(<ChatView visible={false} />);
  paneTakes(400, 600);
  emit({ type: "text_delta", text: "All four passed." });
  pass(40);
  expect(screen.getByText("All four passed.")).toBeInTheDocument();
});

it("leaves the pace alone when the pane only changes size", () => {
  render(<ChatView />);
  paneTakes(800, 600);
  emit({ type: "text_delta", text: "All four passed." });
  paneTakes(790, 600);
  expect(screen.queryByText("All four passed.")).toBeNull();
  pass(40);
  expect(screen.getByText("All four passed.")).toBeInTheDocument();
});
