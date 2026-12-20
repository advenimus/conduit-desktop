import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensurePinnedTabs, installPinnedTabGuard, openHome } from "../openHome";
import { CHAT_SESSION_ID, HOME_SESSION_ID } from "../dashboardSessions";
import { useSessionStore, type Session } from "../../stores/sessionStore";
import { findLeaf, getAllLeaves, useLayoutStore } from "../../stores/layoutStore";
import { selectVaultsVisible, useShellStore } from "../../stores/shellStore";
import { useVaultStore } from "../../stores/vaultStore";
import type { OpenVaultView } from "../../stores/open-vault-list";

// Stores read settings through window.electron while these modules load.
vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

const SHELL: Session = { id: "s-shell", type: "local_shell", title: "Terminal", status: "connected" };
const WEB: Session = { id: "s-web", type: "web", title: "Intranet", status: "connected" };

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));

const VAULT_IPC: Record<string, unknown> = {
  vault_open: { filePath: "/vaults/other.conduit", exists: true },
  vault_create: "/vaults/new.conduit",
  settings_get: { recent_vaults: [] },
  vault_is_network_path: false,
};

function stubVaultIpc() {
  Object.assign(globalThis, {
    electron: { invoke: async (channel: string) => VAULT_IPC[channel] ?? null, on: () => () => undefined },
  });
}
const sessionIds = () => useSessionStore.getState().sessions.map((s) => s.id);
const firstPane = () => getAllLeaves(useLayoutStore.getState().root)[0];

function openVaultView(id: string, unlocked = true): OpenVaultView {
  return { id, kind: "personal", name: null, teamId: null, path: `/vaults/${id}.conduit`, unlocked, lockedReason: null };
}

function setUnlocked(isUnlocked: boolean) {
  useVaultStore.setState({
    isUnlocked,
    openVaults: isUnlocked ? [openVaultView("L1")] : [],
    activeVaultId: isUnlocked ? "L1" : null,
  });
}

beforeEach(() => {
  useSessionStore.getState().clearAll();
  useLayoutStore.getState().resetLayout();
  setUnlocked(true);
});

describe("ensurePinnedTabs", () => {
  it("adds the chat then Home at the front of the first pane, even when another pane has focus", () => {
    useSessionStore.getState().addSession(SHELL);
    useLayoutStore.getState().splitPane(firstPane().id, "horizontal");
    const [left, right] = getAllLeaves(useLayoutStore.getState().root);
    useLayoutStore.getState().setFocusedPane(right.id);

    ensurePinnedTabs();

    expect(sessionIds()).toContain(HOME_SESSION_ID);
    expect(findLeaf(useLayoutStore.getState().root, left.id)?.sessionIds).toEqual([HOME_SESSION_ID, CHAT_SESSION_ID, "s-shell"]);
    expect(findLeaf(useLayoutStore.getState().root, right.id)?.sessionIds).toEqual([]);
    expect(useSessionStore.getState().sessions.find((s) => s.id === HOME_SESSION_ID)).toEqual({
      id: HOME_SESSION_ID,
      type: "dashboard",
      title: "Home",
      status: "connected",
    });
  });

  it("adds the chat and Home once", () => {
    ensurePinnedTabs();
    ensurePinnedTabs();
    expect(sessionIds()).toEqual([CHAT_SESSION_ID, HOME_SESSION_ID]);
  });

  it("adds only the chat, and brings it to front, while no vault is open", () => {
    setUnlocked(false);
    ensurePinnedTabs();
    expect(sessionIds()).toEqual([CHAT_SESSION_ID]);
    expect(firstPane().activeSessionId).toBe(CHAT_SESSION_ID);
    expect(useSessionStore.getState().activeSessionId).toBe(CHAT_SESSION_ID);
  });

  it("adds Home after an unlock but leaves the chat in front", () => {
    setUnlocked(false);
    ensurePinnedTabs();
    setUnlocked(true);
    ensurePinnedTabs();
    expect(sessionIds()).toEqual([CHAT_SESSION_ID, HOME_SESSION_ID]);
    expect(firstPane().activeSessionId).toBe(CHAT_SESSION_ID);
    expect(useSessionStore.getState().activeSessionId).toBe(CHAT_SESSION_ID);
  });

  it("puts a missing chat right after Home, not behind the session tabs", () => {
    ensurePinnedTabs();
    useSessionStore.getState().addSession(SHELL);
    useSessionStore.getState().clearAll();
    useSessionStore.getState().addSession({ id: HOME_SESSION_ID, type: "dashboard", title: "Home", status: "connected" });
    useSessionStore.getState().addSession(SHELL);

    ensurePinnedTabs();

    expect(firstPane().sessionIds).toEqual([HOME_SESSION_ID, CHAT_SESSION_ID, "s-shell"]);
  });

  it("adds no Home while every open vault is locked", () => {
    useVaultStore.setState({ openVaults: [openVaultView("L1", false)] });
    ensurePinnedTabs();
    expect(sessionIds()).toEqual([CHAT_SESSION_ID]);
  });
});

describe("openHome", () => {
  it("creates Home when it is missing and makes it the active tab", () => {
    useSessionStore.getState().addSession(SHELL);
    openHome();
    expect(firstPane().sessionIds).toEqual([HOME_SESSION_ID, CHAT_SESSION_ID, "s-shell"]);
    expect(firstPane().activeSessionId).toBe(HOME_SESSION_ID);
    expect(useSessionStore.getState().activeSessionId).toBe(HOME_SESSION_ID);
  });

  it("focuses an existing Home in another pane", () => {
    ensurePinnedTabs();
    useSessionStore.getState().addSession(SHELL);
    useLayoutStore.getState().splitPane(firstPane().id, "horizontal", "s-shell");
    const [left, right] = getAllLeaves(useLayoutStore.getState().root);
    expect(useLayoutStore.getState().focusedPaneId).toBe(right.id);

    openHome();

    expect(useLayoutStore.getState().focusedPaneId).toBe(left.id);
    expect(useSessionStore.getState().activeSessionId).toBe(HOME_SESSION_ID);
  });

  it("leaves the vault panel open", () => {
    useShellStore.setState({ vaultsOpen: true, chatsOpen: true, viewportWidth: 1440, vaultWidth: 288 });
    openHome();
    expect(selectVaultsVisible(useShellStore.getState())).toBe(true);
  });

  it("focuses the chat while no vault is open, since Home is not there", () => {
    setUnlocked(false);
    openHome();
    expect(sessionIds()).toEqual([CHAT_SESSION_ID]);
    expect(useSessionStore.getState().activeSessionId).toBe(CHAT_SESSION_ID);
  });
});

describe("installPinnedTabGuard", () => {
  let uninstall: (() => void) | null = null;

  afterEach(() => {
    uninstall?.();
    uninstall = null;
  });

  it("adds the chat at once and Home when a vault unlocks, with the chat staying in front", async () => {
    setUnlocked(false);
    uninstall = installPinnedTabGuard();
    await flush();
    expect(sessionIds()).toEqual([CHAT_SESSION_ID]);

    setUnlocked(true);
    await flush();
    expect(sessionIds()).toEqual([CHAT_SESSION_ID, HOME_SESSION_ID]);
    expect(firstPane().sessionIds).toEqual([HOME_SESSION_ID, CHAT_SESSION_ID]);
    expect(firstPane().activeSessionId).toBe(CHAT_SESSION_ID);
  });

  it("puts Home back after clearAll and resetLayout while the vault stays unlocked", async () => {
    uninstall = installPinnedTabGuard();
    await flush();
    useSessionStore.getState().addSession(SHELL);
    useSessionStore.getState().addSession(WEB);

    useSessionStore.getState().clearAll();
    useLayoutStore.getState().resetLayout();
    await flush();

    expect(sessionIds()).toEqual([CHAT_SESSION_ID, HOME_SESSION_ID]);
    expect(firstPane().sessionIds).toEqual([HOME_SESSION_ID, CHAT_SESSION_ID]);
    expect(firstPane().activeSessionId).toBe(CHAT_SESSION_ID);
  });

  it("keeps only the chat after lockAllVaults, which clears the sessions before it locks", async () => {
    uninstall = installPinnedTabGuard();
    await flush();
    useSessionStore.getState().addSession(SHELL);

    await useVaultStore.getState().lockAllVaults();
    await flush();

    expect(useVaultStore.getState().isUnlocked).toBe(false);
    expect(sessionIds()).toEqual([CHAT_SESSION_ID]);
    expect(firstPane().sessionIds).toEqual([CHAT_SESSION_ID]);
  });

  it("brings back only the chat and Home after lock and unlock", async () => {
    uninstall = installPinnedTabGuard();
    await flush();
    useSessionStore.getState().addSession(SHELL);
    await useVaultStore.getState().lockAllVaults();
    await flush();

    setUnlocked(true);
    await flush();

    expect(sessionIds()).toEqual([CHAT_SESSION_ID, HOME_SESSION_ID]);
    expect(firstPane().sessionIds).toEqual([HOME_SESSION_ID, CHAT_SESSION_ID]);
  });

  it("keeps the tabs during openVault, since choosing another file closes no open vault, and adds no second Home", async () => {
    stubVaultIpc();
    uninstall = installPinnedTabGuard();
    await flush();
    useSessionStore.getState().addSession(SHELL);

    await useVaultStore.getState().openVault("/vaults/other.conduit");
    await flush();

    expect(useVaultStore.getState().isUnlocked).toBe(false);
    expect(sessionIds()).toEqual([CHAT_SESSION_ID, HOME_SESSION_ID, SHELL.id]);
  });

  it("ends createVault with Home from a locked vault, and keeps the open vault's tabs beside one Home", async () => {
    stubVaultIpc();
    setUnlocked(false);
    uninstall = installPinnedTabGuard();
    await useVaultStore.getState().createVault("/vaults/new.conduit", "pw");
    await flush();
    expect(sessionIds()).toEqual([CHAT_SESSION_ID, HOME_SESSION_ID]);
    expect(firstPane().sessionIds).toEqual([HOME_SESSION_ID, CHAT_SESSION_ID]);

    useSessionStore.getState().addSession(SHELL);
    await useVaultStore.getState().createVault("/vaults/second.conduit", "pw");
    await flush();
    expect(sessionIds()).toEqual([CHAT_SESSION_ID, HOME_SESSION_ID, SHELL.id]);
  });

  it("waits out a missing sessions list without throwing, then adds Home", async () => {
    uninstall = installPinnedTabGuard();
    await flush();
    expect(() => useSessionStore.setState({ sessions: null as never })).not.toThrow();
    await flush();
    expect(useSessionStore.getState().sessions).toBeNull();
    useSessionStore.setState({ sessions: [] });
    await flush();
    expect(sessionIds()).toEqual([CHAT_SESSION_ID, HOME_SESSION_ID]);
  });

  it("stops after uninstall", async () => {
    setUnlocked(false);
    installPinnedTabGuard()();
    setUnlocked(true);
    await flush();
    expect(sessionIds()).toEqual([]);
  });
});
