import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EntryMeta } from "../../types/entry";

const invoke = vi.fn();
vi.mock("../../lib/electron", () => ({ invoke: (...args: unknown[]) => invoke(...args), listen: vi.fn(async () => () => undefined) }));
vi.mock("../../components/common/Toast", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("../../components/sessions/TerminalView", () => ({ disposeTerminalEntry: vi.fn() }));

const { useEntryStore } = await import("../entryStore");
const { useVaultStore } = await import("../vaultStore");
const { useTierStore } = await import("../tierStore");
const { dashboardApi } = await import("../../lib/dashboardApi");
const { vaultInvoke } = await import("../../lib/vaultInvoke");

const ENTRY = { id: "e1", name: "Web server", entry_type: "ssh", folder_id: null, parent_entry_id: null, config: {} } as unknown as EntryMeta;

/** Two vaults open; `front` is the one the window shows. */
function show(front: string) {
  useVaultStore.setState({
    openVaults: [
      { id: "lin-A", kind: "personal", name: null, teamId: null, unlocked: true, lockedReason: null },
      { id: "tv-clinic", kind: "team", name: "Clinic", teamId: "team-1", unlocked: true, lockedReason: null },
    ],
    activeVaultId: front,
  });
}

const sentTo = (channel: string) => invoke.mock.calls.filter((c) => c[0] === channel).map((c) => (c[1] as { vaultId?: unknown } | undefined)?.vaultId);

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "entry_list" || cmd === "folder_list" || cmd === "credential_list") return [];
    if (cmd === "entry_move" || cmd === "entry_update" || cmd === "entry_create" || cmd === "entry_duplicate") return { ...ENTRY };
    if (cmd === "folder_move" || cmd === "folder_create" || cmd === "folder_update") return { id: "f1", name: "Servers", parent_id: null };
    if (cmd === "credential_create" || cmd === "credential_update") return { id: "c1", name: "Login" };
    return null;
  });
  useTierStore.setState({ canCreateEntry: () => true, isEntryLocked: () => false } as never);
  useEntryStore.setState({ entries: [ENTRY], hiddenEntries: [], folders: [{ id: "f1", name: "Servers", parent_id: null }] } as never);
  show("tv-clinic");
});

const STORE_CALLS: [string, string, () => Promise<unknown>][] = [
  ["lists entries", "entry_list", () => useEntryStore.getState().loadAll()],
  ["lists folders", "folder_list", () => useEntryStore.getState().loadAll()],
  ["creates an entry", "entry_create", () => useEntryStore.getState().createEntry({ name: "New", entry_type: "ssh" } as never)],
  ["duplicates an entry", "entry_duplicate", () => useEntryStore.getState().duplicateEntry("e1")],
  ["reads an entry with its secrets", "entry_get_full", () => useEntryStore.getState().getEntry("e1")],
  ["saves an entry", "entry_update", () => useEntryStore.getState().updateEntry("e1", { name: "Renamed" })],
  ["deletes an entry", "entry_delete", () => useEntryStore.getState().deleteEntry("e1")],
  ["moves an entry", "entry_move", () => useEntryStore.getState().moveEntry("e1", "f1")],
  ["nests an entry", "entry_move", () => useEntryStore.getState().nestEntryUnder("e1", "e2")],
  ["moves several entries", "entry_move", () => useEntryStore.getState().moveEntries(["e1"], { folderId: "f1" } as never)],
  ["resolves a login", "entry_resolve_credential", () => useEntryStore.getState().resolveCredential("e1")],
  ["creates a folder", "folder_create", () => useEntryStore.getState().createFolder("New")],
  ["renames a folder", "folder_update", () => useEntryStore.getState().updateFolder("f1", { name: "Renamed" })],
  ["deletes a folder", "folder_delete", () => useEntryStore.getState().deleteFolder("f1")],
  ["moves a folder", "folder_move", () => useEntryStore.getState().moveFolder("f1", null)],
  ["moves several folders", "folder_move", () => useEntryStore.getState().moveFolders(["f1"], null)],
  ["lists stored logins", "credential_list", () => useVaultStore.getState().loadCredentials()],
  ["reads a stored login", "credential_get", () => useVaultStore.getState().getCredential("c1")],
  ["creates a stored login", "credential_create", () => useVaultStore.getState().createCredential({ name: "Login" } as never)],
  ["saves a stored login", "credential_update", () => useVaultStore.getState().updateCredential("c1", { name: "Login" } as never)],
  ["deletes a stored login", "credential_delete", () => useVaultStore.getState().deleteCredential("c1")],
];

describe("the entry list and stored logins name the vault on screen, with two vaults open", () => {
  it.each(STORE_CALLS)("%s (%s) in the vault in front", async (_what, channel, act) => {
    await act();

    expect(sentTo(channel)).not.toHaveLength(0);
    expect(new Set(sentTo(channel))).toEqual(new Set(["tv-clinic"]));
  });

  it.each(STORE_CALLS)("%s (%s) in the other vault once it is in front", async (_what, channel, act) => {
    show("lin-A");

    await act();

    expect(new Set(sentTo(channel))).toEqual(new Set(["lin-A"]));
  });
});

describe("the dashboard names the vault on screen", () => {
  const CALLS: [string, () => Promise<unknown>][] = [
    ["connection_history_start", () => dashboardApi.historyStart({ entryId: "e1", protocol: "ssh" })],
    ["connection_history_recent", () => dashboardApi.historyRecent()],
    ["connection_history_for_entry", () => dashboardApi.historyForEntry({ entryId: "e1" })],
    ["connection_history_clear", () => dashboardApi.historyClear()],
    ["password_age_list", () => dashboardApi.passwordAges()],
    ["ai_activity_recent", () => dashboardApi.aiActivity()],
    ["reachability_check", () => dashboardApi.checkReachability({ entryId: "e1" })],
  ];

  it.each(CALLS)("%s", async (channel, act) => {
    show("lin-A");

    await act();

    expect(sentTo(channel)).toEqual(["lin-A"]);
  });
});

describe("vaultInvoke", () => {
  it("adds the vault on screen to the call", async () => {
    await vaultInvoke("kb_delete", { id: "e1" });

    expect(invoke).toHaveBeenCalledWith("kb_delete", { id: "e1", vaultId: "tv-clinic" });
  });

  it("names no vault (null) when none is open, so the main process refuses", async () => {
    useVaultStore.setState({ openVaults: [], activeVaultId: null, isUnlocked: false } as never);

    await vaultInvoke("kb_delete", { id: "e1" });

    expect(invoke).toHaveBeenCalledWith("kb_delete", { id: "e1", vaultId: null });
  });

  it("an explicit vault wins over the one on screen", async () => {
    await vaultInvoke("import_execute_rdm", { filePath: "/x.rdm" }, "lin-A");

    expect(invoke).toHaveBeenCalledWith("import_execute_rdm", { filePath: "/x.rdm", vaultId: "lin-A" });
  });
});
