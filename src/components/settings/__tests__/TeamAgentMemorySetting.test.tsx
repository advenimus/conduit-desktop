import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import TeamAgentMemorySetting from "../TeamAgentMemorySetting";
import { useTeamStore, type Team } from "../../../stores/teamStore";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("../../common/Toast", () => ({ toast }));

const TEAM: Team = { id: "team-1", name: "Northwind", slug: "northwind", owner_id: "u1", max_seats: 5, created_at: "", updated_at: "", agent_memory_allowed: true };

let invoke: ReturnType<typeof vi.fn<(channel: string, args?: unknown) => Promise<unknown>>>;

beforeEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
  invoke = vi.fn(async (_channel: string, args?: unknown) => ({ allowed: (args as { allowed: boolean }).allowed }));
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => undefined), removeListener: vi.fn() };
  useTeamStore.setState({ team: TEAM, myRole: "admin" });
});

const toggle = () => screen.getByRole("switch", { name: "Agents can save team memories" }) as HTMLButtonElement;
const row = () => document.querySelector("[data-cv-team-agent-memory]")!;

describe('the team switch "Agents can save team memories"', () => {
  it("a team admin turns it off, and the switch and the team follow", async () => {
    render(<TeamAgentMemorySetting />);
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(toggle().disabled).toBe(false);
    await act(async () => {
      fireEvent.click(toggle());
    });
    expect(invoke).toHaveBeenCalledWith("team_agent_memory_set", { teamId: "team-1", allowed: false });
    expect(useTeamStore.getState().team?.agent_memory_allowed).toBe(false);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(toast.success).toHaveBeenCalledWith("Agents can't save team memories", expect.stringMatching(/memory home/));
  });

  it("a team admin turns it back on", async () => {
    useTeamStore.setState({ team: { ...TEAM, agent_memory_allowed: false } });
    render(<TeamAgentMemorySetting />);
    await act(async () => {
      fireEvent.click(toggle());
    });
    expect(invoke).toHaveBeenCalledWith("team_agent_memory_set", { teamId: "team-1", allowed: true });
    expect(useTeamStore.getState().team?.agent_memory_allowed).toBe(true);
    expect(toast.success).toHaveBeenCalledWith("Agents can save team memories", expect.any(String));
  });

  it("a member sees it read only", () => {
    useTeamStore.setState({ myRole: "member", team: { ...TEAM, agent_memory_allowed: false } });
    render(<TeamAgentMemorySetting />);
    expect(toggle().disabled).toBe(true);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(row().textContent).toMatch(/Only a team admin can change this/);
  });

  it("a team older than the switch reads as on", () => {
    for (const value of [null, undefined]) {
      useTeamStore.setState({ team: { ...TEAM, agent_memory_allowed: value } });
      const { unmount } = render(<TeamAgentMemorySetting />);
      expect(toggle().getAttribute("aria-checked")).toBe("true");
      unmount();
    }
  });

  it("a refused change leaves the switch as it was and says why", async () => {
    invoke.mockRejectedValue(new Error("Error invoking remote method 'team_agent_memory_set': Error: Only a team admin can change whether agents save team memories."));
    render(<TeamAgentMemorySetting />);
    await act(async () => {
      fireEvent.click(toggle());
    });
    expect(useTeamStore.getState().team?.agent_memory_allowed).toBe(true);
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(toast.error).toHaveBeenCalledWith("Couldn't change team memory saves", "Only a team admin can change whether agents save team memories.");
  });
});
