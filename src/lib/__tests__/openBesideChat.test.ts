/** A session card opens its session in a full tab beside the chat; the chat stays showing. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { findLeaf, getAllLeaves, useLayoutStore, type LayoutNode } from "../../stores/layoutStore";
import { useSessionStore, type Session } from "../../stores/sessionStore";
import { CHAT_SESSION_ID, HOME_SESSION_ID } from "../dashboardSessions";
import { ensurePinnedTabs } from "../openHome";
import { openBesideChat } from "../openBesideChat";
import { useVaultStore } from "../../stores/vaultStore";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

const C = CHAT_SESSION_ID;
const RDP: Session = { id: "s-rdp", type: "rdp", title: "hd-dc01", status: "connected" };
const DC = { sessionId: "s-rdp", name: "hd-dc01", connectionType: "rdp" };

const layout = () => useLayoutStore.getState();

beforeEach(() => {
  useSessionStore.getState().clearAll();
  layout().resetLayout();
  useVaultStore.setState({ isUnlocked: true });
  ensurePinnedTabs();
});

describe("openBesideChat", () => {
  it("moves a session out of the chat's pane into a pane beside it, and keeps the chat showing", () => {
    useSessionStore.getState().addSession(RDP);
    const chatPane = getAllLeaves(layout().root)[0].id;
    layout().setActiveSessionInPane(chatPane, C);

    openBesideChat(DC);

    const [left, right] = getAllLeaves(layout().root);
    expect(left).toMatchObject({ id: chatPane, sessionIds: [C, HOME_SESSION_ID], activeSessionId: C });
    expect(right).toMatchObject({ sessionIds: ["s-rdp"], activeSessionId: "s-rdp" });
    expect(layout().focusedPaneId).toBe(right.id);
  });

  it("brings a session already beside the chat to the front of its own pane", () => {
    const leaf = (id: string, sessionIds: string[], active: string): LayoutNode => ({ type: "leaf", id, sessionIds, activeSessionId: active });
    useSessionStore.getState().addSession(RDP);
    useSessionStore.getState().addSession({ id: "s-other", type: "ssh", title: "nas-01", status: "connected" });
    useLayoutStore.setState({
      root: { type: "branch", id: "br", direction: "horizontal", sizes: [50, 50], children: [leaf("pane-a", [C, HOME_SESSION_ID], C), leaf("pane-b", ["s-rdp", "s-other"], "s-other")] },
      focusedPaneId: "pane-a",
    });

    openBesideChat(DC);

    expect(findLeaf(layout().root, "pane-a")?.activeSessionId).toBe(C);
    expect(findLeaf(layout().root, "pane-b")?.activeSessionId).toBe("s-rdp");
    expect(layout().focusedPaneId).toBe("pane-b");
  });

  it("gives a session that has no tab one, beside the chat", () => {
    openBesideChat({ sessionId: "s-ssh", name: "nas-01", connectionType: "ssh" });

    expect(useSessionStore.getState().sessions.find((s) => s.id === "s-ssh")).toMatchObject({ type: "ssh", title: "nas-01", status: "connected" });
    const [left, right] = getAllLeaves(layout().root);
    expect(left.activeSessionId).toBe(C);
    expect(right).toMatchObject({ sessionIds: ["s-ssh"], activeSessionId: "s-ssh" });
  });
});
