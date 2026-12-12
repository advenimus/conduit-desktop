import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async (_channel: string, _args?: unknown): Promise<unknown> => undefined));
vi.mock("../electron", () => ({ invoke, listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));
const toast = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), success: vi.fn() }));
vi.mock("../../components/common/Toast", () => ({ toast }));
const confirmLockAll = vi.hoisted(() => vi.fn(async (_ids: readonly string[]) => true));
vi.mock("../../stores/lockWarningStore", () => ({ confirmLockAll }));
const closeActiveTab = vi.hoisted(() => vi.fn(() => false));
vi.mock("../closeTab", () => ({ closeActiveTab }));

import { closeTabOrWindow, lockAllVaultsAsked, mySessionCount, runMenuAction } from "../menuActions";
import { useChatListStore } from "../../stores/chatListStore";
import { useChatListUiStore } from "../../stores/chatListUiStore";
import { useMenuDialogStore } from "../../stores/menuDialogStore";
import { useOpenSessionsStore, type OpenSession } from "../../stores/openSessionsStore";
import { useShellStore } from "../../stores/shellStore";
import { useVaultStore } from "../../stores/vaultStore";

const session = (id: string, openedBy: OpenSession["openedBy"]): OpenSession => ({ sessionId: id, name: id, connectionType: "ssh", vault: null, entryId: null, openedBy, takenOver: false });
const MINE = session("mine", { kind: "manual" });
const CHATS = session("chat", { kind: "chat", chatId: "c-1", name: "Patch" });
const AGENT = session("agent", { kind: "external_agent", name: null });

beforeEach(() => {
  invoke.mockClear();
  toast.info.mockClear();
  confirmLockAll.mockClear();
  confirmLockAll.mockResolvedValue(true);
  closeActiveTab.mockReset();
  closeActiveTab.mockReturnValue(false);
  useMenuDialogStore.setState({ open: null });
  useOpenSessionsStore.setState({ sessions: [] });
  useShellStore.setState({ chatsOpen: true, vaultsOpen: true, railView: "chats", viewportWidth: 2000 });
  useChatListStore.setState({ view: "all" });
  useChatListUiStore.setState({ showScheduled: false });
});

describe("running a menu action", () => {
  it("answers false for an action the app handles itself", () => {
    expect(runMenuAction("settings")).toBe(false);
    expect(runMenuAction("new-vault")).toBe(false);
  });

  it("shows and hides the panes", () => {
    expect(runMenuAction("toggle-chats")).toBe(true);
    expect(useShellStore.getState().chatsOpen).toBe(false);
    runMenuAction("toggle-vaults");
    expect(useShellStore.getState().vaultsOpen).toBe(false);
    runMenuAction("toggle-chats");
    expect(useShellStore.getState().chatsOpen).toBe(true);
  });

  it("opens Needs you with the chats pane shown", () => {
    useShellStore.setState({ chatsOpen: false });
    runMenuAction("needs-you");
    expect(useShellStore.getState().chatsOpen).toBe(true);
    expect(useChatListStore.getState().view).toBe("needs_you");
  });

  it("opens the Scheduled view over the chat list, keeping the list's tab for when it closes", () => {
    useChatListStore.setState({ view: "needs_you" });
    runMenuAction("scheduled-chats");
    expect(useChatListStore.getState().view).toBe("needs_you");
    expect(useChatListUiStore.getState().showScheduled).toBe(true);
  });

  it("turns tab and split actions into the window's own events", () => {
    const heard: string[] = [];
    const names = ["conduit:new-terminal", "conduit:quick-connect", "conduit:next-tab", "conduit:prev-tab", "conduit:split-right", "conduit:split-down"];
    const listeners = names.map((n) => {
      const fn = () => heard.push(n);
      document.addEventListener(n, fn);
      return [n, fn] as const;
    });
    for (const a of ["new-terminal", "quick-connect", "next-tab", "previous-tab", "split-right", "split-down"]) runMenuAction(a);
    listeners.forEach(([n, fn]) => document.removeEventListener(n, fn));
    expect(heard).toEqual(names);
  });
});

describe("Sign Out and the keyboard list", () => {
  it("asks before signing out", () => {
    runMenuAction("sign-out");
    expect(useMenuDialogStore.getState().open).toBe("sign_out");
  });

  it("opens the keyboard shortcuts list", () => {
    runMenuAction("keyboard-shortcuts");
    expect(useMenuDialogStore.getState().open).toBe("keyboard_shortcuts");
  });
});

describe("Close My Sessions", () => {
  it("counts only the sessions the user opened", () => {
    expect(mySessionCount([MINE, CHATS, AGENT, session("mine-2", { kind: "manual" })])).toBe(2);
  });

  it("asks first when the user has sessions open", () => {
    useOpenSessionsStore.setState({ sessions: [MINE, CHATS] });
    runMenuAction("close-my-sessions");
    expect(useMenuDialogStore.getState().open).toBe("close_my_sessions");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("says so when only a chat's or an agent's sessions are open", () => {
    useOpenSessionsStore.setState({ sessions: [CHATS, AGENT] });
    runMenuAction("close-my-sessions");
    expect(useMenuDialogStore.getState().open).toBeNull();
    expect(toast.info).toHaveBeenCalledWith("You have no sessions open");
  });
});

describe("Cmd+W", () => {
  it("closes the open tab and leaves the window", () => {
    closeActiveTab.mockReturnValue(true);
    closeTabOrWindow();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("hides the window when no tab can close", () => {
    closeTabOrWindow();
    expect(invoke).toHaveBeenCalledWith("window_close");
  });

  it("is the close-tab menu action", () => {
    runMenuAction("close-tab");
    expect(closeActiveTab).toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith("window_close");
  });
});

describe("Lock All Vaults", () => {
  const lockAllVaults = vi.fn(async () => undefined);
  const open = (id: string) => ({ id, kind: "personal" as const, name: null, teamId: null, unlocked: true, lockedReason: null });

  beforeEach(() => {
    lockAllVaults.mockClear();
    useVaultStore.setState({ openVaults: [open("lin-1"), open("lin-2"), open("unreported:x")], lockAllVaults });
  });

  it("names every open vault in the question, then locks them all", async () => {
    await lockAllVaultsAsked();
    expect(confirmLockAll).toHaveBeenCalledWith(["lin-1", "lin-2"]);
    expect(lockAllVaults).toHaveBeenCalledTimes(1);
  });

  it("locks nothing when the user cancels at the warning", async () => {
    confirmLockAll.mockResolvedValue(false);
    await lockAllVaultsAsked();
    expect(lockAllVaults).not.toHaveBeenCalled();
  });

  it("does nothing with no vault open", async () => {
    useVaultStore.setState({ openVaults: [] });
    await lockAllVaultsAsked();
    expect(confirmLockAll).not.toHaveBeenCalled();
    expect(lockAllVaults).not.toHaveBeenCalled();
  });
});
