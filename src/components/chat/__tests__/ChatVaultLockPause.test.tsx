import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent, LiveChatEvent } from "../../../lib/chatEvents";

const invoke = vi.hoisted(() => vi.fn());
const listeners = vi.hoisted(() => new Map<string, (e: { payload: unknown }) => void>());
const unlocked = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../../lib/electron", () => ({
  invoke,
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn((channel: string, handler: (e: { payload: unknown }) => void) => {
    listeners.set(channel, handler);
    return () => listeners.delete(channel);
  }),
}));
vi.mock("../../vault-panel/useVaultSections", () => ({ unlockSection: unlocked }));

import ChatView from "../ChatView";
import ChatPausedBanner from "../ChatPausedBanner";
import { useChatStore } from "../../../stores/chatStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { useTrustStore } from "../../../stores/trustStore";
import { announceUnlockDismissed } from "../../../lib/unlockDismissed";

const initial = useChatStore.getState();
const WORK = { id: "lin-work", name: "Work", kind: "personal" as const, path: "/vaults/Work.conduit" };
const PAUSED: ChatEvent = { type: "paused", reason: "vault_locked", vault: WORK, cause: "locked", closed: [{ id: "s1", name: "hd-dc01" }] };
const banner = () => document.querySelector<HTMLElement>("[data-cv-chat-paused]");
const bannerText = () => banner()?.textContent ?? "";
const status = () => document.querySelector("[data-cv-chat-status]")?.getAttribute("data-cv-chat-status");

function emit(chatId: string, event: LiveChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId, event } }));
}

function workOpen(open: boolean) {
  useVaultStore.setState({ openVaults: open ? [{ id: "lin-work", kind: "personal", name: null, teamId: null, path: WORK.path, unlocked: true, lockedReason: null }] : [] });
}

async function runningChat() {
  render(<ChatView />);
  fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Patch the domain controller" } });
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Message" }), { key: "Enter" });
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.anything()));
  emit("chat-1", { type: "conversation", id: "session-1", model: null });
  emit("chat-1", { type: "user_message", text: "Patch the domain controller" });
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  unlocked.mockClear();
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: null };
    return channel === "chat_start" ? { chatId: "chat-1" } : undefined;
  });
  useChatStore.setState(initial, true);
  useTrustStore.setState({ trusted: [], asking: null });
  workOpen(false);
});

describe("a chat a vault lock paused", () => {
  it("shows it paused at once: why, in the banner only, and Unlock while the vault is locked", async () => {
    await runningChat();
    emit("chat-1", PAUSED);
    expect(status()).toBe("paused");
    expect(screen.queryByText("Work was locked, so this chat paused. The session to hd-dc01 closed.")).toBeNull();
    expect(bannerText()).toContain("Paused because Work is locked");
    expect(bannerText()).toContain("The session to hd-dc01 closed. The agent will be told and can open a new one.");
    expect(bannerText()).toContain("Unlock Work to carry on.");
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Unlock Work" }));
    expect(unlocked).toHaveBeenCalledWith({ kind: "personal", name: "Work", path: WORK.path, teamVaultId: null });
  });

  it("offers Trust it instead: the vault unlocks as usual, then its master password is asked again to trust it", async () => {
    await runningChat();
    emit("chat-1", PAUSED);
    fireEvent.click(screen.getByRole("button", { name: "Trust it instead" }));
    expect(unlocked).toHaveBeenCalledWith({ kind: "personal", name: "Work", path: WORK.path, teamVaultId: null });
    expect(useTrustStore.getState().asking).toBeNull();
    act(() => workOpen(true));
    expect(useTrustStore.getState().asking).toEqual({ vaultId: "lin-work", name: "Work", kind: "personal" });
  });

  it("forgets Trust it instead when the unlock dialog is closed, so a later unlock asks nothing more", async () => {
    await runningChat();
    emit("chat-1", PAUSED);
    fireEvent.click(screen.getByRole("button", { name: "Trust it instead" }));
    act(() => announceUnlockDismissed());
    act(() => workOpen(true));
    expect(useTrustStore.getState().asking).toBeNull();
  });

  it("asks nothing more when the vault opens after a plain Unlock", async () => {
    await runningChat();
    emit("chat-1", PAUSED);
    fireEvent.click(screen.getByRole("button", { name: "Unlock Work" }));
    act(() => workOpen(true));
    expect(useTrustStore.getState().asking).toBeNull();
  });

  it("does not offer trust for a team vault, which needs a team admin's allow, or for a vault already trusted", async () => {
    await runningChat();
    emit("chat-1", { ...PAUSED, vault: { id: "tv-1", name: "Northwind", kind: "team", path: null } } as ChatEvent);
    expect(screen.getByRole("button", { name: "Unlock Northwind" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Trust it instead" })).toBeNull();
    useTrustStore.setState({ trusted: [{ vaultId: "lin-work", kind: "personal", path: WORK.path, grantedAt: 1, accountId: null, usedAt: null }] });
    emit("chat-1", PAUSED);
    expect(screen.getByRole("button", { name: "Unlock Work" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Trust it instead" })).toBeNull();
  });

  it("offers Continue once the vault is open again, which carries the chat on", async () => {
    await runningChat();
    emit("chat-1", PAUSED);
    act(() => workOpen(true));
    expect(bannerText()).toContain("Paused because Work was locked");
    expect(bannerText()).toContain("Work is open again.");
    expect(screen.queryByRole("button", { name: "Unlock Work" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_continue", { chatId: "chat-1" }));
    emit("chat-1", { type: "continued" });
    expect(banner()).toBeNull();
  });

  it("stays paused when the vault locks again before the app has answered Continue", async () => {
    await runningChat();
    emit("chat-1", PAUSED);
    act(() => workOpen(true));
    let answer!: () => void;
    invoke.mockImplementation(async (channel: string) => (channel === "chat_continue" ? new Promise<void>((resolve) => (answer = resolve)) : undefined));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_continue", { chatId: "chat-1" }));
    emit("chat-1", { type: "continued" });
    expect(banner()).toBeNull();
    act(() => workOpen(false));
    emit("chat-1", PAUSED);
    emit("chat-1", { type: "ended" });
    await act(async () => answer());
    expect(status()).toBe("paused");
    expect(bannerText()).toContain("Paused because Work is locked");
    expect(useChatStore.getState().transcript.ended).toBe(true);
  });

  it("carries on with a message typed while the vault is still locked", async () => {
    await runningChat();
    emit("chat-1", PAUSED);
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Do the other servers first." } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message" }), { key: "Enter" });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_continue", { chatId: "chat-1", text: "Do the other servers first." }));
  });

  it("a chat out of sight shows paused when opened again, read from its saved file", async () => {
    await runningChat();
    await act(() => useChatStore.getState().newChat());
    emit("chat-1", PAUSED);
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_saved_read") {
        const events: ChatEvent[] = [{ type: "conversation", id: "session-1", model: null }, { type: "user_message", text: "Patch the domain controller" }, PAUSED, { type: "ended" }];
        return { chat: { chatId: "chat-1", provider: "claude", events, skipped: 0, live: false } };
      }
      return undefined;
    });
    await act(() => useChatStore.getState().openChat("chat-1"));
    await waitFor(() => expect(bannerText()).toContain("Paused because Work is locked"));
  });
});

describe("the paused banner for a vault that locked elsewhere", () => {
  it("says why and that the sessions stay open", () => {
    const paused = { questions: [], sessions: [], lock: { vault: WORK, cause: "open_elsewhere" as const } };
    render(<ChatPausedBanner paused={paused} busy={false} vaultOpen={false} onContinue={() => {}} onUnlock={() => {}} />);
    expect(bannerText()).toContain("Paused because Work is locked");
    expect(bannerText()).toContain("Work was opened on another device, so it locked here. Its sessions stay open.");
  });

  it("offers Trust it instead only when trust can be given", () => {
    const paused = { questions: [], sessions: [], lock: { vault: WORK, cause: "locked" as const } };
    const trust = vi.fn();
    render(<ChatPausedBanner paused={paused} busy={false} vaultOpen={false} onContinue={() => {}} onUnlock={() => {}} onTrust={trust} />);
    fireEvent.click(screen.getByRole("button", { name: "Trust it instead" }));
    expect(trust).toHaveBeenCalled();
  });
});

describe("a chat in view that a paired phone continues", () => {
  const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });

  it("paused: the banner goes and the text not sent yet stays", async () => {
    await runningChat();
    emit("chat-1", PAUSED);
    fireEvent.change(box(), { target: { value: "Do the other servers first." } });
    emit("chat-1", { type: "continued" });
    expect(banner()).toBeNull();
    expect(status()).toBe("ready");
    expect(box().value).toBe("Do the other servers first.");
    expect(box()).toBeEnabled();
  });

  it("ended: Continue goes, the box takes messages, and the text typed before it ended stays", async () => {
    await runningChat();
    emit("chat-1", { type: "turn_ended", outcome: "done" });
    fireEvent.change(box(), { target: { value: "And the logs" } });
    emit("chat-1", { type: "ended" });
    expect(status()).toBe("ended");
    expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
    emit("chat-1", { type: "continued" });
    expect(status()).toBe("ready");
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    expect(box().value).toBe("And the logs");
    expect(box()).toBeEnabled();
  });
});
