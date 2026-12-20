import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import EntryTree, { type TreeVault } from "../EntryTree";
import { useEntryStore } from "../../../stores/entryStore";
import { useTeamStore } from "../../../stores/teamStore";
import { useTierStore } from "../../../stores/tierStore";
import { useVaultStore } from "../../../stores/vaultStore";
import type { EntryMeta, FolderData } from "../../../types/entry";
import { dragData } from "../treeDrag";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

const showContextMenu = vi.fn();
vi.mock("../../../utils/contextMenu", () => ({ showContextMenu: (...args: unknown[]) => showContextMenu(...args) }));
const startChatAboutAsset = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../../lib/startChatAboutAsset", async (real) => ({ ...(await real<object>()), startChatAboutAsset }));
const toast = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), success: vi.fn(), warning: vi.fn() }));
vi.mock("../../common/Toast", () => ({ toast }));

const entry = (id: string, name: string, extra: Partial<EntryMeta> = {}) =>
  ({ id, name, entry_type: "ssh", folder_id: null, parent_entry_id: null, sort_order: 0, is_favorite: false, created_at: "2026-01-01", ...extra }) as unknown as EntryMeta;

const FRONT = [entry("a1", "nas-01")];
const OTHER = { entries: [entry("b1", "hd-backup", { folder_id: "fb" }), entry("b2", "hd-files")], hiddenEntries: [], folders: [{ id: "fb", name: "Harbor", parent_id: null, sort_order: 0 }] as unknown as FolderData[] };

const store = {
  openEntry: vi.fn(async () => undefined),
  moveEntries: vi.fn(async () => ({ moved: 1, failed: 0 })),
  moveFolders: vi.fn(async () => ({ moved: 0, failed: 0 })),
  updateEntry: vi.fn(async () => null),
};

function vaultB(extra: Partial<TreeVault> = {}): TreeVault {
  return { id: "lin-B", kind: "personal", front: false, expandKey: "personal::/v/Clients.conduit", name: "Clients", activate: vi.fn(async () => undefined), ...extra };
}

beforeEach(() => {
  showContextMenu.mockReset();
  showContextMenu.mockResolvedValue(null);
  Object.values(store).forEach((f) => f.mockClear());
  toast.info.mockClear();
  startChatAboutAsset.mockClear();
  vi.stubGlobal("electron", { invoke: vi.fn(async (cmd: string) => (cmd === "ui_state_get" ? ["fb"] : null)), on: vi.fn(() => () => undefined) });
  useVaultStore.setState({
    openVaults: [
      { id: "lin-A", kind: "personal", name: null, teamId: null, path: "/v/Home.conduit", unlocked: true, lockedReason: null },
      { id: "lin-B", kind: "personal", name: null, teamId: null, path: "/v/Clients.conduit", unlocked: true, lockedReason: null },
    ],
    activeVaultId: "lin-A",
  } as never);
  useEntryStore.setState({ entries: FRONT, hiddenEntries: [], folders: [], byVault: { "lin-B": OTHER }, shownVaultId: "lin-A", selectedEntryIds: new Set(), selectionVaultId: null, ...store } as never);
  useTierStore.setState({ lockedEntryIds: new Set(), maxConnections: -1 } as never);
  useTeamStore.setState({ getEffectiveRole: () => null, canManagePermissions: () => false } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a tree of a vault that is not in front", () => {
  it("shows that vault's entries, not the front vault's", () => {
    render(<EntryTree vault={vaultB()} />);
    expect(screen.getByText("hd-files")).toBeTruthy();
    expect(screen.queryByText("nas-01")).toBeNull();
  });

  it("opens an entry from its own vault on double-click", () => {
    render(<EntryTree vault={vaultB()} />);
    fireEvent.doubleClick(screen.getByText("hd-files"));
    expect(store.openEntry).toHaveBeenCalledWith("b2", "lin-B");
  });

  it("selects in its own vault, and the front vault's tree does not show it selected", () => {
    render(<><EntryTree vault={vaultB()} /><EntryTree /></>);
    fireEvent.click(screen.getByText("hd-files"));
    expect(useEntryStore.getState().selectionVaultId).toBe("lin-B");
    expect(screen.getByText("hd-files").closest("[data-selected]")).not.toBeNull();
    expect(screen.getByText("nas-01").closest("[data-selected]")).toBeNull();
  });

  it("brings its vault to front before a row's menu, whose steps open screens of the vault in front", async () => {
    const vault = vaultB();
    render(<EntryTree vault={vault} />);
    await act(async () => {
      fireEvent.contextMenu(screen.getByText("hd-files"));
    });
    expect(vault.activate).toHaveBeenCalledTimes(1);
    expect(showContextMenu).toHaveBeenCalledTimes(1);
  });

  it("moves a dropped entry within its own vault", async () => {
    render(<EntryTree vault={vaultB()} />);
    await act(async () => {
      fireEvent.drop(screen.getByText("Harbor"), { dataTransfer: { getData: () => dragData("lin-B", [{ id: "b2", kind: "entry" }]) } });
    });
    expect(store.moveEntries).toHaveBeenCalledWith(["b2"], { folder_id: "fb" }, "lin-B");
  });

  it("refuses a drop from another vault and says why", async () => {
    render(<EntryTree vault={vaultB()} />);
    await act(async () => {
      fireEvent.drop(screen.getByText("Harbor"), { dataTransfer: { getData: () => dragData("lin-A", [{ id: "a1", kind: "entry" }]) } });
    });
    expect(store.moveEntries).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith("Entries move only within their own vault.");
  });

  it("locks connections past the plan's limit counted in its own vault", () => {
    useTierStore.setState({ maxConnections: 1 } as never);
    render(<EntryTree vault={vaultB()} />);
    fireEvent.doubleClick(screen.getByText("hd-files"));
    expect(store.openEntry).not.toHaveBeenCalled();
  });

  it("tags each search hit with its vault's name and draws nothing without a hit", () => {
    const { container, rerender } = render(<EntryTree vault={vaultB()} searchQuery="hd-f" tagRows />);
    const hit = screen.getByText("hd-files").closest("div")!;
    expect(hit.querySelector("[data-cv-hit-vault]")?.textContent).toBe("Clients");
    rerender(<EntryTree vault={vaultB()} searchQuery="zzz" tagRows />);
    expect(container.textContent).toBe("");
  });
});

describe("Start a chat about this asset", () => {
  type MenuItem = { id: string; label: string };
  const menuOf = async (tree: ReactElement, name: string, choose: string | null = null): Promise<MenuItem[]> => {
    showContextMenu.mockResolvedValue(choose);
    render(tree);
    await act(async () => {
      fireEvent.contextMenu(screen.getByText(name));
    });
    const calls = showContextMenu.mock.calls;
    return calls[calls.length - 1][2] as MenuItem[];
  };

  it("is offered on a connection of a vault's tree and starts a chat naming the asset and its vault", async () => {
    const items = await menuOf(<EntryTree vault={vaultB()} />, "hd-files", "start_chat");
    expect(items.find((i) => i.id === "start_chat")?.label).toBe("Start a chat about this entry");
    expect(startChatAboutAsset).toHaveBeenCalledWith({ asset: { id: "b2", name: "hd-files", type: "ssh" }, vault: { id: "lin-B", name: "Clients" } });
  });

  it("is not offered on an entry that is not a connection", async () => {
    useEntryStore.setState({ byVault: { "lin-B": { ...OTHER, entries: [entry("b3", "Runbook", { entry_type: "document" })] } } } as never);
    const items = await menuOf(<EntryTree vault={vaultB()} />, "Runbook");
    expect(items.map((i) => i.id)).not.toContain("start_chat");
    expect(startChatAboutAsset).not.toHaveBeenCalled();
  });

  it("is not offered in a tree of no named vault", async () => {
    const items = await menuOf(<EntryTree />, "nas-01");
    expect(items.map((i) => i.id)).not.toContain("start_chat");
  });
});
