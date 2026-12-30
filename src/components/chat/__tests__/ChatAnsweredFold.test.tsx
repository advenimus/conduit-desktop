/** An answered question folds into its result, once, and only for the person who watched it being answered. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const listeners = vi.hoisted(() => new Map<string, (e: { payload: unknown }) => void>());
vi.mock("../../../lib/electron", () => ({
  invoke,
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn((channel: string, handler: (e: { payload: unknown }) => void) => {
    listeners.set(channel, handler);
    return () => listeners.delete(channel);
  }),
}));

import ChatView from "../ChatView";
import { useChatStore } from "../../../stores/chatStore";
import { applyChatEvent, applyChatEvents, newTranscript, type ChatEvent } from "../../../lib/chatEvents";

const CARD_HEIGHT = 240;
const CHAT = { id: "chat-1", name: "Check the home server" };
const RUN = {
  request_id: "q1",
  kind: "normal",
  choices: ["once", "deny"],
  vault: { id: "vault-a", name: "Personal" },
  agent_name: "Claude",
  chat: CHAT,
  mode: "ask_for_changes",
  detail: { type: "tool_call", tool: "terminal_execute", tool_class: "act", target: "web-01", summary: "uptime" },
  tool_call_id: "toolu_1",
};
const { tool_call_id: _row, ...ROWLESS } = RUN;
const REVEAL = { ...ROWLESS, request_id: "q2", kind: "always_ask", detail: { type: "reveal", secret_kind: "credential", target_id: "c1", target_name: "DSM admin", owner_name: "nas-01", purpose: "sign in" } };
const HERE = { via: "window", phone: null, verified: false } as const;

const opened: ChatEvent[] = [
  { type: "user_message", text: "How long is web-01 up?", id: "u1" },
  { type: "tool_call", id: "toolu_1", name: "mcp__conduit__terminal_execute", input: { command: "uptime" } },
];
const allowed: ChatEvent = { type: "question_answered", id: "toolu_1", choice: "once", note: null, by: HERE };

function show(events: ChatEvent[]) {
  useChatStore.setState({ transcript: { ...applyChatEvents(newTranscript("claude"), events), running: true } });
}
const arrive = (event: ChatEvent) => act(() => useChatStore.setState((s) => ({ transcript: applyChatEvent(s.transcript, event) })));
const ask = (question: unknown) => act(() => listeners.get("mcp:approval_request")!({ payload: question }));
const answered = (id: string) => act(() => listeners.get("mcp:approval_resolved")!({ payload: { request_id: id } }));
/** jsdom knows no animations, so React listens for the older name. */
const finish = (element: Element) => fireEvent(element, new Event("webkitAnimationEnd", { bubbles: true }));
const row = () => document.querySelector<HTMLElement>("[data-cv-chat-tool]")!;
const folding = () => document.querySelectorAll<HTMLElement>(".cv-fold, .cv-fold-away");

let cardHeight = CARD_HEIGHT;
let measured = 0;

function preferLessMotion(on: boolean) {
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: on && query.includes("reduced-motion"), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList);
}

beforeEach(() => {
  cardHeight = CARD_HEIGHT;
  measured = 0;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const card = this.hasAttribute("data-cv-chat-question");
    if (card) measured += 1;
    return { height: card ? cardHeight : 0, width: 0, top: 0, bottom: 0, left: 0, right: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  });
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => (channel === "approval_list_pending" ? [] : true));
  useChatStore.setState({ chatId: "chat-1", draft: 1, transcript: { ...newTranscript("claude"), running: true }, pending: null, sendError: null });
});

afterEach(() => void vi.restoreAllMocks());

describe("a question answered on its row", () => {
  const watchAnswer = () => {
    show(opened);
    const view = render(<ChatView />);
    ask(RUN);
    answered("q1");
    return view;
  };

  it("folds from the card's height into its row, once", () => {
    watchAnswer();
    expect(row()).toHaveClass("cv-fold");
    expect(row().style.getPropertyValue("--fold-height")).toBe(`${CARD_HEIGHT}px`);
    arrive(allowed);
    expect(row()).toHaveClass("cv-fold");
    finish(row());
    expect(folding()).toHaveLength(0);
    expect(row().getAttribute("style")).toBeFalsy();
    arrive({ type: "tool_result", id: "toolu_1", output: "up 4 days", isError: false });
    expect(folding()).toHaveLength(0);
  });

  it("has no answer left to press while it folds, and the answer went once", async () => {
    show(opened);
    render(<ChatView />);
    ask(RUN);
    const allow = screen.getByRole("button", { name: "Allow once" });
    fireEvent.click(allow);
    fireEvent.click(allow);
    answered("q1");
    expect(folding()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Allow once" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Deny" })).toBeNull();
    fireEvent.click(allow);
    await waitFor(() => expect(invoke.mock.calls.filter(([channel]) => channel === "approval_respond")).toHaveLength(1));
  });

  it("leaves the keyboard where an answer always did: the message box", () => {
    show(opened);
    render(<ChatView />);
    ask(RUN);
    act(() => screen.getByRole("button", { name: "Allow once" }).focus());
    answered("q1");
    expect(row()).toHaveClass("cv-fold");
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
    finish(row());
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
  });

  it("does not take the keyboard from someone who is typing", () => {
    show(opened);
    render(<ChatView />);
    ask(RUN);
    const box = screen.getByRole("textbox", { name: "Message" });
    act(() => box.focus());
    answered("q1");
    expect(box).toHaveFocus();
  });

  it("does not fold when Conduit stopped waiting instead of getting an answer", () => {
    watchAnswer();
    arrive({ type: "question_taken_down", id: "toolu_1", reason: "agent_stopped" });
    expect(folding()).toHaveLength(0);
    expect(screen.getByText("Conduit stopped waiting")).toBeInTheDocument();
  });

  it("does nothing with reduced motion", () => {
    preferLessMotion(true);
    watchAnswer();
    expect(folding()).toHaveLength(0);
    expect(row()).not.toHaveClass("animate-arrive");
    expect(row().getAttribute("style")).toBeFalsy();
  });

  it("does nothing when the chat is not on screen, so nothing plays when it comes back", () => {
    cardHeight = 0;
    watchAnswer();
    expect(folding()).toHaveLength(0);
    expect(row()).not.toHaveClass("animate-arrive");
  });

  it("does nothing when the window is not shown", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    watchAnswer();
    expect(folding()).toHaveLength(0);
  });

  it("never plays in a chat that is opened with the answer already in it, nor as it goes on", () => {
    show([...opened, allowed]);
    const { unmount } = render(<ChatView />);
    expect(folding()).toHaveLength(0);
    arrive({ type: "text_delta", text: "Four days." });
    expect(folding()).toHaveLength(0);
    unmount();
    render(<ChatView />);
    expect(folding()).toHaveLength(0);
  });

  it("does not play in another chat that is switched to while the question waits", () => {
    show(opened);
    render(<ChatView />);
    ask(RUN);
    act(() => useChatStore.setState({ chatId: "chat-2", draft: 2, transcript: { ...applyChatEvents(newTranscript("claude"), [...opened, allowed]), running: true } }));
    expect(folding()).toHaveLength(0);
  });

  it("costs nothing while nothing is answered: no card is measured as the chat goes on", () => {
    show(opened);
    render(<ChatView />);
    ask(RUN);
    arrive({ type: "text_delta", text: "Waiting." });
    arrive({ type: "text_delta", text: " Still." });
    expect(measured).toBe(0);
  });
});

describe("a question answered on its card at the end of the chat", () => {
  const ghosts = () => document.querySelectorAll<HTMLElement>(".cv-fold-away");
  const receipt: ChatEvent = { type: "question_receipt", id: "q2", title: "Show a secret to an agent?", choice: "once", note: null, by: HERE };

  const watch = () => {
    show([opened[0]]);
    const view = render(<ChatView />);
    ask(REVEAL);
    return view;
  };

  it("folds away from the card's height while its receipt rises into place", () => {
    watch();
    answered("q2");
    arrive(receipt);
    expect(ghosts()).toHaveLength(1);
    expect(ghosts()[0].style.getPropertyValue("--fold-height")).toBe(`${CARD_HEIGHT}px`);
    expect(ghosts()[0]).toHaveAttribute("aria-hidden", "true");
    expect(ghosts()[0]).toBeEmptyDOMElement();
    expect(document.querySelector("[data-cv-chat-question-card]")).toBeNull();
    expect(document.querySelector("[data-cv-chat-receipt]")).toHaveClass("animate-arrive");
    finish(ghosts()[0]);
    expect(ghosts()).toHaveLength(0);
  });

  it("stands where the card stood, with the questions that still wait in their order", () => {
    watch();
    ask({ ...REVEAL, request_id: "q3" });
    answered("q2");
    const column = within(document.querySelector<HTMLElement>("[data-cv-chat-transcript]")!);
    const next = column.getByRole("group", { name: "Approval request, always asks" });
    expect(ghosts()[0].compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("leaves nothing behind when the card moves onto its tool call row", () => {
    show([opened[0]]);
    render(<ChatView />);
    ask(RUN);
    arrive(opened[1]);
    expect(folding()).toHaveLength(0);
  });

  it("does nothing with reduced motion", () => {
    preferLessMotion(true);
    watch();
    answered("q2");
    expect(folding()).toHaveLength(0);
  });

  it("does not play in another chat that is switched to while the question waits", () => {
    watch();
    act(() => useChatStore.setState({ chatId: "chat-2", draft: 2, transcript: { ...applyChatEvents(newTranscript("claude"), [opened[0]]), running: true } }));
    expect(folding()).toHaveLength(0);
  });
});

describe("the answer after a question", () => {
  const said = () => document.querySelector("[data-cv-chat-agent] .cv-prose")!;

  it("rises into place as it comes in", () => {
    show([...opened, allowed]);
    render(<ChatView />);
    arrive({ type: "text_delta", text: "Four days." });
    expect(said()).toHaveClass("animate-arrive");
  });

  it("is just there in a chat that is opened while the reply is still being written", () => {
    show([...opened, allowed, { type: "text_delta", text: "Four days." }]);
    render(<ChatView />);
    expect(said()).not.toHaveClass("animate-arrive");
  });
});

it("moves by the motion tokens, which are 0 with reduced motion, and writes no time of its own", () => {
  const css = readFileSync(resolve(__dirname, "../../../styles/components/answeredFold.css"), "utf8");
  expect(css).toContain("var(--c-motion-slide)");
  expect(css).not.toMatch(/\d(?:ms|s)\b/);
});
