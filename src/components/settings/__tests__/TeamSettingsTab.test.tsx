import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import TeamSettingsTab from "../TeamSettingsTab";
import { useTeamStore, type Team } from "../../../stores/teamStore";
import { useAuthStore } from "../../../stores/authStore";

const TEAM: Team = { id: "team-1", name: "Northwind", slug: "northwind", owner_id: "u1", max_seats: 5, created_at: "", updated_at: "", agent_trust_allowed: false };

beforeEach(() => {
  window.electron = { platform: "darwin", invoke: vi.fn(async () => null), send: vi.fn(), on: vi.fn(() => () => undefined), removeListener: vi.fn() };
  useAuthStore.setState({ isAuthenticated: true, authMode: "authenticated", profile: null });
  useTeamStore.setState({ team: TEAM, members: [], myRole: "admin", teamVaults: [], teamVaultsFailed: false, error: null, loadTeam: vi.fn(), loadMembers: vi.fn(), loadTeamVaults: vi.fn() });
});

describe("Settings, Team", () => {
  it("puts the Agents section, with agent trust and team memory saves side by side, right after the team and before the members and vaults", () => {
    render(<TeamSettingsTab />);
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["Agents", "Members", "Your safety number", "Team vaults"]);
    expect(screen.getAllByRole("switch")).toEqual([
      screen.getByRole("switch", { name: "Agent trust" }),
      screen.getByRole("switch", { name: "Agents can save team memories" }),
    ]);
  });
});

describe("Settings, Team, when a read failed", () => {
  it("says the vaults could not be loaded, not that there are none, and tries again", () => {
    useTeamStore.setState({ teamVaultsFailed: true });
    render(<TeamSettingsTab />);
    expect(screen.queryByText("No team vaults yet")).toBeNull();
    expect(screen.getByText("Couldn't load your team vaults.")).toBeInTheDocument();
    const before = vi.mocked(useTeamStore.getState().loadTeamVaults).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(useTeamStore.getState().loadTeamVaults).toHaveBeenCalledTimes(before + 1);
  });

  it("says the team could not be loaded, not that there is none, and tries all of the page again", () => {
    useTeamStore.setState({ team: null, error: "Failed to load team" });
    render(<TeamSettingsTab />);
    expect(screen.queryByText("No team")).toBeNull();
    expect(screen.getByText("Couldn't load your team")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    const { loadTeam, loadMembers, loadTeamVaults } = useTeamStore.getState();
    for (const load of [loadTeam, loadMembers, loadTeamVaults]) expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("Settings, Team, your safety number", () => {
  it("shows the number of your own identity key for teammates to compare", async () => {
    window.electron.invoke = vi.fn(async (channel: string) => (channel === "identity_key_fingerprint" ? "ABCD EFGH JKMN PQRS TVWX" : null)) as never;
    render(<TeamSettingsTab />);
    expect(await screen.findByTestId("own-safety-number")).toHaveTextContent("ABCD EFGH JKMN PQRS TVWX");
  });

  it.each([
    ["No team", null],
    ["Couldn't load your team", "Failed to load team"],
  ])("shows the number also without a team on screen (%s)", async (heading, error) => {
    window.electron.invoke = vi.fn(async (channel: string) => (channel === "identity_key_fingerprint" ? "ABCD EFGH JKMN PQRS TVWX" : null)) as never;
    useTeamStore.setState({ team: null, error });
    render(<TeamSettingsTab />);
    expect(await screen.findByTestId("own-safety-number")).toHaveTextContent("ABCD EFGH JKMN PQRS TVWX");
    expect(screen.getByText(heading)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Your safety number" })).toBeInTheDocument();
  });

  it("is the number of whoever is signed in now", async () => {
    let number = "ABCD EFGH JKMN PQRS TVWX";
    window.electron.invoke = vi.fn(async (channel: string) => (channel === "identity_key_fingerprint" ? number : null)) as never;
    useAuthStore.setState({ user: { id: "u1" } as never });
    render(<TeamSettingsTab />);
    await screen.findByText(number);
    number = "1111 2222 3333 4444 5555";
    act(() => useAuthStore.setState({ user: { id: "u2" } as never }));
    expect(await screen.findByTestId("own-safety-number")).toHaveTextContent(number);
    expect(useTeamStore.getState().loadTeam).toHaveBeenCalledTimes(2);
  });

  it("says how to get one before team access is set up on this computer", async () => {
    render(<TeamSettingsTab />);
    expect(await screen.findByText("Set up team access on this computer to get your safety number.")).toBeInTheDocument();
  });
});
