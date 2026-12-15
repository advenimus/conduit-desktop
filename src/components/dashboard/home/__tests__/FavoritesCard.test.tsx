import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import FavoritesCard from "../FavoritesCard";
import { openDashboardForEntry } from "../../../../lib/openDashboard";
import { useVaultStore } from "../../../../stores/vaultStore";
import { entry, rowParts } from "../../__tests__/fixtures";
import { seedHomeStores, type SeededVault } from "./homeTestStores";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});
vi.mock("../../../../lib/openDashboard", () => ({ openDashboardForEntry: vi.fn(), openFolderView: vi.fn() }));
const copyEntryPassword = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../../../lib/entryLogin", () => ({ copyEntryPassword }));

const WORK: SeededVault = {
  id: "L1",
  name: "Work",
  entries: [entry({ id: "w1", name: "web-01", entry_type: "ssh", is_favorite: true }), entry({ id: "w2", name: "plain", entry_type: "ssh" })],
};
const LAB: SeededVault = {
  id: "L2",
  name: "Lab",
  entries: [entry({ id: "r1", name: "lab-dc", entry_type: "rdp", is_favorite: true }), entry({ id: "w1", name: "lab-same-id", entry_type: "web", is_favorite: true })],
};

function setup(vaults: SeededVault[]) {
  const actions = seedHomeStores({ vaults });
  const activateVault = vi.fn(async (id: string) => {
    useVaultStore.setState({ activeVaultId: id });
  });
  useVaultStore.setState({ activateVault } as never);
  return { actions, activateVault, ...render(<FavoritesCard />) };
}

const rows = () => screen.getAllByRole("button").filter((b) => !b.hasAttribute("aria-label"));

beforeEach(() => {
  vi.mocked(openDashboardForEntry).mockReset();
  copyEntryPassword.mockClear();
});

describe("FavoritesCard", () => {
  it("lists the favorites of one vault with no right-hand label and no vault name", () => {
    setup([WORK]);
    expect(rows().map(rowParts)).toEqual([{ label: "web-01", meta: null }]);
  });

  it("lists the favorites of every open vault, naming the vault after the name", () => {
    setup([WORK, LAB]);
    expect(rows().map(rowParts)).toEqual([
      { label: "web-01", meta: null, vault: "Work" },
      { label: "lab-dc", meta: null, vault: "Lab" },
      { label: "lab-same-id", meta: null, vault: "Lab" },
    ]);
  });

  it("hides when no open vault has a favorite", () => {
    const { container } = setup([{ ...WORK, entries: [entry({ id: "x", name: "x", entry_type: "ssh" })] }, { ...LAB, entries: [] }]);
    expect(container).toBeEmptyDOMElement();
  });

  it("leaves out the favorites of a locked vault", () => {
    setup([WORK, { ...LAB, unlocked: false }]);
    expect(rows().map(rowParts)).toEqual([{ label: "web-01", meta: null }]);
  });

  it("brings a favorite's vault to front, then opens the entry in that vault", async () => {
    const { actions, activateVault } = setup([WORK, LAB]);
    fireEvent.click(screen.getByText("lab-same-id"));
    await waitFor(() => expect(actions.openEntry).toHaveBeenCalledWith("w1", "L2"));
    expect(activateVault).toHaveBeenCalledWith("L2");
    expect(activateVault.mock.invocationCallOrder[0]).toBeLessThan(actions.openEntry.mock.invocationCallOrder[0]);
  });

  it("opens a favorite of the front vault without switching vaults", async () => {
    const { actions, activateVault } = setup([WORK, LAB]);
    fireEvent.click(screen.getByText("web-01"));
    await waitFor(() => expect(actions.openEntry).toHaveBeenCalledWith("w1", "L1"));
    expect(activateVault).not.toHaveBeenCalled();
  });

  it("copies the password from the favorite's own vault, though ids repeat across vaults", async () => {
    setup([WORK, LAB]);
    const labRow = screen.getByText("lab-same-id").closest(".h-row-lg") as HTMLElement;
    fireEvent.click(within(labRow.parentElement as HTMLElement).getByRole("button", { name: "Copy password" }));
    await waitFor(() => expect(copyEntryPassword).toHaveBeenCalledWith("w1", "L2"));
  });

  it("opens the info of a favorite in another vault after bringing it to front", async () => {
    const { activateVault } = setup([WORK, LAB]);
    const labRow = screen.getByText("lab-dc").closest(".h-row-lg") as HTMLElement;
    fireEvent.click(within(labRow.parentElement as HTMLElement).getByRole("button", { name: "View info" }));
    await waitFor(() => expect(openDashboardForEntry).toHaveBeenCalledWith("r1"));
    expect(activateVault).toHaveBeenCalledWith("L2");
  });
});
