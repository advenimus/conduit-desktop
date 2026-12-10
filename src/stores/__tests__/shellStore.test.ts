import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

type ShellModule = typeof import("../shellStore");
type Listener = [EventTarget, string, EventListenerOrEventListenerObject];

const moduleListeners: Listener[] = [];

function setWindowWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true, writable: true });
}

// A fresh import is a fresh app start: the store reads what the last run saved.
async function loadStore(): Promise<ShellModule> {
  vi.resetModules();
  const docSpy = vi.spyOn(document, "addEventListener");
  const winSpy = vi.spyOn(window, "addEventListener");
  try {
    return await import("../shellStore");
  } finally {
    for (const [target, spy] of [[document, docSpy], [window, winSpy]] as const) {
      for (const [type, fn] of spy.mock.calls) moduleListeners.push([target, type, fn]);
      spy.mockRestore();
    }
  }
}

beforeEach(() => {
  localStorage.clear();
  setWindowWidth(1440);
});

afterEach(() => {
  for (const [target, type, fn] of moduleListeners.splice(0)) target.removeEventListener(type, fn);
});

describe("shell layout on a wide window", () => {
  it("shows chats on the left and vaults on the right", async () => {
    const { useShellStore, selectLeftPane, selectVaultsVisible, selectFolded } = await loadStore();
    const s = useShellStore.getState();
    expect(selectFolded(s)).toBe(false);
    expect(selectLeftPane(s)).toBe("chats");
    expect(selectVaultsVisible(s)).toBe(true);
    expect(s.vaultWidth).toBe(288);
  });

  it("hides and shows each side pane on its own", async () => {
    const { useShellStore, selectLeftPane, selectVaultsVisible } = await loadStore();
    useShellStore.getState().toggleChats();
    expect(selectLeftPane(useShellStore.getState())).toBeNull();
    useShellStore.getState().toggleVaults();
    expect(selectVaultsVisible(useShellStore.getState())).toBe(false);
    useShellStore.getState().toggleChats();
    useShellStore.getState().toggleVaults();
    expect(selectLeftPane(useShellStore.getState())).toBe("chats");
    expect(selectVaultsVisible(useShellStore.getState())).toBe(true);
  });
});

describe("folding into one rail", () => {
  it("folds both side panes into one rail when the sessions would get less than 480px", async () => {
    // 272 chats + 288 vaults + 480 sessions = 1040
    setWindowWidth(1040);
    const shell = await loadStore();
    expect(shell.selectFolded(shell.useShellStore.getState())).toBe(false);
    shell.useShellStore.getState().setViewportWidth(1039);
    const s = shell.useShellStore.getState();
    expect(shell.selectFolded(s)).toBe(true);
    expect(shell.selectLeftPane(s)).toBe("rail");
  });

  it("counts the AI panel as room the sessions lose", async () => {
    setWindowWidth(1280);
    const shell = await loadStore();
    shell.useShellStore.getState().setRightPanelWidth(404);
    expect(shell.selectFolded(shell.useShellStore.getState())).toBe(true);
  });

  it("keeps the vault tree in view when opening the AI panel is what folds the panes", async () => {
    setWindowWidth(1440);
    const { useShellStore, selectFolded, selectVaultsVisible } = await loadStore();
    expect(useShellStore.getState().railView).toBe("chats");
    useShellStore.getState().setRightPanelWidth(404);
    const s = useShellStore.getState();
    expect(selectFolded(s)).toBe(true);
    expect(s.railView).toBe("vaults");
    expect(selectVaultsVisible(s)).toBe(true);
  });

  it("leaves the rail's view alone when the panes were folded before the AI panel opened", async () => {
    setWindowWidth(1024);
    const { useShellStore } = await loadStore();
    useShellStore.getState().setRightPanelWidth(404);
    expect(useShellStore.getState().railView).toBe("chats");
  });

  it("does not fold while only one side pane is open", async () => {
    setWindowWidth(1024);
    const shell = await loadStore();
    shell.useShellStore.getState().toggleChats();
    const s = shell.useShellStore.getState();
    expect(shell.selectFolded(s)).toBe(false);
    expect(shell.selectLeftPane(s)).toBeNull();
    expect(shell.selectVaultsVisible(s)).toBe(true);
  });

  it("switches the rail between chats and vaults", async () => {
    setWindowWidth(1024);
    const { useShellStore, selectVaultsVisible } = await loadStore();
    expect(useShellStore.getState().railView).toBe("chats");
    expect(selectVaultsVisible(useShellStore.getState())).toBe(false);
    useShellStore.getState().setRailView("vaults");
    expect(selectVaultsVisible(useShellStore.getState())).toBe(true);
  });

  it("shows vaults in the rail when asked to show or toggle vaults", async () => {
    setWindowWidth(1024);
    const { useShellStore, selectVaultsVisible, selectLeftPane } = await loadStore();
    useShellStore.getState().showVaults();
    expect(selectVaultsVisible(useShellStore.getState())).toBe(true);
    useShellStore.getState().setRailView("chats");
    useShellStore.getState().toggleVaults();
    expect(useShellStore.getState().railView).toBe("vaults");
    useShellStore.getState().toggleVaults();
    const s = useShellStore.getState();
    expect(selectVaultsVisible(s)).toBe(false);
    expect(selectLeftPane(s)).toBe("chats");
  });

  it("hides the whole rail, and opening one pane again picks it in the rail", async () => {
    setWindowWidth(1024);
    const { useShellStore, selectLeftPane, selectVaultsVisible } = await loadStore();
    useShellStore.getState().hideRail();
    expect(selectLeftPane(useShellStore.getState())).toBeNull();
    expect(selectVaultsVisible(useShellStore.getState())).toBe(false);
    useShellStore.getState().toggleChats();
    useShellStore.getState().toggleVaults();
    const s = useShellStore.getState();
    expect(selectLeftPane(s)).toBe("rail");
    expect(s.railView).toBe("vaults");
  });
});

describe("vault panel width", () => {
  it("drags wider, but never past the room the sessions need", async () => {
    setWindowWidth(1440);
    const { useShellStore } = await loadStore();
    useShellStore.getState().setVaultWidth(400);
    expect(useShellStore.getState().vaultWidth).toBe(400);
    // 1440 - 272 chats - 480 sessions = 688, capped at 560
    useShellStore.getState().setVaultWidth(900);
    expect(useShellStore.getState().vaultWidth).toBe(560);
    useShellStore.getState().setVaultWidth(300);
    useShellStore.getState().setViewportWidth(1200);
    useShellStore.getState().setVaultWidth(900);
    expect(useShellStore.getState().vaultWidth).toBe(448);
    useShellStore.getState().setVaultWidth(100);
    expect(useShellStore.getState().vaultWidth).toBe(240);
  });

  it("gives the rail the vault panel's width, dragged against the sessions alone", async () => {
    setWindowWidth(1024);
    const { useShellStore, selectSideWidths } = await loadStore();
    useShellStore.getState().setVaultWidth(900);
    // 1024 - 480 sessions = 544
    expect(useShellStore.getState().vaultWidth).toBe(544);
    expect(selectSideWidths(useShellStore.getState())).toEqual({ left: 544, right: 0 });
  });

  it("keeps the saved width, and which panes were open, after a restart", async () => {
    let shell = await loadStore();
    shell.useShellStore.getState().setVaultWidth(420);
    shell.useShellStore.getState().saveVaultWidth();
    shell.useShellStore.getState().toggleChats();
    shell.useShellStore.getState().setRailView("vaults");

    shell = await loadStore();
    const s = shell.useShellStore.getState();
    expect(s.vaultWidth).toBe(420);
    expect(s.chatsOpen).toBe(false);
    expect(s.vaultsOpen).toBe(true);
    expect(s.railView).toBe("vaults");
  });

  it("ignores a damaged saved width", async () => {
    localStorage.setItem("conduit:vault-panel-width", "wide");
    const { useShellStore } = await loadStore();
    expect(useShellStore.getState().vaultWidth).toBe(288);
  });
});

describe("room for the AI panel", () => {
  it("lets the AI panel grow only until the sessions keep 480px", async () => {
    setWindowWidth(1440);
    const { useShellStore, maxRightPanelWidth } = await loadStore();
    useShellStore.getState().setRightPanelWidth(304);
    // 1440 - 272 - 288 - 480 = 400 for the AI panel
    expect(maxRightPanelWidth(useShellStore.getState(), 804)).toBe(400);
    useShellStore.getState().toggleChats();
    expect(maxRightPanelWidth(useShellStore.getState(), 804)).toBe(672);
    expect(maxRightPanelWidth(useShellStore.getState(), 500)).toBe(500);
  });
});

describe("shortcuts and requests from other screens", () => {
  it("shows or hides vaults on the toggle event", async () => {
    const { useShellStore, selectVaultsVisible } = await loadStore();
    document.dispatchEvent(new CustomEvent("conduit:toggle-vault-panel"));
    expect(selectVaultsVisible(useShellStore.getState())).toBe(false);
  });

  it("follows the window width", async () => {
    const { useShellStore } = await loadStore();
    setWindowWidth(1100);
    window.dispatchEvent(new Event("resize"));
    expect(useShellStore.getState().viewportWidth).toBe(1100);
  });
});
