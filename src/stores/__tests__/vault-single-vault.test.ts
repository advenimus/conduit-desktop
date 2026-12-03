/**
 * Characterisation: the renderer vault store holds one vault. Tests under "single-vault rule"
 * describe behaviour the multi-vault work changes on purpose; the rest must keep passing for
 * the one-vault case.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useVaultStore } from "../vaultStore";
import { useSessionStore, type Session } from "../sessionStore";

const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();
const SHELL: Session = { id: "s-shell", type: "local_shell", title: "Terminal", status: "connected" };

const channels = () => invoke.mock.calls.map(([ch]) => ch);

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (ch) => (ch === "credential_list" || ch.startsWith("team_") ? [] : null));
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
  useSessionStore.setState({ sessions: [SHELL], activeSessionId: SHELL.id });
  useVaultStore.setState({
    isUnlocked: true,
    vaultType: "personal",
    teamVaultId: null,
    lockedReason: null,
    showVaultHub: false,
    currentVaultPath: "/vaults/mine.conduit",
  });
});

const tabIds = () => useSessionStore.getState().sessions.map((s) => s.id);

describe("lock in the vault store", () => {
  it("Lock asks the main process to lock, closes the tabs and goes to the hub", async () => {
    await useVaultStore.getState().lockVault();
    expect(channels()).toEqual(["vault_lock"]);
    expect(tabIds()).not.toContain(SHELL.id);
    expect(useVaultStore.getState()).toMatchObject({ isUnlocked: false, lockedReason: null, showVaultHub: true });
  });

  it("a soft lock keeps the tabs open and records why", () => {
    useVaultStore.getState().setSoftLocked("open_elsewhere");
    expect(tabIds()).toEqual([SHELL.id]);
    expect(useVaultStore.getState()).toMatchObject({ isUnlocked: false, lockedReason: "open_elsewhere", showVaultHub: false });
    expect(channels()).toEqual([]);
  });

  it("a lock the main process made (idle, screen lock, window close) clears the reason and shows the hub", () => {
    useVaultStore.setState({ lockedReason: "open_elsewhere" });
    useVaultStore.getState().setLocked();
    expect(useVaultStore.getState()).toMatchObject({ isUnlocked: false, lockedReason: null, showVaultHub: true });
  });
});

describe("several vaults open (replaces: the store holds one vault)", () => {
  it("opening a team vault puts it in front, keeps the tabs and never locks the personal vault", async () => {
    await useVaultStore.getState().openTeamVault("tv-1");
    expect(channels()[0]).toBe("team_vault_open");
    expect(channels()).not.toContain("vault_lock");
    expect(tabIds()).toEqual([SHELL.id]);
    expect(useVaultStore.getState()).toMatchObject({ isUnlocked: true, vaultType: "team", teamVaultId: "tv-1" });
  });

  it("closing the team vault asks the main process what is still open; with nothing open, the hub shows", async () => {
    useVaultStore.setState({ vaultType: "team", teamVaultId: "tv-1" });
    invoke.mockImplementation(async (ch) => (ch === "open_vaults_list" ? { vaults: [], activeId: null } : null));
    await useVaultStore.getState().closeTeamVault();
    expect(channels()).toEqual(["team_vault_close", "open_vaults_list"]);
    expect(useVaultStore.getState()).toMatchObject({ isUnlocked: false, vaultType: "personal", teamVaultId: null, showVaultHub: true });
  });

  it("one unlocked flag covers whichever vault is open: a system lock with a team vault open keeps the team type", () => {
    useVaultStore.setState({ vaultType: "team", teamVaultId: "tv-1" });
    useVaultStore.getState().setLocked();
    expect(useVaultStore.getState()).toMatchObject({ isUnlocked: false, vaultType: "team", teamVaultId: "tv-1" });
  });
});
