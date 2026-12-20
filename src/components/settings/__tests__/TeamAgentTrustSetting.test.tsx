import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import TeamAgentTrustSetting from "../TeamAgentTrustSetting";
import { useTeamStore, type Team } from "../../../stores/teamStore";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("../../common/Toast", () => ({ toast }));

const TEAM: Team = { id: "team-1", name: "Northwind", slug: "northwind", owner_id: "u1", max_seats: 5, created_at: "", updated_at: "", agent_trust_allowed: false };

let invoke: ReturnType<typeof vi.fn<(channel: string, args?: unknown) => Promise<unknown>>>;

beforeEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
  invoke = vi.fn(async (_channel: string, args?: unknown) => ({ allowed: (args as { allowed: boolean }).allowed }));
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => undefined), removeListener: vi.fn() };
  useTeamStore.setState({ team: TEAM, myRole: "admin" });
});

const toggle = () => screen.getByRole("switch", { name: "Agent trust" }) as HTMLButtonElement;
const row = () => document.querySelector("[data-cv-team-agent-trust]")!;

describe("the team's agent trust setting", () => {
  it("a team admin turns it on, and the switch and the team follow", async () => {
    render(<TeamAgentTrustSetting />);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(row().textContent).toMatch(/Turning it off ends that trust on every computer/);
    await act(async () => {
      fireEvent.click(toggle());
    });
    expect(invoke).toHaveBeenCalledWith("team_agent_trust_set", { teamId: "team-1", allowed: true });
    expect(useTeamStore.getState().team?.agent_trust_allowed).toBe(true);
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(toast.success).toHaveBeenCalledWith("Agent trust allowed", expect.any(String));
  });

  it("a team admin turns it off; trust ends on every computer", async () => {
    useTeamStore.setState({ team: { ...TEAM, agent_trust_allowed: true } });
    render(<TeamAgentTrustSetting />);
    await act(async () => {
      fireEvent.click(toggle());
    });
    expect(invoke).toHaveBeenCalledWith("team_agent_trust_set", { teamId: "team-1", allowed: false });
    expect(useTeamStore.getState().team?.agent_trust_allowed).toBe(false);
    expect(toast.success).toHaveBeenCalledWith("Agent trust turned off", expect.stringMatching(/ends on every computer/));
  });

  it("a member sees it but cannot change it", () => {
    useTeamStore.setState({ myRole: "member", team: { ...TEAM, agent_trust_allowed: true } });
    render(<TeamAgentTrustSetting />);
    expect(toggle().disabled).toBe(true);
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(row().textContent).toMatch(/Only a team admin can change this/);
  });

  it("a team older than the setting reads as off", () => {
    useTeamStore.setState({ team: { ...TEAM, agent_trust_allowed: null } });
    render(<TeamAgentTrustSetting />);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });

  it("a refused change leaves the switch as it was and says why", async () => {
    invoke.mockRejectedValue(new Error("Error invoking remote method 'team_agent_trust_set': Error: Only a team admin can change agent trust for the team."));
    render(<TeamAgentTrustSetting />);
    await act(async () => {
      fireEvent.click(toggle());
    });
    expect(useTeamStore.getState().team?.agent_trust_allowed).toBe(false);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(toast.error).toHaveBeenCalledWith("Couldn't change agent trust", "Only a team admin can change agent trust for the team.");
  });
});
