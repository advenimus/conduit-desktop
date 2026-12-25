import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
const toastError = vi.fn();
vi.mock("../../lib/electron", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock("../../components/common/Toast", () => ({ toast: { error: (...a: unknown[]) => toastError(...a), info: vi.fn(), success: vi.fn(), warning: vi.fn() } }));

const { useTeamStore } = await import("../teamStore");

beforeEach(() => {
  invoke.mockReset();
  toastError.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("team invite accept errors (S18)", () => {
  it("shows the server's error text under the title", async () => {
    invoke.mockRejectedValue(new Error("All seats on this team are in use. Ask your team admin to add a seat."));
    await useTeamStore.getState().acceptInvitation("inv-1");
    expect(toastError).toHaveBeenCalledWith("Could not join the team", "All seats on this team are in use. Ask your team admin to add a seat.");
  });

  it("does not repeat the title when there is no server text (network failure, timeout, 5xx)", async () => {
    invoke.mockRejectedValue(new Error("Could not join the team."));
    await useTeamStore.getState().acceptInvitation("inv-1");
    expect(toastError).toHaveBeenCalledWith("Could not join the team", "Check your connection and try again.");
  });
});

describe("an invitation that can no longer be answered", () => {
  it.each([
    ["declined", "team_decline_invitation", () => useTeamStore.getState().declineInvitation("inv-1")],
    ["accepted", "team_accept_invitation", () => useTeamStore.getState().acceptInvitation("inv-1")],
  ])("leaves the list when it cannot be %s", async (_how, channel, answer) => {
    useTeamStore.setState({ pendingInvitations: [{ id: "inv-1" } as never] });
    invoke.mockImplementation(async (called: string) => {
      if (called === channel) throw new Error("This invitation is no longer open.");
      return called === "team_check_invitations" ? [] : null;
    });
    await answer();
    expect(toastError).toHaveBeenCalledWith(expect.any(String), "This invitation is no longer open.");
    expect(useTeamStore.getState().pendingInvitations).toEqual([]);
  });
});
