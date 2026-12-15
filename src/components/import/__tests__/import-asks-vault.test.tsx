import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import ImportDialog from "../ImportDialog";
import VaultImportDialog from "../../vault/VaultImportDialog";
import { useVaultStore } from "../../../stores/vaultStore";
import type { OpenVaultView } from "../../../stores/open-vault-list";

vi.mock("../../common/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();

const HOME: OpenVaultView = { id: "lin-A", kind: "personal", name: null, teamId: null, path: "/v/Home.conduit", unlocked: true, lockedReason: null };
const CLINIC: OpenVaultView = { id: "tv-clinic", kind: "team", name: "Birchwood Clinic", teamId: "t1", unlocked: true, lockedReason: null };

function open(vaults: OpenVaultView[], front: string) {
  useVaultStore.setState({ openVaults: vaults, activeVaultId: front });
}

const sent = (channel: string) => invoke.mock.calls.filter((c) => c[0] === channel).map((c) => c[1] as Record<string, unknown>);

beforeEach(() => {
  invoke.mockImplementation(async (channel) => {
    if (channel === "import_pick_rdm_file") return "/tmp/export.rdm";
    if (channel === "import_parse_rdm") return [{ rdmId: "1", name: "web01", conduitType: "ssh", status: "ready", statusMessage: null, folderPath: "", host: "h", username: null, isGroupCredential: false, isDuplicate: false, existingEntryId: null }];
    if (channel === "import_execute_rdm") return { totalParsed: 1, imported: 1, skipped: 0, errors: 0, entries: [] };
    if (channel === "import_pick_export_file") return "/tmp/vault.conduit-export";
    if (channel === "import_preview_export") return { source_vault_name: "Old", exported_at: "", scope: "full", scope_path: null, folder_count: 0, entry_count: 1, entry_type_counts: {}, folder_tree: [] };
    if (channel === "import_execute_export") return { foldersCreated: 0, entriesCreated: 1, credentialRefsRemapped: 0, credentialRefsCleared: 0 };
    return null;
  });
  vi.stubGlobal("electron", { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() });
});

afterEach(() => {
  cleanup();
  invoke.mockReset();
  vi.unstubAllGlobals();
});

const target = () => screen.queryByLabelText("Import into") as HTMLSelectElement | null;

describe("importing from Remote Desktop Manager", () => {
  it("asks which vault to import into when more than one is open, and waits for the answer", async () => {
    open([HOME, CLINIC], "lin-A");
    render(<ImportDialog onClose={() => {}} />);

    expect(target()).not.toBeNull();
    expect([...target()!.options].map((o) => o.textContent)).toEqual(["Choose a vault", "Home (personal)", "Birchwood Clinic (team)"]);
    expect(target()!.value).toBe("");
    expect(screen.getByText("More than one vault is open.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Choose file/ })).toBeDisabled();
  });

  it("parses and imports into the vault the user chose, not the one in front", async () => {
    open([HOME, CLINIC], "lin-A");
    render(<ImportDialog onClose={() => {}} />);

    fireEvent.change(target()!, { target: { value: "tv-clinic" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Choose file/ })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Import 1 entry/ })));

    expect(sent("import_parse_rdm")).toEqual([{ filePath: "/tmp/export.rdm", vaultId: "tv-clinic" }]);
    expect(sent("import_execute_rdm")).toEqual([expect.objectContaining({ filePath: "/tmp/export.rdm", vaultId: "tv-clinic" })]);
  });

  it("does not ask with one vault open, and imports into it", async () => {
    open([HOME], "lin-A");
    render(<ImportDialog onClose={() => {}} />);

    expect(target()).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Choose file/ })));

    expect(sent("import_parse_rdm")).toEqual([{ filePath: "/tmp/export.rdm", vaultId: "lin-A" }]);
  });
});

describe("importing a Conduit export", () => {
  async function chooseFileAndPassphrase() {
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Choose .conduit-export file/ })));
    fireEvent.change(screen.getByPlaceholderText("Enter the passphrase used during export"), { target: { value: "pass" } });
  }

  it("asks which vault to import into when more than one is open, and waits for the answer", async () => {
    open([HOME, CLINIC], "tv-clinic");
    render(<VaultImportDialog onClose={() => {}} />);
    await chooseFileAndPassphrase();

    expect(target()!.value).toBe("");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("imports into the vault the user chose, not the one in front", async () => {
    open([HOME, CLINIC], "tv-clinic");
    render(<VaultImportDialog onClose={() => {}} />);
    await chooseFileAndPassphrase();

    fireEvent.change(target()!, { target: { value: "lin-A" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Import 1 entries/ })));

    expect(sent("import_execute_export")).toEqual([{ filePath: "/tmp/vault.conduit-export", passphrase: "pass", vaultId: "lin-A" }]);
  });

  it("does not ask with one vault open, and imports into it", async () => {
    open([CLINIC], "tv-clinic");
    render(<VaultImportDialog onClose={() => {}} />);
    await chooseFileAndPassphrase();

    expect(target()).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Import 1 entries/ })));

    expect(sent("import_execute_export")).toEqual([{ filePath: "/tmp/vault.conduit-export", passphrase: "pass", vaultId: "tv-clinic" }]);
  });
});
