import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent } from "../../../lib/chatEvents";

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
import { useChatListStore } from "../../../stores/chatListStore";
import { useTerminalChatStore } from "../../../stores/terminalChatStore";
import { useProviderStatusStore } from "../../../stores/providerStatusStore";
import type { ProviderStatus } from "../../../lib/provider-status";

const initialChat = useChatStore.getState();
const initialList = useChatListStore.getState();
const initialStatus = useProviderStatusStore.getState();
const initialTerminals = useTerminalChatStore.getState();

function status(program: "claude" | "codex", over: Partial<ProviderStatus>): ProviderStatus {
  return {
    program,
    name: program === "claude" ? "Claude" : "Codex",
    path: "/bin/x",
    version: "2.1.335",
    testedVersion: "2.1.335",
    oldestVersion: "2.1.300",
    judgement: "tested",
    signIn: { state: "not-checked" },
    signInLabel: "Not checked yet",
    help: null,
    ownKeyHelp: null,
    chatStart: { allowed: true },
    ...over,
  };
}

const READY = { "claude-code": status("claude", {}), codex: status("codex", {}) };
const CLAUDE_MISSING = {
  ...READY,
  "claude-code": status("claude", {
    path: null,
    version: null,
    judgement: "missing",
    help: "Install Claude Code, then run `claude` in a terminal once to sign in.",
    chatStart: { allowed: false, message: "Claude Code is not installed on this computer. Install Claude Code, then run `claude` in a terminal once to sign in." },
  }),
};
const CLAUDE_OLD = {
  ...READY,
  "claude-code": status("claude", {
    version: "2.0.1",
    judgement: "too-old",
    chatStart: { allowed: false, message: "Conduit needs Claude Code 2.1.300 or newer, and this computer has 2.0.1. To update, run `claude update` in a terminal, then start the chat again." },
  }),
};

const CLAUDE_SIGNED_OUT = {
  ...READY,
  "claude-code": status("claude", {
    signIn: { state: "signed-out" },
    signInLabel: "Not signed in",
    help: "Sign in by running `claude auth login` in a terminal.",
  }),
};

function installs(answer: unknown) {
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: null };
    if (channel === "provider_status") return answer;
    return channel === "chat_start" ? { chatId: "chat-1" } : undefined;
  });
}

const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
const send = () => screen.getByRole("button", { name: "Send" });
const emit = (event: ChatEvent) => act(() => listeners.get("chat:event")!({ payload: { chatId: "chat-1", event } }));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  installs(READY);
  useChatStore.setState(initialChat, true);
  useChatListStore.setState(initialList, true);
  useProviderStatusStore.setState(initialStatus, true);
  useTerminalChatStore.setState(initialTerminals, true);
});

describe("the empty chat before anything is typed", () => {
  it("says Claude Code is not installed, with its command as code, and Send is off with the reason", async () => {
    installs(CLAUDE_MISSING);
    render(<ChatView />);
    const notice = await screen.findByText("Claude Code is not installed");
    expect(notice).toBeInTheDocument();
    const callout = document.querySelector("[data-cv-chat-provider-notice]")!;
    expect(callout.textContent).toContain("Install Claude Code, then run claude in a terminal once to sign in.");
    expect(callout.querySelector("code")!.textContent).toBe("claude");
    fireEvent.change(box(), { target: { value: "hello" } });
    expect(send()).toBeDisabled();
    expect(send()).toHaveAttribute("title", "Claude Code is not installed");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(invoke).not.toHaveBeenCalledWith("chat_start", expect.anything());
    expect(document.querySelector("[data-cv-chat-start-terminal]")).toBeNull();
  });

  it("says a too old Claude Code needs an update, and clears when the other provider is picked", async () => {
    installs(CLAUDE_OLD);
    render(<ChatView />);
    expect(await screen.findByText("Claude Code needs an update")).toBeInTheDocument();
    expect(document.querySelector("[data-cv-chat-provider-notice]")!.textContent).toContain("run claude update in a terminal");
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    expect(document.querySelector("[data-cv-chat-provider-notice]")).toBeNull();
    fireEvent.change(box(), { target: { value: "hello" } });
    expect(send()).toBeEnabled();
  });

  it("shows nothing and keeps Send on when the program is ready or the check fails", async () => {
    render(<ChatView />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("provider_status", { signIn: false, signInFor: "claude-code" }));
    expect(document.querySelector("[data-cv-chat-provider-notice]")).toBeNull();
    fireEvent.change(box(), { target: { value: "hello" } });
    expect(send()).toBeEnabled();
  });

  it("says Claude Code is not signed in before anything is typed, turns Send off and offers a terminal to sign in", async () => {
    installs(CLAUDE_SIGNED_OUT);
    render(<ChatView />);
    expect(await screen.findByText("Claude Code is not signed in")).toBeInTheDocument();
    const callout = document.querySelector("[data-cv-chat-provider-notice]")!;
    expect(callout.textContent).toContain("Sign in by running claude auth login in a terminal.");
    fireEvent.change(box(), { target: { value: "hello" } });
    expect(send()).toBeDisabled();
    expect(send()).toHaveAttribute("title", "Claude Code is not signed in");
    expect(invoke).toHaveBeenCalledWith("provider_status", { signIn: false, signInFor: "claude-code" });
    fireEvent.click(document.querySelector("[data-cv-chat-sign-in-terminal]")!);
    expect(useTerminalChatStore.getState().chats.map((c) => c.provider)).toEqual(["claude"]);
  });

  it("does not start Codex to read its sign-in when Codex is picked, and clears the Claude notice", async () => {
    installs(CLAUDE_SIGNED_OUT);
    render(<ChatView />);
    await screen.findByText("Claude Code is not signed in");
    invoke.mockClear();
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("provider_status", { signIn: false }));
    expect(invoke).not.toHaveBeenCalledWith("provider_status", expect.objectContaining({ signInFor: expect.anything() }));
    expect(document.querySelector("[data-cv-chat-provider-notice]")).toBeNull();
  });

  it("asks once when several chat views ask for the same check at the same time", async () => {
    const { useProviderStatusStore: store } = await import("../../../stores/providerStatusStore");
    await Promise.all([store.getState().check("claude"), store.getState().check("claude"), store.getState().check("claude")]);
    expect(invoke.mock.calls.filter(([channel]) => channel === "provider_status")).toHaveLength(1);
  });

  it("checks again from the notice, and clears it once the program is there", async () => {
    installs(CLAUDE_MISSING);
    render(<ChatView />);
    await screen.findByText("Claude Code is not installed");
    installs(READY);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(document.querySelector("[data-cv-chat-provider-notice]")).toBeNull());
  });

  it("offers examples that fill the box without sending", async () => {
    render(<ChatView />);
    fireEvent.click(screen.getByRole("button", { name: "List my SSH hosts" }));
    await waitFor(() => expect(box().value).toBe("List my SSH hosts"));
    expect(invoke).not.toHaveBeenCalledWith("chat_start", expect.anything());
  });

  it("says when it opened on the provider the last chat used", async () => {
    render(<ChatView />);
    expect(document.querySelector("[data-cv-chat-carried]")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    fireEvent.change(box(), { target: { value: "hi" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "codex" }));
    emit({ type: "user_message", text: "hi" });
    await act(async () => useChatStore.getState().newChat());
    expect(document.querySelector("[data-cv-chat-carried]")!.textContent).toBe("Starting with Codex, like your last chat.");
    fireEvent.click(screen.getByRole("radio", { name: "Claude" }));
    expect(document.querySelector("[data-cv-chat-carried]")).toBeNull();
  });
});

describe("the chat's name in the header", () => {
  it("is New chat before a message, then the chat's name from the list, and renames from a click", async () => {
    const mark = vi.fn(async () => undefined);
    render(<ChatView />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("New chat");
    fireEvent.change(box(), { target: { value: "Look at web-01" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.anything()));
    emit({ type: "user_message", text: "Look at web-01" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Look at web-01");
    act(() =>
      useChatListStore.setState({
        mark,
        items: [{ chatId: "chat-1", provider: "claude", title: "Web servers", createdAt: 1, updatedAt: 1, pinned: false, archived: false, live: true, running: false, paused: false }],
      }),
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Web servers");
    fireEvent.click(screen.getByRole("button", { name: "Web servers" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Chat name" }), { target: { value: "Prod web" } });
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(mark).toHaveBeenCalledWith("chat-1", { name: "Prod web" }));
  });
});
