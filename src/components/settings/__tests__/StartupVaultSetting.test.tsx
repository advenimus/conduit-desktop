import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import StartupVaultSetting, { personalLabels, startupValue } from "../tabs/StartupVaultSetting";
import { useVaultStore } from "../../../stores/vaultStore";
import { useTeamStore, type TeamVaultSummary } from "../../../stores/teamStore";
import { useAuthStore } from "../../../stores/authStore";
import type { StartupStatus } from "../../../stores/startupVaultStore";

const WORK = "/v/Work.conduit";
const HOME = "/v/Home.conduit";
const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();
const nextTask = () => act(() => new Promise<void>((r) => setTimeout(r, 5)));
let current: StartupStatus;

function status(over: Partial<StartupStatus> = {}): StartupStatus {
  return { platform: "darwin", store: { usable: true, reason: "ok", storeName: "system keychain" }, startupVaults: null, savedPaths: [], onVaultIds: [], ...over };
}

beforeEach(() => {
  current = status();
  invoke.mockImplementation(async (channel, args) => {
    if (channel === "auto_unlock_status") return current;
    if (channel === "startup_vault_set") return { status: current, forgot: (args as { kind: string }).kind !== "personal" };
    return undefined;
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
  useVaultStore.setState({ recentVaults: [WORK, HOME] });
  useTeamStore.setState({ teamVaults: [{ id: "t1", name: "Ops" } as TeamVaultSummary] });
  useAuthStore.setState({ isTeamMember: false, authMode: "authenticated" });
});

afterEach(() => {
  cleanup();
  invoke.mockReset();
});

const select = () => screen.getByRole("combobox", { name: "Open at startup" }) as HTMLSelectElement;
const options = () => [...select().querySelectorAll("option")].map((o) => o.textContent);

describe("Settings > General > Startup (docs/AUTO_UNLOCK.md 2.4)", () => {
  it("offers No vault and personal vaults to someone without team vaults", async () => {
    useTeamStore.setState({ teamVaults: [] });
    render(<StartupVaultSetting />);
    await nextTask();
    expect(options()).toEqual(["No vault", "Work", "Home"]);
    expect(select().value).toBe("hub");
    expect(select().title).toMatch(/^Hold Shift( or Option)? while Conduit starts to open no vault, once\.$/);
  });

  it("team members get Last team vault used first, and the team vaults", async () => {
    useAuthStore.setState({ isTeamMember: true });
    render(<StartupVaultSetting />);
    await nextTask();
    expect(options()).toEqual(["Last team vault used", "No vault", "Work", "Home", "Ops"]);
    expect(select().value).toBe("automatic");
    expect(document.body.textContent).not.toMatch(/reconnects to the team vault/);
  });

  it("someone on no team who is still in a team vault gets the same choices", async () => {
    current = status({ startupVaults: [{ kind: "team", teamVaultId: "t1" }] });
    render(<StartupVaultSetting />);
    await nextTask();
    expect(options()).toEqual(["Last team vault used", "No vault", "Work", "Home", "Ops"]);
    expect(select().value).toBe("t:t1");
  });

  it("several startup vaults show as how many and which; choosing one asks before forgetting the others' saved unlocks", async () => {
    const work = { kind: "personal" as const, path: WORK, lineageId: "W" };
    const home = { kind: "personal" as const, path: HOME, lineageId: "H" };
    current = status({ startupVaults: [work, home], savedPaths: [WORK, HOME] });
    useTeamStore.setState({ teamVaults: [] });
    render(<StartupVaultSetting />);
    await nextTask();
    expect(select().value).toBe("several");
    expect(options()).toEqual(["2 vaults", "No vault", "Work", "Home"]);
    expect(screen.getByText(/Opens Work, Home\. Change it from a vault's menu in the Vaults pane/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Vault Hub/);
    fireEvent.change(select(), { target: { value: `p:${WORK}` } });
    await nextTask();
    expect(screen.getByText(/^Home unlocks automatically at startup\. Choosing another startup vault/)).toBeInTheDocument();
    expect(invoke.mock.calls.some((c) => c[0] === "startup_vault_set")).toBe(false);
  });

  it("acts at once through startup_vault_set", async () => {
    render(<StartupVaultSetting />);
    await nextTask();
    fireEvent.change(select(), { target: { value: `p:${HOME}` } });
    await nextTask();
    expect(invoke).toHaveBeenCalledWith("startup_vault_set", { kind: "personal", path: HOME });
  });

  it("asks before choosing another vault while one unlocks automatically", async () => {
    current = status({ startupVaults: [{ kind: "personal", path: WORK, lineageId: "L" }], savedPaths: [WORK] });
    const onOpenSecurity = vi.fn();
    render(<StartupVaultSetting onOpenSecurity={onOpenSecurity} />);
    await nextTask();
    expect(screen.getByText(/Unlocks automatically on this computer/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Security" }));
    expect(onOpenSecurity).toHaveBeenCalled();
    fireEvent.change(select(), { target: { value: "hub" } });
    await nextTask();
    expect(screen.getByRole("heading", { name: "Turn off automatic unlock?" })).toBeInTheDocument();
    expect(invoke.mock.calls.map((c) => c[0])).not.toContain("startup_vault_set");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await nextTask();
    expect(invoke).toHaveBeenCalledWith("startup_vault_set", { kind: "hub" });
  });

  it("labels and values", () => {
    expect(personalLabels(["/a/Work.conduit", "/b/Work.conduit", "/b/Home.conduit"])).toEqual(
      new Map([["/a/Work.conduit", "Work (a)"], ["/b/Work.conduit", "Work (b)"], ["/b/Home.conduit", "Home"]]),
    );
    expect(startupValue(null, true)).toBe("automatic");
    expect(startupValue(null, false)).toBe("hub");
    expect(startupValue([{ kind: "team", teamVaultId: "t" }], true)).toBe("t:t");
    expect(startupValue([], true)).toBe("hub");
    expect(startupValue([{ kind: "team", teamVaultId: "t" }, { kind: "personal", path: "/a/Work.conduit", lineageId: null }], true)).toBe("several");
  });
});
