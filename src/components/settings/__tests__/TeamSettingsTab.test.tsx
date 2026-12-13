import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import TeamSettingsTab from "../TeamSettingsTab";
import { useTeamStore, type Team } from "../../../stores/teamStore";
import { useAuthStore } from "../../../stores/authStore";

const TEAM: Team = { id: "team-1", name: "Northwind", slug: "northwind", owner_id: "u1", max_seats: 5, created_at: "", updated_at: "", agent_trust_allowed: false };

beforeEach(() => {
  window.electron = { platform: "darwin", invoke: vi.fn(async () => null), send: vi.fn(), on: vi.fn(() => () => undefined), removeListener: vi.fn() };
  useAuthStore.setState({ isAuthenticated: true, authMode: "authenticated", profile: null });
  useTeamStore.setState({ team: TEAM, members: [], myRole: "admin", teamVaults: [], loadTeam: vi.fn(), loadMembers: vi.fn(), loadTeamVaults: vi.fn() });
});

describe("Settings, Team", () => {
  it("puts the Agents section, with agent trust and team memory saves side by side, right after the team and before the members and vaults", () => {
    render(<TeamSettingsTab />);
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["Team", "Agents", "Members", "Your safety number", "Team Vaults"]);
    expect(screen.getAllByRole("switch")).toEqual([
      screen.getByRole("switch", { name: "Agent trust" }),
      screen.getByRole("switch", { name: "Agents can save team memories" }),
    ]);
  });
});

describe("Settings, Team, your safety number", () => {
  it("shows the number of your own identity key for teammates to compare", async () => {
    window.electron.invoke = vi.fn(async (channel: string) => (channel === "identity_key_fingerprint" ? "ABCD EFGH JKMN PQRS TVWX" : null)) as never;
    render(<TeamSettingsTab />);
    expect(await screen.findByTestId("own-safety-number")).toHaveTextContent("ABCD EFGH JKMN PQRS TVWX");
  });

  it("says how to get one before team access is set up on this computer", async () => {
    render(<TeamSettingsTab />);
    expect(await screen.findByText("Set up team access on this computer to get your safety number.")).toBeInTheDocument();
  });
});
