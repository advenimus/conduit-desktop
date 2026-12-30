import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import FavoritesCard from "../FavoritesCard";
import { openDashboardForEntry } from "../../../../lib/openDashboard";
import { resetPanelSettings, setAddressOnRight } from "../../../vault-panel/panelSettings";
import { useVaultStore } from "../../../../stores/vaultStore";
import { useSessionStore } from "../../../../stores/sessionStore";
import { getAllLeaves, useLayoutStore } from "../../../../stores/layoutStore";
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
  resetPanelSettings();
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

  it("shows the address under the name, or a login's user name, and nothing to a person who hides addresses", () => {
    setAddressOnRight(true);
    setup([{ ...WORK, entries: [
      entry({ id: "w1", name: "web-01", entry_type: "ssh", host: "10.0.10.11", is_favorite: true }),
      entry({ id: "c1", name: "Domain Admin", entry_type: "credential", username: "svc-admin", is_favorite: true }),
      entry({ id: "d1", name: "Runbook", entry_type: "document", is_favorite: true }),
    ] }]);
    expect(rows().map((r) => r.textContent)).toEqual(["Domain Adminsvc-admin", "Runbook", "web-0110.0.10.11"]);
    act(() => setAddressOnRight(false));
    expect(rows().map((r) => r.textContent)).toEqual(["Domain Admin", "Runbook", "web-01"]);
  });

  it("puts a dot between the address and the vault, and only between two facts", () => {
    setAddressOnRight(true);
    setup([{ ...WORK, entries: [entry({ id: "w1", name: "web-01", entry_type: "ssh", host: "10.0.10.11", is_favorite: true })] }, { ...LAB, entries: [entry({ id: "d1", name: "Runbook", entry_type: "document", is_favorite: true })] }]);
    expect(rows().map((r) => r.textContent)).toEqual(["web-0110.0.10.11 · Work", "RunbookLab"]);
  });

  it("cuts a long address before the vault's name, says each once, and a cut one whole in its tooltip", () => {
    setAddressOnRight(true);
    const host = { host: "https://grafana.acme.example", is_favorite: true } as const;
    setup([{ ...WORK, entries: [entry({ id: "g1", name: "Grafana", entry_type: "web", ...host })] }, { ...LAB, entries: [] }]);
    const address = screen.getByText("grafana.acme.example");
    const vault = document.querySelector("[data-home-vault]")!;
    // The vault asks for its whole name, up to 144px; a longer address takes what is left, down to 80px.
    expect(address).toHaveClass("w-20", "max-w-max", "grow-99999", "truncate");
    expect(address).not.toHaveClass("tabular-nums");
    expect(vault).toHaveClass("w-36", "max-w-max", "truncate");
    for (const [line, words] of [[address, "grafana.acme.example"], [vault, "Work"], [screen.getByText("Grafana"), "Grafana"]] as const) {
      fireEvent.pointerEnter(line);
      expect(line).not.toHaveAttribute("title");
      vi.spyOn(line, "scrollWidth", "get").mockReturnValue(400);
      fireEvent.pointerEnter(line);
      expect(line).toHaveAttribute("title", words);
    }
    expect(rows()[0].textContent).toBe("Grafanagrafana.acme.example · Work");
  });

  it("draws an SSH key in the SSH key color, not the login color", () => {
    const key = entry({ id: "k1", name: "Deploy key", entry_type: "credential", credential_type: "ssh_key", is_favorite: true });
    const { container } = setup([{ ...WORK, entries: [key] }]);
    expect(container.querySelector("svg.text-entry-sshkey")).not.toBeNull();
    expect(container.querySelector(".text-entry-credential")).toBeNull();
  });

  it("hides when no open vault has a favorite", () => {
    const { container } = setup([{ ...WORK, entries: [entry({ id: "x", name: "x", entry_type: "ssh" })] }, { ...LAB, entries: [] }]);
    expect(container).toBeEmptyDOMElement();
  });

  it("goes by name within each vault, capitals and small letters together as in the tree", () => {
    const named = (...all: string[]) => all.map((name) => entry({ id: name, name, entry_type: "ssh", is_favorite: true }));
    setup([{ ...WORK, entries: named("Grafana", "Synology", "db-01", "api-01") }, { ...LAB, entries: named("Beta", "alpha") }]);
    expect(rows().map((r) => rowParts(r).label)).toEqual(["api-01", "db-01", "Grafana", "Synology", "alpha", "Beta"]);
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

  it("goes to a favorite's open session in its own vault instead of connecting again", async () => {
    const { actions } = setup([WORK, LAB]);
    useSessionStore.setState({ sessions: [], activeSessionId: null });
    const { addSession } = useSessionStore.getState();
    addSession({ id: "s9", type: "web", title: "lab-same-id", status: "connected", entryId: "w1", vaultId: "L2" });
    addSession({ id: "shell", type: "local_shell", title: "Terminal", status: "connected" });
    const tab = () => getAllLeaves(useLayoutStore.getState().root).find((leaf) => leaf.sessionIds.includes("s9"))?.activeSessionId;
    expect(tab()).toBe("shell");
    fireEvent.click(screen.getByText("lab-same-id"));
    await waitFor(() => expect(tab()).toBe("s9"));
    expect(actions.openEntry).not.toHaveBeenCalled();
  });

  it("opens a favorite of the front vault without switching vaults", async () => {
    const { actions, activateVault } = setup([WORK, LAB]);
    fireEvent.click(screen.getByText("web-01"));
    await waitFor(() => expect(actions.openEntry).toHaveBeenCalledWith("w1", "L1"));
    expect(activateVault).not.toHaveBeenCalled();
  });

  it("copies the password from the favorite's own vault, though ids repeat across vaults", async () => {
    setup([WORK, LAB]);
    const card = screen.getByText("lab-same-id").closest("button")!.parentElement as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: "Copy password" }));
    await waitFor(() => expect(copyEntryPassword).toHaveBeenCalledWith("w1", "L2"));
  });

  it("opens the info of a favorite in another vault after bringing it to front", async () => {
    const { activateVault } = setup([WORK, LAB]);
    const card = screen.getByText("lab-dc").closest("button")!.parentElement as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: "View info" }));
    await waitFor(() => expect(openDashboardForEntry).toHaveBeenCalledWith("r1"));
    expect(activateVault).toHaveBeenCalledWith("L2");
  });
});
