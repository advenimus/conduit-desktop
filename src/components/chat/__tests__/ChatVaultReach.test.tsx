import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
import { useVaultStore } from "../../../stores/vaultStore";
import type { OpenVaultView } from "../../../stores/open-vault-list";

const initialChat = useChatStore.getState();
const NOTHING_SAVED = { status: "saved", damaged: 0, chat: null };

const vault = (id: string, displayName: string, unlocked = true): OpenVaultView => ({
  id,
  kind: id.startsWith("tv-") ? "team" : "personal",
  name: null,
  teamId: null,
  displayName,
  unlocked,
  lockedReason: null,
});

function emit(chatId: string, event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId, event } }));
}

function send(text: string) {
  const box = screen.getByRole("textbox", { name: "Message" });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
}

const controls = () => document.querySelector("[data-cv-chat-controls]") as HTMLElement;
const reachChips = () => [...controls().querySelectorAll("[data-cv-chat-reach-chip]")].map((c) => c.textContent);
const picker = () => document.querySelector("[data-cv-chat-reach-picker]") as HTMLElement;
const box = (name: string) => within(picker()).getByRole("checkbox", { name: new RegExp(name) }) as HTMLInputElement;

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "chat_saved_latest") return NOTHING_SAVED;
    return channel === "chat_start" ? { chatId: "chat-1" } : undefined;
  });
  useChatStore.setState(initialChat, true);
  useVaultStore.setState({ openVaults: [vault("lin-work", "Work"), vault("tv-clinic", "Clinic")] });
});

describe("which vaults a chat can reach", () => {
  const openReach = () => fireEvent.click(screen.getByRole("button", { name: /^Can reach:/ }));

  it("shows the choice once, in the message box, and not again in the empty chat", () => {
    render(<ChatView />);
    expect(screen.getAllByText("Can reach")).toHaveLength(1);
    expect(picker()).toBeNull();
  });

  it("says that its button opens a dialog, and names that dialog", () => {
    render(<ChatView />);
    const button = screen.getByRole("button", { name: /^Can reach:/ });
    expect(button).toHaveAttribute("aria-haspopup", "dialog");
    openReach();
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("dialog", { name: "Can reach" })).toContainElement(picker());
  });

  it("reaches all open vaults by default, and says that includes vaults opened later", async () => {
    render(<ChatView />);
    expect(reachChips()).toEqual(["All open vaults"]);
    openReach();
    expect(controls().querySelector("[data-cv-chat-reach-chip]")).toHaveAttribute("title", "Includes vaults you open later");
    expect(box("All open vaults").checked).toBe(true);
    expect(within(picker()).getByText("Includes vaults you open later")).toBeInTheDocument();
    expect([box("Work"), box("Clinic")].map((b) => [b.checked, b.disabled])).toEqual([[true, true], [true, true]]);

    send("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude" }));
    emit("chat-1", { type: "user_message", text: "hi" });
    expect(reachChips()).toEqual(["All open vaults"]);
    expect(controls().querySelector("[data-cv-chat-reach-chip]")).toHaveAttribute("title", "Includes vaults you open later");
  });

  it("starts limited to the vaults the user leaves ticked, and the message box names them", async () => {
    render(<ChatView />);
    openReach();
    fireEvent.click(box("All open vaults"));
    expect([box("Work"), box("Clinic")].map((b) => [b.checked, b.disabled])).toEqual([[true, false], [true, false]]);
    expect(within(picker()).queryByText("A chat needs at least one vault.")).not.toBeInTheDocument();
    fireEvent.click(box("Clinic"));
    expect(box("Work").disabled).toBe(true);
    expect(within(picker()).getByText("A chat needs at least one vault.")).toBeInTheDocument();

    send("check the backups");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude", reach: ["lin-work"] }));
    emit("chat-1", { type: "user_message", text: "check the backups" });
    expect(reachChips()).toEqual(["Work"]);
  });

  it("changes an open chat's reach from its pill in the message box", async () => {
    render(<ChatView />);
    send("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: "chat-1", text: "hi" }));
    emit("chat-1", { type: "user_message", text: "hi" });
    expect(picker()).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Can reach: All open vaults" }));
    fireEvent.click(box("All open vaults"));
    fireEvent.click(box("Work"));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_set_reach", { chatId: "chat-1", reach: ["tv-clinic"] }));
    emit("chat-1", { type: "vault_reach", reach: { kind: "chosen", vaults: [{ id: "tv-clinic", name: "Clinic" }] } });
    expect(reachChips()).toEqual(["Clinic"]);
  });

  it("puts the chips back when the change is refused", async () => {
    render(<ChatView />);
    send("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: "chat-1", text: "hi" }));
    emit("chat-1", { type: "user_message", text: "hi" });
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_set_reach") throw new Error("This chat is not open.");
    });
    fireEvent.click(screen.getByRole("button", { name: "Can reach: All open vaults" }));
    fireEvent.click(box("All open vaults"));
    await waitFor(() => expect(reachChips()).toEqual(["All open vaults"]));
  });

  it("keeps a chosen vault that is not open now in the list, marked as not open", async () => {
    render(<ChatView />);
    send("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: "chat-1", text: "hi" }));
    emit("chat-1", { type: "vault_reach", reach: { kind: "chosen", vaults: [{ id: "tv-old", name: "Old servers" }, { id: "lin-work", name: "Work" }] } });
    expect(reachChips()).toEqual(["Old servers", "Work"]);
    expect(controls().querySelector("[data-cv-chat-reach-chip]")).toHaveAttribute("title", "Old servers is not open");
    fireEvent.click(screen.getByRole("button", { name: "Can reach: Old servers, Work" }));
    expect(within(picker()).getByText("Not open")).toBeInTheDocument();
    expect(box("Old servers").checked).toBe(true);
  });

  it("lets a Codex chat choose its vaults as a Claude chat does", () => {
    render(<ChatView />);
    act(() => useChatStore.getState().chooseProvider("codex"));
    openReach();
    expect(box("All open vaults").disabled).toBe(false);
    expect(within(picker()).queryByText(/for now/)).toBeNull();
  });

  it("shows the chat's own reach when a limited chat is opened from its saved file", async () => {
    invoke.mockImplementation(async (channel: string) =>
      channel === "chat_saved_latest"
        ? { status: "saved", damaged: 0, chat: { chatId: "chat-9", provider: "claude", skipped: 0, live: false, events: [{ type: "vault_reach", reach: { kind: "chosen", vaults: [{ id: "tv-clinic", name: "Clinic" }] } }, { type: "user_message", text: "hi" }] } }
        : undefined,
    );
    render(<ChatView />);
    await waitFor(() => expect(reachChips()).toEqual(["Clinic"]));
    expect(screen.queryByRole("button", { name: /Can reach/ })).toBeNull();
  });
});
