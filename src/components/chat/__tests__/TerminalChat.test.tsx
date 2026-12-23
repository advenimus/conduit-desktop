import { chatStart } from "../../../lib/providerHelp";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({
  invoke,
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn(() => () => undefined),
}));
vi.mock("../../sessions/TerminalView", () => ({
  default: ({ sessionId }: { sessionId: string }) => <div data-testid="terminal">{sessionId}</div>,
  disposeTerminalEntry: vi.fn(),
}));

import ChatTab from "../ChatTab";
import { useChatStore } from "../../../stores/chatStore";
import { useTerminalChatStore } from "../../../stores/terminalChatStore";
import { useSettingsStore } from "../../../stores/settingsStore";

const initialChat = useChatStore.getState();
const initialTerminal = useTerminalChatStore.getState();
let settings: Record<string, unknown>;

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  invoke.mockReset();
  settings = { external_agent_mode: "ask_for_changes", full_auto_allowed: true, allow_external_agents: false };
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "agent_terminal_create") return "pty-1";
    if (channel === "settings_get") return settings;
    return undefined;
  });
  useChatStore.setState(initialChat, true);
  useTerminalChatStore.setState(initialTerminal, true);
});

const strip = () => screen.getByRole("list", { name: "What a terminal chat lacks" });

describe("a terminal chat", () => {
  it("updates its approval warning when settings change without restarting the terminal", async () => {
    useTerminalChatStore.getState().start("claude");
    render(<ChatTab />);
    const mode = () => document.querySelector("[data-cv-terminal-chat-mode]");
    await waitFor(() => expect(mode()).toHaveTextContent("Ask for changes"));
    settings.external_agent_mode = "full_auto";
    await act(() => useSettingsStore.getState().refresh());
    expect(mode()).toHaveTextContent("Full auto");
    expect(mode()).toHaveClass("text-warning");
    expect(invoke.mock.calls.filter(([name]) => name === "agent_terminal_create")).toHaveLength(1);
  });

  it("can be started instead of a new chat, and runs the chosen provider's own program in a terminal pane", async () => {
    render(<ChatTab />);
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    fireEvent.click(screen.getByRole("button", { name: "Start in a terminal instead" }));

    await waitFor(() => expect(screen.getByTestId("terminal")).toHaveTextContent("pty-1"));
    expect(invoke).toHaveBeenCalledWith("agent_terminal_create", expect.objectContaining({ engineType: "codex" }));
    expect(screen.getByRole("heading", { name: "Terminal chat" })).toBeInTheDocument();
    expect(within(document.querySelector<HTMLElement>("[data-cv-terminal-chat]")!).getByText("Codex")).toBeVisible();
  });

  it("lists what it lacks, and says it works with external agents off under their approval mode", async () => {
    settings.external_agent_mode = "full_auto";
    useTerminalChatStore.getState().start("claude");
    render(<ChatTab />);

    expect(within(strip()).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "No rewind",
      "No session cards; sessions open as tabs",
      "Approvals pop up over the window, not in the chat",
      "History is kept by Claude's own program, not saved by Conduit",
    ]);
    await waitFor(() =>
      expect(screen.getByText(/Runs Claude Code in a terminal\. It asks as set under Settings, Chats and agents: Full auto\./)).toBeInTheDocument(),
    );
    // The header marks Full auto as the composer does: a warning tag.
    const headerMode = document.querySelector("[data-cv-chat-header] [data-cv-terminal-chat-mode]") as HTMLElement;
    expect(headerMode.textContent).toBe("Full auto");
    expect(headerMode.className).toContain("text-warning");
  });

  it("is offered when a normal chat cannot start", async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_start") throw new Error("Claude Code is not installed on this computer.");
      if (channel === "agent_terminal_create") return "pty-2";
      if (channel === "settings_get") return settings;
      return undefined;
    });
    render(<ChatTab />);
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "hello" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message" }), { key: "Enter" });

    fireEvent.click(await screen.findByRole("button", { name: "Start a terminal chat instead" }));
    await waitFor(() => expect(screen.getByTestId("terminal")).toHaveTextContent("pty-2"));
    expect(invoke).toHaveBeenCalledWith("agent_terminal_create", expect.objectContaining({ engineType: "claude-code" }));
  });

  it("is not offered when the program is older than Conduit supports, since a terminal chat is refused the same way", async () => {
    const refusal = chatStart("claude", "too-old", "2.1.300");
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_start") return { chatId: "chat-1" };
      if (channel === "chat_send" && !refusal.allowed) throw new Error(refusal.message);
      if (channel === "settings_get") return settings;
      return undefined;
    });
    render(<ChatTab />);
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "hello" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message" }), { key: "Enter" });

    expect(await screen.findByText(/or newer, and this computer has 2\.1\.300\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start a terminal chat instead" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Start in a terminal instead" })).toBeNull();
  });

  it("is offered again once the refused provider is no longer the one picked", async () => {
    const refusal = chatStart("claude", "too-old", "2.1.300");
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_start") return { chatId: "chat-1" };
      if (channel === "chat_send" && !refusal.allowed) throw new Error(refusal.message);
      if (channel === "settings_get") return settings;
      return undefined;
    });
    render(<ChatTab />);
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "hello" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message" }), { key: "Enter" });
    await screen.findByText(/or newer, and this computer has 2\.1\.300\./);
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    expect(await screen.findByRole("button", { name: "Start in a terminal instead" })).toBeInTheDocument();
  });

  it("is not offered while a normal chat is open", () => {
    useChatStore.setState({ chatId: "chat-1" });
    render(<ChatTab />);
    expect(screen.queryByRole("button", { name: "Start in a terminal instead" })).toBeNull();
  });

  it('"Open as a normal chat" ends the terminal and opens a new normal chat with the same provider', async () => {
    useTerminalChatStore.getState().start("codex");
    render(<ChatTab />);
    await waitFor(() => expect(screen.getByTestId("terminal")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Open as a normal chat" }));
    expect(await screen.findByText("Chat with Codex")).toBeInTheDocument();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("terminal_close", { sessionId: "pty-1" }));
    expect(useTerminalChatStore.getState().chats).toEqual([]);
  });

  it("keeps its program running while another chat shows, and shows it again unchanged", async () => {
    useTerminalChatStore.getState().start("claude");
    const id = useTerminalChatStore.getState().openId!;
    render(<ChatTab />);
    await waitFor(() => expect(screen.getByTestId("terminal")).toHaveTextContent("pty-1"));
    await act(() => useChatStore.getState().newChat());
    expect(screen.getByText("Chat with Claude")).toBeVisible();
    expect(document.querySelector(`[data-cv-terminal-chat="${id}"]`)).not.toBeVisible();
    act(() => useTerminalChatStore.getState().show(id));
    expect(screen.getByTestId("terminal")).toBeVisible();
    expect(invoke).not.toHaveBeenCalledWith("terminal_close", expect.anything());
    expect(invoke.mock.calls.filter(([c]) => c === "agent_terminal_create")).toHaveLength(1);
  });

  it("shows why it could not start, with a retry", async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "agent_terminal_create") throw new Error("Codex is not installed on this computer.");
      if (channel === "settings_get") return settings;
      return undefined;
    });
    useTerminalChatStore.getState().start("codex");
    render(<ChatTab />);
    expect(await screen.findByText("Codex is not installed on this computer.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});
