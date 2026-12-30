import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EntryMeta, FolderData } from "../../types/entry";

const invoke = vi.fn();
vi.mock("../../lib/electron", () => ({ invoke: (...args: unknown[]) => invoke(...args), listen: vi.fn(async () => () => undefined) }));
vi.mock("../../components/common/Toast", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("../../components/sessions/TerminalView", () => ({ disposeTerminalEntry: vi.fn() }));

const { useEntryStore, vaultEntriesOf } = await import("../entryStore");
const { useVaultStore } = await import("../vaultStore");
const { useTierStore } = await import("../tierStore");
const { useSessionStore } = await import("../sessionStore");

const entry = (id: string, name: string, extra: Partial<EntryMeta> = {}) =>
  ({ id, name, entry_type: "ssh", host: `${name}.lan`, folder_id: null, parent_entry_id: null, config: {}, ...extra }) as unknown as EntryMeta;
const folder = (id: string, name: string) => ({ id, name, parent_id: null, sort_order: 0 }) as unknown as FolderData;

/** Each open vault's lists, as the main process returns them for the vault a call names. */
const VAULTS: Record<string, { entries: EntryMeta[]; folders: FolderData[] }> = {
  "lin-A": { entries: [entry("a1", "nas-01"), entry("a2", "Runbook", { entry_type: "document", config: { kb: { scope: "asset" } } } as never)], folders: [folder("fa", "Home lab")] },
  "lin-B": { entries: [entry("b1", "hd-backup")], folders: [folder("fb", "Harbor")] },
  "tv-clinic": { entries: [entry("c1", "bw-app01")], folders: [] },
};

function open(front: string, ids = Object.keys(VAULTS)) {
  useVaultStore.setState({
    openVaults: ids.map((id) => ({ id, kind: id.startsWith("tv-") ? "team" : "personal", name: null, teamId: null, unlocked: true, lockedReason: null })),
    activeVaultId: front,
  } as never);
}

const callsTo = (channel: string) => invoke.mock.calls.filter((c) => c[0] === channel).map((c) => c[1] as Record<string, unknown>);

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args: { vaultId?: string; id?: string } = {}) => {
    const v = args.vaultId ? VAULTS[args.vaultId] : undefined;
    if (cmd === "entry_list") return v ? [...v.entries] : [];
    if (cmd === "folder_list") return v ? [...v.folders] : [];
    if (cmd === "entry_update" || cmd === "entry_move") return { ...v!.entries.find((e) => e.id === args.id)!, ...args, vaultId: undefined };
    if (cmd === "entry_resolve_credential") return { username: "ops", password: "pw" };
    if (cmd === "ssh_session_create") return "ssh-1";
    return null;
  });
  useTierStore.setState({ canCreateEntry: () => true, isEntryLocked: () => false, maxConnections: -1 } as never);
  useSessionStore.setState({ sessions: [] } as never);
  useEntryStore.setState({ entries: [], hiddenEntries: [], folders: [], byVault: {}, shownVaultId: null, selectionVaultId: null } as never);
  open("lin-A");
});

describe("loadAll with several vaults open", () => {
  it("lists every open vault, each call naming its own vault", async () => {
    await useEntryStore.getState().loadAll();

    expect(new Set(callsTo("entry_list").map((a) => a.vaultId))).toEqual(new Set(["lin-A", "lin-B", "tv-clinic"]));
    expect(new Set(callsTo("folder_list").map((a) => a.vaultId))).toEqual(new Set(["lin-A", "lin-B", "tv-clinic"]));
  });

  it("keeps the vault in front in the lists today's screens read, and every vault's lists by its id", async () => {
    await useEntryStore.getState().loadAll();

    const s = useEntryStore.getState();
    expect(s.entries.map((e) => e.id)).toEqual(["a1"]);
    expect(s.hiddenEntries.map((e) => e.id)).toEqual(["a2"]);
    expect(vaultEntriesOf(s, "lin-A").entries.map((e) => e.id)).toEqual(["a1"]);
    expect(vaultEntriesOf(s, "lin-B").entries.map((e) => e.id)).toEqual(["b1"]);
    expect(vaultEntriesOf(s, "lin-B").folders.map((f) => f.id)).toEqual(["fb"]);
    expect(vaultEntriesOf(s, "tv-clinic").entries.map((e) => e.id)).toEqual(["c1"]);
  });

  it("drops the lists of a vault that closed", async () => {
    await useEntryStore.getState().loadAll();
    open("lin-A", ["lin-A", "tv-clinic"]);

    await useEntryStore.getState().loadAll();

    expect(vaultEntriesOf(useEntryStore.getState(), "lin-B").entries).toEqual([]);
  });

  it("lists nothing of a vault held open but soft-locked", async () => {
    useVaultStore.setState({
      openVaults: [
        { id: "lin-A", kind: "personal", name: null, teamId: null, unlocked: true, lockedReason: null },
        { id: "lin-B", kind: "personal", name: null, teamId: null, unlocked: false, lockedReason: "open_elsewhere" },
      ],
      activeVaultId: "lin-A",
    } as never);

    await useEntryStore.getState().loadAll();

    expect(callsTo("entry_list").map((a) => a.vaultId)).toEqual(["lin-A"]);
  });
});

describe("an entry acts in its own vault, not the vault in front", () => {
  beforeEach(async () => {
    await useEntryStore.getState().loadAll();
    invoke.mockClear();
  });

  it("opens a session from the entry's vault", async () => {
    await useEntryStore.getState().openEntry("b1", "lin-B");

    expect(callsTo("entry_resolve_credential")).toEqual([]);
    expect(callsTo("ssh_session_create")).toEqual([{ sshAuthMethod: null, vaultId: "lin-B", entryId: "b1" }]);
  });

  it("opens a document of another vault as a tab that belongs to that vault", async () => {
    useEntryStore.setState((s) => ({
      byVault: { ...s.byVault, "lin-B": { ...s.byVault["lin-B"], entries: [...s.byVault["lin-B"].entries, entry("b2", "Notes", { entry_type: "document" })] } },
    }));
    await useEntryStore.getState().openEntry("b2", "lin-B");
    expect(useSessionStore.getState().sessions).toEqual([expect.objectContaining({ id: "b2", type: "document", vaultId: "lin-B" })]);
  });

  it("saves an edit in the entry's vault and updates that vault's list only", async () => {
    await useEntryStore.getState().updateEntry("b1", { name: "hd-backup-2" }, "lin-B");

    expect(callsTo("entry_update")).toEqual([{ id: "b1", name: "hd-backup-2", vaultId: "lin-B" }]);
    const s = useEntryStore.getState();
    expect(vaultEntriesOf(s, "lin-B").entries.map((e) => e.name)).toEqual(["hd-backup-2"]);
    expect(s.entries.map((e) => e.name)).toEqual(["nas-01"]);
  });

  it("moves entries within the entry's vault", async () => {
    const result = await useEntryStore.getState().moveEntries(["b1"], { folder_id: "fb" }, "lin-B");

    expect(result).toEqual({ moved: 1, failed: 0 });
    expect(callsTo("entry_move")).toEqual([{ id: "b1", folder_id: "fb", vaultId: "lin-B" }]);
    expect(vaultEntriesOf(useEntryStore.getState(), "lin-B").entries[0].folder_id).toBe("fb");
  });

  it("deletes an entry from the entry's vault", async () => {
    await useEntryStore.getState().deleteEntry("b1", "lin-B");

    expect(callsTo("entry_delete")).toEqual([{ id: "b1", vaultId: "lin-B" }]);
    expect(vaultEntriesOf(useEntryStore.getState(), "lin-B").entries).toEqual([]);
    expect(useEntryStore.getState().entries.map((e) => e.id)).toEqual(["a1"]);
  });

  it("names the front vault when the caller names none, as before", async () => {
    await useEntryStore.getState().updateEntry("a1", { name: "nas-02" });

    expect(callsTo("entry_update")).toEqual([{ id: "a1", name: "nas-02", vaultId: "lin-A" }]);
    expect(useEntryStore.getState().entries.map((e) => e.name)).toEqual(["nas-02"]);
  });
});

describe("selection belongs to one vault", () => {
  it("records the vault of the selected entry", () => {
    useEntryStore.getState().setSelectedEntry("b1", "lin-B");

    expect(useEntryStore.getState().selectionVaultId).toBe("lin-B");
  });

  it("starts a new selection when an entry of another vault is added", () => {
    useEntryStore.getState().setSelectedEntry("a1", "lin-A");
    useEntryStore.getState().toggleSelectedEntry("b1", "lin-B");

    const s = useEntryStore.getState();
    expect([...s.selectedEntryIds]).toEqual(["b1"]);
    expect(s.selectionVaultId).toBe("lin-B");
  });

  it("bringing the selection's vault to front keeps the selection", async () => {
    invoke.mockImplementation(async (cmd: string) => (cmd === "open_vaults_activate" ? null : cmd.endsWith("_list") ? [] : null));
    useEntryStore.getState().setSelectedEntry("b1", "lin-B");

    await useVaultStore.getState().activateVault("lin-B");

    expect([...useEntryStore.getState().selectedEntryIds]).toEqual(["b1"]);
  });

  it("bringing another vault to front clears the selection", async () => {
    invoke.mockImplementation(async (cmd: string) => (cmd === "open_vaults_activate" ? null : cmd.endsWith("_list") ? [] : null));
    useEntryStore.getState().setSelectedEntry("a1", "lin-A");

    await useVaultStore.getState().activateVault("lin-B");

    expect(useEntryStore.getState().selectedEntryIds.size).toBe(0);
  });
});
