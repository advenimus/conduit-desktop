import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
import { applyChatEvents, newTranscript, type ChatEvent } from "../../../lib/chatEvents";

const CHAT = { id: "chat-1", name: "Check the home server" };
const COMMAND = "cd /opt/stacks/media && docker compose pull jellyfin";
const RUN = {
  request_id: "q1",
  kind: "normal",
  choices: ["once", "asset_in_chat", "deny"],
  vault: { id: "vault-a", name: "Personal" },
  agent_name: "Claude",
  chat: CHAT,
  mode: "ask_for_changes",
  detail: { type: "tool_call", tool: "terminal_execute", tool_class: "act", target: "svr-home-apps-1", summary: COMMAND },
  tool_call_id: "toolu_2",
};
const PHONE = { via: "phone", phone: "iPhone", verified: true } as const;

const opened: ChatEvent[] = [
  { type: "user_message", text: "Update Jellyfin", id: "u1" },
  { type: "tool_call", id: "toolu_1", name: "mcp__conduit__terminal_execute", input: { command: "docker ps" } },
  { type: "tool_result", id: "toolu_1", output: "ok", isError: false },
  { type: "tool_call", id: "toolu_2", name: "mcp__conduit__terminal_execute", input: { command: COMMAND } },
];

function show(events: ChatEvent[], running = true) {
  useChatStore.setState({ transcript: { ...applyChatEvents(newTranscript("claude"), events), running } });
}

function ask(question: unknown) {
  act(() => listeners.get("mcp:approval_request")!({ payload: question }));
}

const row = (status: string) => document.querySelectorAll(`[data-cv-chat-tool="${status}"]`);

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => (channel === "approval_list_pending" ? [] : true));
  useChatStore.setState({ chatId: "chat-1", transcript: { ...newTranscript("claude"), running: true }, pending: null, sendError: null });
});

describe("a question on its tool call row", () => {
  it("opens the waiting row into the question in place, with no card at the end", () => {
    show(opened);
    render(<ChatView />);
    ask(RUN);
    const asking = screen.getByRole("group", { name: "Approval request" });
    expect(asking).toHaveAttribute("data-cv-chat-tool", "asking");
    expect(asking).toHaveAttribute("data-cv-chat-question", "q1");
    const shown = within(asking);
    for (const text of ["Waiting for your OK", COMMAND, "svr-home-apps-1", "Personal", "This chat is in Ask for changes, so changes need your OK."]) {
      expect(shown.getByText(text)).toBeInTheDocument();
    }
    expect(shown.getByRole("heading", { name: "Run a command on svr-home-apps-1?" })).toBeInTheDocument();
    expect(shown.getAllByRole("button").map((b) => b.textContent)).toEqual(["Allow once", "This asset", "Deny"]);
    expect(row("running")).toHaveLength(0);
    expect(row("done")).toHaveLength(1);
    expect(document.querySelector("[data-cv-chat-question-card]")).toBeNull();
  });

  it("leads with Deny on an always-ask question", () => {
    show(opened);
    render(<ChatView />);
    ask({ ...RUN, kind: "always_ask", choices: ["once", "deny"], detail: { ...RUN.detail, tool: "credential_delete", tool_class: "always-ask", target: "nas-01 old admin", summary: null } });
    const shown = within(screen.getByRole("group", { name: "Approval request, always asks" }));
    expect(shown.getAllByRole("button").map((b) => b.textContent)).toEqual(["Deny", "Allow once"]);
    expect(shown.getByText("Always asks, in every approval mode")).toBeInTheDocument();
  });

  it("denies with a note in place", async () => {
    show(opened);
    render(<ChatView />);
    ask(RUN);
    const asking = screen.getByRole("group", { name: "Approval request" });
    fireEvent.click(within(asking).getByRole("button", { name: "Deny" }));
    fireEvent.change(within(asking).getByRole("textbox", { name: "Note for the agent" }), { target: { value: "not tonight" } });
    fireEvent.click(within(asking).getByRole("button", { name: "Deny with this note" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("approval_respond", { request_id: "q1", choice: "deny", note: "not tonight" }));
  });

  it("shows a card at the end when the question names no row the chat shows, and moves onto the row once it arrives", () => {
    show(opened.slice(0, 3));
    render(<ChatView />);
    ask(RUN);
    expect(document.querySelector("[data-cv-chat-question-card]")).toHaveAttribute("data-cv-chat-question", "q1");
    act(() => show(opened));
    expect(document.querySelector("[data-cv-chat-question-card]")).toBeNull();
    expect(row("asking")).toHaveLength(1);
  });

  it("shows a question with no tool call as a card", () => {
    show(opened);
    render(<ChatView />);
    const { tool_call_id: _none, ...reveal } = RUN;
    ask({ ...reveal, kind: "always_ask", choices: ["once", "deny"], detail: { type: "reveal", secret_kind: "credential", target_id: "c1", target_name: "DSM admin", owner_name: "nas-01", purpose: "sign in" } });
    expect(document.querySelector("[data-cv-chat-question-card]")).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Show a secret to an agent?" })).toBeInTheDocument();
    expect(row("asking")).toHaveLength(0);
  });
});

describe("a folded row says who answered", () => {
  const asked: ChatEvent = { type: "question", id: "toolu_2", tool: "terminal_execute", input: { command: COMMAND }, kind: "normal", vault: { id: "vault-a", name: "Personal" }, detail: { type: "tool_call", tool: "terminal_execute", tool_class: "act", target: "svr-home-apps-1", summary: COMMAND } };

  it("allowed here", () => {
    show([...opened, asked, { type: "question_answered", id: "toolu_2", choice: "once", note: null, by: { via: "window", phone: null, verified: false } }]);
    render(<ChatView />);
    expect(screen.getByText("You allowed it here")).toBeInTheDocument();
  });

  it("denied on a phone, with the note, and the call did not run", () => {
    show([...opened, asked, { type: "question_answered", id: "toolu_2", choice: "deny", note: "Keep it for now.", by: { ...PHONE, verified: false } }, { type: "tool_result", id: "toolu_2", output: "denied", isError: true }], false);
    render(<ChatView />);
    expect(screen.getByText("Denied on iPhone")).toBeInTheDocument();
    expect(screen.getByText("Your note: Keep it for now.")).toBeInTheDocument();
    expect(screen.getByText("Did not run")).toBeInTheDocument();
  });

  it("Conduit stopped waiting", () => {
    show([...opened, asked, { type: "question_taken_down", id: "toolu_2", reason: "agent_stopped" }], false);
    render(<ChatView />);
    expect(screen.getByText("Conduit stopped waiting")).toBeInTheDocument();
  });

  it("a question with no row leaves a one-line receipt", () => {
    show([...opened, { type: "question_receipt", id: "q9", title: "Show a secret to an agent?", choice: "once", note: null, by: PHONE }]);
    render(<ChatView />);
    const receipt = document.querySelector("[data-cv-chat-receipt]")!;
    expect(receipt.textContent).toContain("Allowed once: Show a secret to an agent");
    expect(receipt.textContent).toContain("Allowed on iPhone with Face ID, Touch ID or the passcode");
  });
});

describe("a receipt rises into place", () => {
  const receipt: ChatEvent = { type: "question_receipt", id: "q9", title: "Show a secret to an agent?", choice: "once", note: null, by: PHONE };
  const drawn = () => document.querySelector("[data-cv-chat-receipt]")!;
  const arrive = (event: ChatEvent) => act(() => useChatStore.setState((s) => ({ transcript: applyChatEvents(s.transcript, [event]) })));

  it("once, when the question was just answered", () => {
    show(opened);
    render(<ChatView />);
    arrive(receipt);
    expect(drawn()).toHaveClass("animate-arrive");
    arrive({ type: "text_delta", text: "Signed in." });
    expect(drawn()).toHaveClass("animate-arrive");
    // jsdom knows no animations, so React listens for the older name.
    fireEvent(drawn(), new Event("webkitAnimationEnd", { bubbles: true }));
    expect(drawn()).not.toHaveClass("animate-arrive");
  });

  it("not in a chat that is opened with it, all at once or after its question", () => {
    show([...opened, receipt]);
    const { unmount } = render(<ChatView />);
    expect(drawn()).not.toHaveClass("animate-arrive");
    unmount();
    show([]);
    render(<ChatView />);
    ask(RUN);
    act(() => show([...opened, receipt]));
    expect(drawn()).not.toHaveClass("animate-arrive");
  });

  it("not in a chat read again from its file, nor when another version of it comes back", () => {
    const asked: ChatEvent[] = [...opened, { type: "user_message", text: "And Plex", id: "u2" }];
    show(asked);
    render(<ChatView />);
    act(() => show([...asked, receipt]));
    expect(drawn()).not.toHaveClass("animate-arrive");
    arrive({ type: "rewound", id: "r1", messageId: "u2", at: 1 });
    expect(drawn()).toBeNull();
    arrive({ type: "switched_back", id: "r1", at: 2 });
    expect(drawn()).not.toHaveClass("animate-arrive");
  });
});

describe("jump to latest", () => {
  beforeEach(() => void vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600));
  afterEach(() => void vi.restoreAllMocks());

  function observeWith(ratio: (target: Element) => number) {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private readonly callback: (entries: Array<{ target: Element; intersectionRatio: number }>) => void) {}
        observe(target: Element) {
          this.callback([{ target, intersectionRatio: ratio(target) }]);
        }
        unobserve() {}
        disconnect() {}
      },
    );
  }

  it("is hidden at the bottom with the question in view", () => {
    observeWith(() => 1);
    try {
      show(opened);
      render(<ChatView />);
      ask(RUN);
      expect(document.querySelector("[data-cv-chat-jump]")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("follows a question from its card onto its row when the row arrives out of view", async () => {
    observeWith((target) => (target.hasAttribute("data-cv-chat-question-card") ? 1 : 0));
    try {
      show(opened.slice(0, 3));
      render(<ChatView />);
      ask(RUN);
      expect(document.querySelector("[data-cv-chat-jump]")).toBeNull();
      act(() => show(opened));
      expect(row("asking")).toHaveLength(1);
      await screen.findByRole("button", { name: "Jump to the question waiting for your OK" });
      expect(document.querySelector("[data-cv-chat-jump-dot]")).not.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("gets an amber dot while the question is out of view, and brings it into view with the keyboard on it", () => {
    observeWith(() => 0);
    try {
      show(opened);
      render(<ChatView />);
      ask(RUN);
      const jump = screen.getByRole("button", { name: "Jump to the question waiting for your OK" });
      expect(document.querySelector("[data-cv-chat-jump-dot]")).not.toBeNull();
      fireEvent.click(jump);
      const asking = screen.getByRole("group", { name: "Approval request" });
      expect(asking.scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
      expect(within(asking).getByRole("button", { name: "Allow once" })).toHaveFocus();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it.each([true, false])("protects an arriving question at another question's position (on tool row: %s)", async (onRow) => {
  const now = vi.spyOn(performance, "now").mockReturnValue(4000);
  let firstTop = 500;
  const places = vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(50, this.closest('[data-cv-chat-question="q1"]') ? firstTop : 500, 100, 26);
  });
  try {
    show(opened);
    render(<ChatView />);
    ask({ ...RUN, tool_call_id: onRow ? undefined : "toolu_2" });
    firstTop = 250;
    ask({ ...RUN, request_id: "q2", tool_call_id: onRow ? "toolu_2" : undefined });
    const second = document.querySelector<HTMLElement>('[data-cv-chat-question="q2"]')!;
    expect(second.hasAttribute("data-cv-chat-tool")).toBe(onRow);
    const allow = within(second).getByText("This asset");
    fireEvent.click(allow, { detail: 1 });
    expect(invoke).not.toHaveBeenCalledWith("approval_respond", expect.anything());
    now.mockReturnValue(4600);
    await act(async () => void fireEvent.click(allow, { detail: 1 }));
    expect(invoke).toHaveBeenCalledWith("approval_respond", { request_id: "q2", choice: "asset_in_chat" });
  } finally {
    places.mockRestore();
    now.mockRestore();
  }
});
