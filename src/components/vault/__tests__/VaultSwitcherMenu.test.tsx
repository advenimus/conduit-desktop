import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import VaultSwitcherMenu from "../VaultSwitcherMenu";
import { useVaultStore } from "../../../stores/vaultStore";
import { useAuthStore } from "../../../stores/authStore";
import { useTeamStore, type TeamVaultSummary } from "../../../stores/teamStore";
import { resetPanelSettings, setAddressOnRight } from "../../vault-panel/panelSettings";
import { useStartupVaultStore, type StartupStatus } from "../../../stores/startupVaultStore";

const WORK = "/v/Work.conduit";
const OPS = { id: "t1", name: "Ops", description: null, member_count: 3 } as unknown as TeamVaultSummary;
const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();
const nextTask = () => act(() => new Promise<void>((r) => setTimeout(r, 5)));
let menuLabels: string[] = [];

function status(over: Partial<StartupStatus> = {}): StartupStatus {
  return { platform: "darwin", store: { usable: true, reason: "ok", storeName: "system keychain" }, startupVaults: [{ kind: "personal", path: WORK, lineageId: "L1" }], savedPaths: [WORK], onVaultIds: ["L1"], ...over };
}

beforeEach(() => {
  menuLabels = [];
  invoke.mockImplementation(async (channel, args) => {
    if (channel === "show_context_menu_popup") {
      menuLabels = (args as { items: { label: string }[] }).items.map((i) => i.label).filter(Boolean);
      return null;
    }
    return undefined;
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
  useVaultStore.setState({ isUnlocked: true, currentVaultPath: WORK, recentVaults: [WORK], vaultType: "personal", teamVaultId: null, isNetworkVault: false });
  useAuthStore.setState({ authMode: "authenticated", isTeamMember: true });
  useTeamStore.setState({ teamVaults: [OPS], teamVaultsFailed: false, myRole: "member", team: { id: "team" } as never });
  useStartupVaultStore.setState({ status: status() });
});

afterEach(() => {
  cleanup();
  invoke.mockReset();
});

/** A spy on a document event's detail. */
function listenFor(type: string) {
  const spy = Object.assign(vi.fn(), { listener: (e: Event) => spy((e as CustomEvent).detail) });
  document.addEventListener(type, spy.listener);
  return spy;
}

function Harness({ onClose = vi.fn() }: { onClose?: () => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={anchor}>menu button</button>
      <VaultSwitcherMenu anchorRef={anchor} open onClose={onClose} />
    </>
  );
}

const menu = () => <Harness />;

const HOME = "/v/Home.conduit";
const personalView = (id: string, path: string, unlocked = true) => ({ id, kind: "personal" as const, name: null, teamId: null, path, unlocked, lockedReason: null });
const teamView = (id: string) => ({ id, kind: "team" as const, name: "Ops", teamId: "team", unlocked: true, lockedReason: null });

describe("VaultSwitcherMenu with several vaults open", () => {
  function setOpen() {
    useVaultStore.setState({
      openVaults: [personalView("L-work", WORK), personalView("L-home", HOME), teamView("t1")],
      activeVaultId: "L-work",
      recentVaults: [WORK, HOME],
    });
  }

  it("marks every open vault as open, the one in front too, and says what the number on a team vault counts", () => {
    setOpen();
    render(menu());
    expect(screen.getByRole("menuitem", { name: /Work.*Open/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Ops.*3 members/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Home.*Open/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Ops.*Open/ })).toBeTruthy();
  });

  it("choosing an open team vault brings it to front without locking the personal vault or asking to unlock", async () => {
    setOpen();
    const activateVault = vi.fn(async () => {});
    const lockAllVaults = vi.fn(async () => {});
    const onTeamVaultUnlock = listenFor("conduit:team-vault-unlock");
    useVaultStore.setState({ activateVault, lockAllVaults });
    invoke.mockImplementation(async (channel) => (channel === "identity_key_exists" ? true : undefined));
    render(menu());
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: /Ops/ }));
    });
    expect(activateVault).toHaveBeenCalledWith("t1");
    expect(lockAllVaults).not.toHaveBeenCalled();
    expect(onTeamVaultUnlock).not.toHaveBeenCalled();
  });

  it("choosing a team vault that is not open asks to unlock it and locks nothing", async () => {
    useVaultStore.setState({ openVaults: [personalView("L-work", WORK)], activeVaultId: "L-work" });
    const lockAllVaults = vi.fn(async () => {});
    const lockOneVault = vi.fn(async () => {});
    const onTeamVaultUnlock = listenFor("conduit:team-vault-unlock");
    useVaultStore.setState({ lockAllVaults, lockOneVault });
    invoke.mockImplementation(async (channel) => (channel === "identity_key_exists" ? true : undefined));
    render(menu());
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: /Ops/ }));
    });
    expect(onTeamVaultUnlock).toHaveBeenCalledWith(OPS);
    document.removeEventListener("conduit:team-vault-unlock", onTeamVaultUnlock.listener);
    expect(lockAllVaults).not.toHaveBeenCalled();
    expect(lockOneVault).not.toHaveBeenCalled();
  });

  it("names the vault it locks, and locks only the vault in front", async () => {
    setOpen();
    const lockOneVault = vi.fn(async () => {});
    const lockAllVaults = vi.fn(async () => {});
    useVaultStore.setState({ lockOneVault, lockAllVaults });
    render(menu());
    expect(screen.queryByRole("menuitem", { name: /Switch Vault/ })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Lock Work" }));
    });
    expect(lockOneVault).toHaveBeenCalledWith("L-work");
    expect(lockAllVaults).not.toHaveBeenCalled();
  });
});

describe("VaultSwitcherMenu address choice", () => {
  const choice = () => screen.getByRole("menuitemcheckbox", { name: "Address on the right" });

  beforeEach(() => {
    resetPanelSettings();
    setAddressOnRight(true);
  });

  it("stands on its own between two lines, with a check while addresses show", () => {
    render(menu());
    expect(choice()).toHaveAttribute("aria-checked", "true");
    expect(choice().querySelector("svg")).not.toBeNull();
    expect(choice().previousElementSibling).toHaveAttribute("role", "separator");
    expect(choice().nextElementSibling).toHaveAttribute("role", "separator");
  });

  it("turns the addresses off and on, saves that, and leaves the menu open", () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.click(choice());
    expect(choice()).toHaveAttribute("aria-checked", "false");
    expect(choice().querySelector("svg")).toBeNull();
    expect(invoke).toHaveBeenCalledWith("ui_state_set", { key: "vault-panel", value: { version: 1, addressOnRight: false } });
    fireEvent.click(choice());
    expect(choice()).toHaveAttribute("aria-checked", "true");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not take the focus from the first row when the menu opens, and the arrow keys reach it", () => {
    render(menu());
    expect(document.activeElement).toBe(screen.getAllByRole("menuitem")[0]);
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(choice());
  });

  it("is there with no vault open, and ends the menu", () => {
    useVaultStore.setState({ isUnlocked: false, currentVaultPath: null, recentVaults: [], openVaults: [], activeVaultId: null });
    render(menu());
    expect(choice().nextElementSibling).toBeNull();
  });

  it("follows the pointer when it moves, not when the list scrolls under it", () => {
    render(menu());
    const [first] = screen.getAllByRole("menuitem");
    fireEvent.mouseEnter(choice());
    expect(document.activeElement).toBe(first);
    fireEvent.mouseMove(choice());
    expect(document.activeElement).toBe(choice());
  });
});

describe("VaultSwitcherMenu right-click (docs/AUTO_UNLOCK.md 2.6)", () => {
  it("the current vault's row has the same startup menu as the Hub", async () => {
    render(menu());
    fireEvent.contextMenu(screen.getByRole("menuitem", { name: /^Work/ }));
    await nextTask();
    expect(menuLabels).toEqual(["Stop opening at startup", "Turn off automatic unlock", "Remove from recents", "Copy path"]);
  });

  it("team rows offer Open at startup", async () => {
    render(menu());
    fireEvent.contextMenu(screen.getByRole("menuitem", { name: /Ops/ }));
    await nextTask();
    expect(menuLabels).toEqual(["Open at startup"]);
  });
});


describe("VaultSwitcherMenu keyboard", () => {
  it("closes on Escape", () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("takes focus on its first item and moves with the arrow keys", () => {
    render(menu());
    const items = screen.getAllByRole("menuitem");
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1], { key: "ArrowUp" });
    expect(document.activeElement).toBe(items[0]);
  });
});

describe("VaultSwitcherMenu when the team vaults could not be read", () => {
  it.each([true, false])("says so with Retry, not that there are none (on a team: %s)", (isTeamMember) => {
    const loadTeamVaults = vi.fn(async () => undefined);
    useAuthStore.setState({ isTeamMember });
    useTeamStore.setState({ teamVaults: [], teamVaultsFailed: true, loadTeamVaults });
    render(menu());
    expect(screen.queryByText("A team admin can create team vaults.")).toBeNull();
    expect(screen.getByText("Couldn't load your team vaults.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(loadTeamVaults).toHaveBeenCalledOnce();
  });

  it("says nothing while the vaults known before are listed", () => {
    useTeamStore.setState({ teamVaults: [OPS], teamVaultsFailed: true });
    render(menu());
    expect(screen.queryByText("Couldn't load your team vaults.")).toBeNull();
    expect(screen.getByText("Ops")).toBeInTheDocument();
  });
});

describe("VaultSwitcherMenu for someone not on the Team plan", () => {
  it("says shared vaults are part of Team, the plan's name, not Teams, with the plans link", () => {
    useAuthStore.setState({ authMode: "authenticated", isTeamMember: false });
    render(menu());
    expect(screen.getByText(/Shared team vaults are part of Team\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "See plans" })).toBeInTheDocument();
    expect(screen.queryByText(/Teams/)).toBeNull();
  });

  it("still lists the vaults kept from a team that ended, and offers no new one", () => {
    useAuthStore.setState({ authMode: "authenticated", isTeamMember: false });
    useTeamStore.setState({ myRole: null });
    render(menu());
    expect(screen.getByRole("menuitem", { name: /Ops/ })).toBeInTheDocument();
    expect(screen.queryByText(/Create team vault/)).toBeNull();
  });
});
