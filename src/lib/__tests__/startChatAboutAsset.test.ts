/** "Start a chat about this asset" from a manual session or the asset's menu: a new chat in the Chat tab. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async (_cmd?: string): Promise<unknown> => undefined));
vi.mock("../electron", () => ({ invoke, listen: vi.fn(), listenSync: vi.fn(() => () => undefined) }));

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
  });

  it("limits the new chat's reach to the asset's own vault, not every open vault", async () => {
    await startChatAboutAsset(NAS);
    expect(useChatStore.getState().transcript.reach).toEqual({ kind: "chosen", vaults: [{ id: "v-1", name: "Personal" }] });
  });

  it("starts the chat on the main side with only that vault in reach", async () => {
    invoke.mockImplementation(async (cmd?: string) => (cmd === "chat_start" ? { chatId: "chat-9" } : undefined));
    await startChatAboutAsset(NAS);
    await useChatStore.getState().send("why is it slow?");
    expect(invoke).toHaveBeenCalledWith("chat_start", expect.objectContaining({ reach: ["v-1"], context: { kind: "asset", ...NAS } }));
  });

  it("keeps a team vault out of a chat about an asset in a personal vault", async () => {
    await startChatAboutAsset(NAS);
    const reach = useChatStore.getState().transcript.reach;
    expect(reach.kind === "chosen" && reach.vaults.map((v) => v.id)).toEqual(["v-1"]);
  });

  it("starts the new chat beside one that is still working, which keeps running", async () => {
    useChatStore.setState({ chatId: "chat-1", transcript: { ...initial.transcript, running: true } });
    await startChatAboutAsset(NAS);
    expect(useChatStore.getState()).toMatchObject({ chatId: null, context: { kind: "asset", ...NAS } });
    expect(useChatStore.getState().parked["chat-1"]?.transcript.running).toBe(true);
    expect(firstPane().activeSessionId).toBe(CHAT_SESSION_ID);
    expect(invoke).not.toHaveBeenCalledWith("chat_close", expect.anything());
  });
});

describe("what a chat can be started about", () => {
  it("is an asset: an entry you connect to, never a credential, document or command", () => {
    expect(["ssh", "rdp", "vnc", "web"].every(isAsset)).toBe(true);
    expect(["credential", "document", "command", undefined].some(isAsset)).toBe(false);
  });
});
