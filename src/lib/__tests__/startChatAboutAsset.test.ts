/** "Start a chat about this asset" from a manual session or the asset's menu: a new chat in the Chat tab. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../electron", () => ({ invoke, listen: vi.fn(), listenSync: vi.fn(() => () => undefined) }));
const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() }));
vi.mock("../../components/common/Toast", () => ({ toast }));

import { isAsset, startChatAboutAsset } from "../startChatAboutAsset";
import { useChatStore } from "../../stores/chatStore";
import { getAllLeaves, useLayoutStore } from "../../stores/layoutStore";
import { useSessionStore } from "../../stores/sessionStore";
import { useVaultStore } from "../../stores/vaultStore";
import { CHAT_SESSION_ID } from "../dashboardSessions";

const NAS = { asset: { id: "e-1", name: "nas-01", type: "ssh" }, vault: { id: "v-1", name: "Personal" } };
const initial = useChatStore.getState();
const firstPane = () => getAllLeaves(useLayoutStore.getState().root)[0];

beforeEach(() => {
  vi.clearAllMocks();
  useChatStore.setState(initial, true);
  useSessionStore.getState().clearAll();
  useLayoutStore.getState().resetLayout();
  useVaultStore.setState({ isUnlocked: true });
});

describe("start a chat about this asset", () => {
  it("opens the Chat tab on a new chat about the asset", async () => {
    await startChatAboutAsset(NAS);
    expect(useChatStore.getState().context).toEqual({ kind: "asset", ...NAS });
    expect(firstPane().activeSessionId).toBe(CHAT_SESSION_ID);
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("says why when the open chat is still working, and shows that chat", async () => {
    useChatStore.setState({ chatId: "chat-1", transcript: { ...initial.transcript, running: true } });
    await startChatAboutAsset(NAS);
    expect(useChatStore.getState().chatId).toBe("chat-1");
    expect(useChatStore.getState().context).toBeNull();
    expect(firstPane().activeSessionId).toBe(CHAT_SESSION_ID);
    expect(toast.info).toHaveBeenCalledWith("The open chat is still working", "Wait for its reply or stop it, then start the chat about nas-01.");
  });
});

describe("what a chat can be started about", () => {
  it("is an asset: an entry you connect to, never a credential, document or command", () => {
    expect(["ssh", "rdp", "vnc", "web"].every(isAsset)).toBe(true);
    expect(["credential", "document", "command", undefined].some(isAsset)).toBe(false);
  });
});
