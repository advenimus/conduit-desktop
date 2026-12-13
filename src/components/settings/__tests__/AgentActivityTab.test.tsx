import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityRecord, AgentActivityResponse } from "../../../types/agentActivity";

const ipc = vi.hoisted(() => ({ invoke: vi.fn() }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("../../../lib/electron", () => ({ invoke: ipc.invoke }));
vi.mock("../../common/Toast", () => ({ toast: toasts }));

import AgentActivityTab, { ACTIVITY_PAGE } from "../tabs/AgentActivityTab";

function rec(over: Partial<ActivityRecord> = {}): ActivityRecord {
  return {
    id: "r1", at: Date.UTC(2026, 11, 2, 9, 30), chat_id: null, tool: "terminal_execute",
    agent: { caller: "outside", name: "Claude Code", self_declared: true },
    vault: { id: "/v/work.conduit", name: "work", kind: "personal" },
    asset: { id: "e1", name: "web-01", session_id: "s1" },
    summary: "systemctl restart nginx", result: "ran", error_code: null, approval: "once", ...over,
  };
}

function response(over: Partial<AgentActivityResponse> = {}, page: Partial<AgentActivityResponse["page"]> = {}): AgentActivityResponse {
  return {
    status: "saved", skipped: 0,
    page: { items: [rec()], total: 1, hiddenLocked: 0, vaults: [{ id: "/v/work.conduit", name: "work" }], agents: ["Claude Code", "Codex"], ...page },
    ...over,
  };
}

beforeEach(() => {
  ipc.invoke.mockReset();
  toasts.success.mockReset();
  toasts.error.mockReset();
});

describe("Agent activity in Settings", () => {
  it("shows what an agent did, where, the result and what allowed it, marking the name self-declared", async () => {
    ipc.invoke.mockResolvedValue(response());
    render(<AgentActivityTab />);
    const row = await screen.findByText("terminal_execute").then((el) => el.closest("li")!);
    expect(within(row).getByText("Ran")).toBeInTheDocument();
    expect(within(row).getByText("Claude Code (self-declared) in work, web-01")).toBeInTheDocument();
    expect(within(row).getByText("systemctl restart nginx")).toBeInTheDocument();
    expect(within(row).getByText("Allowed once")).toBeInTheDocument();
    expect(ipc.invoke).toHaveBeenCalledWith("agent_activity_list", { offset: 0, limit: ACTIVITY_PAGE });
  });

  it("names an agent Conduit started, an unnamed program, and an action with no vault open", async () => {
    ipc.invoke.mockResolvedValue(response({}, {
      items: [
        rec({ id: "a", agent: { caller: "conduit", name: "Codex", self_declared: false }, approval: "none_needed" }),
        rec({ id: "b", agent: { caller: "outside", name: null, self_declared: true }, vault: null, asset: null, result: "refused", approval: "not_asked" }),
      ],
    }));
    render(<AgentActivityTab />);
    expect(await screen.findByText("Codex (started by Conduit) in work, web-01")).toBeInTheDocument();
    expect(screen.getByText("Unnamed program (self-declared) in No vault open")).toBeInTheDocument();
    expect(screen.getByText("Refused")).toBeInTheDocument();
    expect(screen.getByText("Not asked")).toBeInTheDocument();
  });

  it("names a paired phone as the one who asked, in Chats", async () => {
    ipc.invoke.mockResolvedValue(response({}, {
      items: [rec({ tool: "chat.send", chat_id: "c1", agent: { caller: "remote", name: "Sam's iPhone", self_declared: false }, vault: null, asset: null, summary: null, approval: "none_needed" })],
    }));
    render(<AgentActivityTab />);
    expect(await screen.findByText("Sam's iPhone (paired phone) in Chats")).toBeInTheDocument();
  });

  it("filters by vault and by agent", async () => {
    ipc.invoke.mockResolvedValue(response());
    render(<AgentActivityTab />);
    await screen.findByText("terminal_execute");
    fireEvent.change(screen.getByLabelText("Filter by vault"), { target: { value: "/v/work.conduit" } });
    await waitFor(() => expect(ipc.invoke).toHaveBeenLastCalledWith("agent_activity_list", { vault_id: "/v/work.conduit", offset: 0, limit: ACTIVITY_PAGE }));
    fireEvent.change(screen.getByLabelText("Filter by agent"), { target: { value: "Codex" } });
    await waitFor(() => expect(ipc.invoke).toHaveBeenLastCalledWith("agent_activity_list", { vault_id: "/v/work.conduit", agent: "Codex", offset: 0, limit: ACTIVITY_PAGE }));
  });

  it("shows the result of the latest filter even when an earlier load finishes last", async () => {
    let finishFirst: (r: AgentActivityResponse) => void = () => undefined;
    ipc.invoke.mockResolvedValue(response());
    ipc.invoke.mockImplementationOnce(() => new Promise<AgentActivityResponse>((resolve) => (finishFirst = resolve)));
    render(<AgentActivityTab />);
    ipc.invoke.mockResolvedValueOnce(response({}, { items: [rec({ id: "new", tool: "entry_list" })] }));
    fireEvent.change(screen.getByLabelText("Filter by agent"), { target: { value: "Codex" } });
    expect(await screen.findByText("entry_list")).toBeInTheDocument();
    await act(async () => finishFirst(response({}, { items: [rec({ id: "stale", tool: "terminal_execute" })] })));
    expect(screen.getByText("entry_list")).toBeInTheDocument();
    expect(screen.queryByText("terminal_execute")).toBeNull();
  });

  it("pages a long log", async () => {
    ipc.invoke.mockResolvedValue(response({}, { total: 120 }));
    render(<AgentActivityTab />);
    expect(await screen.findByText("Showing 1 to 1 of 120")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Newer" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Older" }));
    await waitFor(() => expect(ipc.invoke).toHaveBeenLastCalledWith("agent_activity_list", { offset: ACTIVITY_PAGE, limit: ACTIVITY_PAGE }));
  });

  it("says when a locked vault's activity is hidden and when saved actions could not be read", async () => {
    ipc.invoke.mockResolvedValue(response({ skipped: 2 }, { hiddenLocked: 3 }));
    render(<AgentActivityTab />);
    expect(await screen.findByText(/3 actions in locked vaults are hidden\. Unlock a vault to see its activity\./)).toBeInTheDocument();
    expect(screen.getByText("2 saved actions could not be read.")).toBeInTheDocument();
  });

  it("says there is nothing yet", async () => {
    ipc.invoke.mockResolvedValue(response({}, { items: [], total: 0, vaults: [], agents: [] }));
    render(<AgentActivityTab />);
    expect(await screen.findByText("No agent activity to show")).toBeInTheDocument();
  });

  it("says when activity can't be saved on this computer", async () => {
    ipc.invoke.mockResolvedValue(response({ status: "not_saved" }));
    render(<AgentActivityTab />);
    expect(await screen.findByText(/can't be saved on this computer/)).toBeInTheDocument();
  });

  it("offers to start a new log when the saved one can't be read", async () => {
    ipc.invoke.mockResolvedValue(response({ status: "unreadable" }));
    render(<AgentActivityTab />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete it and start a new log" }));
    await waitFor(() => expect(ipc.invoke).toHaveBeenCalledWith("agent_activity_start_over"));
    expect(toasts.success).toHaveBeenCalledWith("Started a new activity log");
  });

  it("tells the user when the log can't be loaded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    ipc.invoke.mockRejectedValue(new Error("boom"));
    render(<AgentActivityTab />);
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("Could not load agent activity"));
  });
});
