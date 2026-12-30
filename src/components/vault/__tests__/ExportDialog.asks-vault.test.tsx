import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TREE_INDENT_PX } from "@conduit/design-system";
import ExportDialog from "../ExportDialog";
import { useVaultStore } from "../../../stores/vaultStore";
import { useEntryStore } from "../../../stores/entryStore";
import type { OpenVaultView } from "../../../stores/open-vault-list";
import type { FolderData } from "../../../types/entry";

const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();

const HOME: OpenVaultView = { id: "lin-A", kind: "personal", name: null, teamId: null, path: "/v/Home.conduit", unlocked: true, lockedReason: null };
const CLINIC: OpenVaultView = { id: "tv-clinic", kind: "team", name: "Birchwood Clinic", teamId: "t1", unlocked: true, lockedReason: null };

const folder = (id: string, name: string): FolderData => ({ id, name, parent_id: null, sort_order: 0, icon: null, color: null, created_at: "", updated_at: "" });

function open(vaults: OpenVaultView[], front: string) {
  useVaultStore.setState({ openVaults: vaults, activeVaultId: front });
}

const sent = (channel: string) => invoke.mock.calls.filter((c) => c[0] === channel).map((c) => c[1] as Record<string, unknown>);
const source = () => screen.queryByLabelText("Export from") as HTMLSelectElement | null;
const exportButton = () => screen.getByRole("button", { name: "Export" });

function typePassphrase() {
  fireEvent.change(screen.getByPlaceholderText("Enter a passphrase to encrypt the export"), { target: { value: "long-passphrase" } });
  fireEvent.change(screen.getByPlaceholderText("Re-enter passphrase"), { target: { value: "long-passphrase" } });
}

beforeEach(() => {
  invoke.mockImplementation(async (channel) => {
    if (channel === "export_pick_file") return "/tmp/out.conduit-export";
    if (channel === "export_execute") return { folderCount: 1, entryCount: 2 };
    return null;
  });
  vi.stubGlobal("electron", { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() });
  useEntryStore.setState({
    entries: [],
    hiddenEntries: [],
    folders: [folder("f-home", "Home servers")],
    shownVaultId: "lin-A",
    byVault: { "tv-clinic": { entries: [], hiddenEntries: [], folders: [folder("f-clinic", "Patients")] } },
  });
});

afterEach(() => {
  cleanup();
  invoke.mockReset();
  vi.unstubAllGlobals();
});

describe("File > Export names its vault", () => {
  it("asks which vault when several are open, and Export waits for the answer", () => {
    open([HOME, CLINIC], "lin-A");
    render(<ExportDialog onClose={() => {}} />);
    expect(source()).not.toBeNull();
    expect([...source()!.options].map((o) => o.textContent)).toEqual(["Choose a vault", "Home (personal)", "Birchwood Clinic (team)"]);
    expect(source()!.value).toBe("");
    typePassphrase();
    expect(exportButton()).toBeDisabled();
    fireEvent.change(source()!, { target: { value: "tv-clinic" } });
    expect(exportButton()).toBeEnabled();
  });

  it("exports the vault the user chose, not the one in front", async () => {
    open([HOME, CLINIC], "lin-A");
    render(<ExportDialog onClose={() => {}} />);
    fireEvent.change(source()!, { target: { value: "tv-clinic" } });
    typePassphrase();
    await act(async () => fireEvent.click(exportButton()));
    expect(sent("export_execute")).toEqual([expect.objectContaining({ scope: "full", passphrase: "long-passphrase", outputPath: "/tmp/out.conduit-export", vaultId: "tv-clinic" })]);
  });

  it("lists the folders of the chosen vault only", () => {
    open([HOME, CLINIC], "lin-A");
    render(<ExportDialog onClose={() => {}} />);
    fireEvent.click(screen.getByText("Chosen folders"));
    expect(screen.getByText("Choose a vault first")).toBeInTheDocument();
    fireEvent.change(source()!, { target: { value: "tv-clinic" } });
    expect(screen.getByText("Patients")).toBeInTheDocument();
    expect(screen.queryByText("Home servers")).toBeNull();
    fireEvent.change(source()!, { target: { value: "lin-A" } });
    expect(screen.getByText("Home servers")).toBeInTheDocument();
    expect(screen.queryByText("Patients")).toBeNull();
  });

  it("ticks a folder by its name, and folds one by its arrow without ticking it", () => {
    useEntryStore.setState({ folders: [folder("f-home", "Home servers"), { ...folder("f-media", "Media"), parent_id: "f-home" }] });
    open([HOME], "lin-A");
    render(<ExportDialog onClose={() => {}} />);
    fireEvent.click(screen.getByText("Chosen folders"));
    const start = (name: string) => screen.getByRole("checkbox", { name }).closest("label")!.parentElement!.style.paddingLeft;
    expect([start("Home servers"), start("Media")]).toEqual(["4px", `${4 + TREE_INDENT_PX}px`]);
    fireEvent.click(screen.getByText("Media"));
    expect(screen.getByRole("checkbox", { name: "Media" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Collapse" }));
    expect(screen.queryByText("Media")).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Home servers" })).not.toBeChecked();
  });

  it("does not ask with one vault open, names it, and exports it", async () => {
    open([HOME], "lin-A");
    render(<ExportDialog onClose={() => {}} />);
    expect(source()).toBeNull();
    expect(document.querySelector("[data-cv-export-source]")?.textContent).toBe("Exporting from Home (personal)");
    typePassphrase();
    await act(async () => fireEvent.click(exportButton()));
    expect(sent("export_execute")).toEqual([expect.objectContaining({ vaultId: "lin-A" })]);
  });

  it("calls the whole-vault choice Whole vault", () => {
    open([HOME], "lin-A");
    render(<ExportDialog onClose={() => {}} />);
    expect(screen.getByText("Whole vault")).toBeInTheDocument();
    expect(screen.queryByText("Entire Vault")).toBeNull();
  });
});
