/** The open chat's tab is always the first tab of the first pane; Home and the session tabs follow it. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { findLeaf, getAllLeaves, useLayoutStore, type LayoutNode } from "../layoutStore";
import { useSessionStore, type Session } from "../sessionStore";
import { CHAT_SESSION_ID, HOME_SESSION_ID } from "../../lib/dashboardSessions";
import { ensurePinnedTabs, installPinnedTabGuard } from "../../lib/openHome";
import { useVaultStore } from "../vaultStore";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

const C = CHAT_SESSION_ID;
const H = HOME_SESSION_ID;
const SHELL: Session = { id: "s-shell", type: "local_shell", title: "Terminal", status: "connected" };
const RDP: Session = { id: "s-rdp", type: "rdp", title: "hd-dc01", status: "connected" };

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));
const firstPane = () => getAllLeaves(useLayoutStore.getState().root)[0];
const paneIds = (paneId: string) => findLeaf(useLayoutStore.getState().root, paneId)?.sessionIds;

function leaf(id: string, sessionIds: string[]): LayoutNode {
  return { type: "leaf", id, sessionIds, activeSessionId: sessionIds[0] ?? null };
}

function setVaultUnlocked(unlocked: boolean) {
  useVaultStore.setState({
    isUnlocked: unlocked,
    openVaults: unlocked ? [{ id: "L1", kind: "personal", name: null, teamId: null, path: "/v.conduit", unlocked: true, lockedReason: null }] : [],
    activeVaultId: unlocked ? "L1" : null,
  });
}

beforeEach(() => {
  useSessionStore.getState().clearAll();
  useLayoutStore.getState().resetLayout();
  setVaultUnlocked(true);
});

describe("the chat tab", () => {
  it("comes right after Home, before every session tab", () => {
    useSessionStore.getState().addSession(SHELL);
    ensurePinnedTabs();
    useSessionStore.getState().addSession(RDP);

    expect(paneIds(firstPane().id)).toEqual([H, C, "s-shell", "s-rdp"]);
    expect(useSessionStore.getState().sessions.find((s) => s.id === C)).toMatchObject({ type: "chat", title: "Chat" });
  });

  it("is added once, with Home, whenever a vault is unlocked", async () => {
    const stop = installPinnedTabGuard();
    await flush();
    expect(paneIds(firstPane().id)).toEqual([H, C]);
    useSessionStore.getState().clearAll();
    useLayoutStore.getState().resetLayout();
    await flush();
    expect(paneIds(firstPane().id)).toEqual([H, C]);
    stop();
  });

  it("is there with no vault open, and Home is not", () => {
    setVaultUnlocked(false);
    ensurePinnedTabs();
    expect(useSessionStore.getState().sessions.map((x) => x.id)).toEqual([C]);
    expect(paneIds(firstPane().id)).toEqual([C]);
  });

  it("cannot be closed, removed, renamed away or moved out of its place", async () => {
    ensurePinnedTabs();
    useSessionStore.getState().addSession(SHELL);
    await useSessionStore.getState().closeSession(C);
    useSessionStore.getState().removeSession(C);
    useSessionStore.getState().replaceSessionId(C, "other");
    useLayoutStore.getState().reorderSessionInPane(firstPane().id, 0, 2);
    useLayoutStore.getState().reorderSessionInPane(firstPane().id, 2, 0);

    expect(paneIds(firstPane().id)).toEqual([H, C, "s-shell"]);
    expect(useSessionStore.getState().sessions.map((s) => s.id)).toContain(C);
  });

  it("stays in the first pane: it does not move or split into another pane", () => {
    useLayoutStore.setState({
      root: { type: "branch", id: "br", direction: "horizontal", sizes: [50, 50], children: [leaf("pane-a", [H, C, "a"]), leaf("pane-b", ["b"])] },
      focusedPaneId: "pane-a",
    });
    const before = useLayoutStore.getState().root;
    useLayoutStore.getState().moveSessionToPane(C, "pane-b");
    useLayoutStore.getState().moveSessionToNewSplit(C, "pane-a", "horizontal");
    useLayoutStore.getState().splitPane("pane-a", "horizontal", C);
    expect(useLayoutStore.getState().root).toBe(before);
  });
});

describe("a chat beside a full session tab", () => {
  it("splitting a session to the right keeps the chat showing in the left pane", () => {
    ensurePinnedTabs();
    useSessionStore.getState().addSession(RDP);
    const left = firstPane().id;
    useLayoutStore.getState().setActiveSessionInPane(left, C);

    useLayoutStore.getState().splitPane(left, "horizontal", "s-rdp");

    const [chatPane, sessionPane] = getAllLeaves(useLayoutStore.getState().root);
    expect(chatPane).toMatchObject({ id: left, sessionIds: [H, C], activeSessionId: C });
    expect(sessionPane).toMatchObject({ sessionIds: ["s-rdp"], activeSessionId: "s-rdp" });
  });
});
