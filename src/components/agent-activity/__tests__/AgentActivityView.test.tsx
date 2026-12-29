import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityRecord, AgentActivityResponse } from "../../../types/agentActivity";

const ipc = vi.hoisted(() => ({ invoke: vi.fn(), listeners: new Map<string, () => void>() }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const nav = vi.hoisted(() => ({ showChat: vi.fn(), openDashboardForEntry: vi.fn() }));
vi.mock("../../../lib/electron", () => ({
  invoke: ipc.invoke,
  listenSync: (event: string, fn: () => void) => {
    ipc.listeners.set(event, fn);
    return () => ipc.listeners.delete(event);
  },
}));
vi.mock("../../common/Toast", () => ({ toast: toasts }));
vi.mock("../../../lib/showChat", () => ({ showChat: nav.showChat }));
vi.mock("../../../lib/openDashboard", () => ({ openDashboardForEntry: nav.openDashboardForEntry }));

import AgentActivityView from "../AgentActivityView";
import { useVaultStore } from "../../../stores/vaultStore";

const NOW = Date.now();

function rec(over: Partial<ActivityRecord> = {}): ActivityRecord {
  return {
    id: "r1", at: NOW, duration_ms: 42, chat_id: "c1", chat_name: "Fix the disk", chat_title: "Fix the disk", provider: "claude",
    tool: "terminal_execute", request: "TerminalExecute", tool_class: "act",
    agent: { caller: "conduit", name: "Claude", self_declared: false },
    vault: { id: "/v/work.conduit", name: "Work", kind: "personal" },
    asset: { id: "e1", name: "web-01", session_id: "s1" },
    summary: "df -h", result: "ran", error_code: null, approval: "once",
    asked: { kind: "normal", about: "tool_call", mode: "ask" },
    answered_by: { via: "phone", phone: "Pocket", verified: true },
    kinds: ["tool"], outcome: "allowed", was_asked: true, ...over,
  };
}

function response(items: ActivityRecord[] = [rec()], over: Partial<AgentActivityResponse> = {}): AgentActivityResponse {
  return {
    status: "saved", skipped: 0, breaks: 0,
    page: { items, total: items.length, hiddenLocked: 0, vaults: [{ id: "/v/work.conduit", name: "Work" }], agents: ["Claude"], providers: ["claude"] },
    ...over,
  };
}

const lastList = () => ipc.invoke.mock.calls.filter((c) => c[0] === "agent_activity_list").slice(-1)[0]?.[1];

beforeEach(() => {
  ipc.invoke.mockReset();
  ipc.listeners.clear();
  toasts.success.mockReset();
  toasts.error.mockReset();
  nav.showChat.mockReset();
});

describe("the Agent activity view", () => {
  it("lists each action under its day with the outcome, the action in words, the asset and the chat", async () => {
    ipc.invoke.mockResolvedValue(response([rec(), rec({ id: "r2", at: NOW - 2 * 86_400_000, outcome: "denied", result: "denied", was_asked: true })]));
    render(<AgentActivityView />);
    const today = await screen.findByRole("region", { name: "Today" });
    const row = within(today).getByText("Ran a command").closest("button")!;
    expect(row.textContent).toContain("Allowed");
    expect(row.textContent).toContain("asked");
    expect(row.textContent).toContain("df -h");
    expect(row.textContent).toContain("Ran a command on web-01");
    expect(row.textContent).toContain("Work");
    expect(row.textContent).toContain("Claude in Fix the disk");
    const days = screen.getAllByRole("region");
    expect(days).toHaveLength(2);
    expect(within(days[1]).getByText("Denied")).toBeTruthy();
    // Allowed stays quiet; only the outcome worth a look carries a colour.
    expect(within(today).getByText("Allowed").className).not.toMatch(/success|warning|danger/);
    expect(within(days[1]).getByText("Denied").className).toContain("text-warning");
  });

  it("names hosts and articles in the body face, as the tree and tabs do, and keeps the command in mono", async () => {
    ipc.invoke.mockResolvedValue(response([rec(), rec({ id: "r2", tool: "kb_read", summary: null, asset: { id: "k1", name: "Restart the web stack", session_id: null } })]));
    render(<AgentActivityView />);
    const host = (await screen.findByText(/on web-01/)).closest("span")!;
    expect(host.querySelector(".font-mono")).toBeNull();
    expect(host.className).not.toContain("font-mono");
    expect(screen.getByText(/on Restart the web stack/).className).not.toContain("font-mono");
    expect(screen.getByText("df -h").className).toContain("font-mono");
  });

  it("keeps who acted in view longer than the vault as the list narrows", async () => {
    ipc.invoke.mockResolvedValue(response());
    render(<AgentActivityView />);
    await screen.findByRole("region", { name: "Today" });
    const shownFrom = (el: HTMLElement) => el.className.split(" ").find((name) => /^@\w+:not-sr-only$/.test(name))?.split(":")[0];
    const [vault, agent] = ["Vault", "Agent"].map((name) => screen.getByText(name, { selector: "span" }));
    expect([shownFrom(agent), shownFrom(vault)]).toEqual(["@2xl", "@4xl"]);
  });

  it("scrolls as one page in a short pane, where the filters would leave the list no room", async () => {
    ipc.invoke.mockResolvedValue(response());
    render(<AgentActivityView />);
    await screen.findByRole("region", { name: "Today" });
    const view = document.querySelector("[data-cv-agent-activity]")!;
    expect(view).toHaveClass("[container-type:size]");
    const page = view.firstElementChild!;
    expect(page).toHaveClass("[@container_(max-height:34rem)]:overflow-y-auto");
    expect(page).toContainElement(document.querySelector("[data-cv-activity-filters]"));
    expect(document.querySelector("[data-cv-activity-timeline]")!.closest(".overflow-y-auto")).toHaveClass("[@container_(max-height:34rem)]:overflow-visible");
  });

  it("gives the keyboard back to the action whose details were closed", async () => {
    ipc.invoke.mockResolvedValue(response([rec(), rec({ id: "r2", tool: "kb_read" })]));
    render(<AgentActivityView />);
    const row = (await screen.findByText("Read a knowledge article")).closest("button")!;
    fireEvent.click(row);
    const close = screen.getByRole("button", { name: "Close details" });
    close.focus();
    fireEvent.click(close);
    expect(screen.queryByRole("complementary", { name: "Action details" })).toBeNull();
    expect(row).toHaveFocus();
  });

  it("shows one action in full: why it asked and who answered with Face ID", async () => {
    ipc.invoke.mockResolvedValue(response());
    render(<AgentActivityView />);
    fireEvent.click(await screen.findByText("Ran a command"));
    const detail = screen.getByRole("complementary", { name: "Action details" });
    expect(detail.textContent).toContain("The chat's Ask mode asks before this kind of action.");
    expect(detail.textContent).toContain("You, on Pocket, with Face ID, Touch ID or the passcode");
    fireEvent.click(within(detail).getByRole("button", { name: /Open chat/ }));
    expect(nav.showChat).toHaveBeenCalledWith("c1");
    fireEvent.click(within(detail).getByRole("button", { name: /Open asset/ }));
    expect(nav.openDashboardForEntry).toHaveBeenCalledWith("e1");
  });

  it("filters by outcome, asked, kind and chat, and searches", async () => {
    ipc.invoke.mockResolvedValue(response());
    render(<AgentActivityView />);
    await screen.findByText("Ran a command");
    fireEvent.click(screen.getByRole("radio", { name: "Denied" }));
    await waitFor(() => expect(lastList()).toMatchObject({ outcome: "denied" }));
    fireEvent.click(screen.getByRole("radio", { name: "Asked" }));
    await waitFor(() => expect(lastList()).toMatchObject({ asked: true }));
    fireEvent.change(screen.getByRole("combobox", { name: "Kind" }), { target: { value: "secret" } });
    await waitFor(() => expect(lastList()).toMatchObject({ kind: "secret" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search agent activity" }), { target: { value: "nginx" } });
    await waitFor(() => expect(lastList()).toMatchObject({ search: "nginx" }));
  });

  it("shows only one chat's activity from the detail panel", async () => {
    ipc.invoke.mockResolvedValue(response());
    render(<AgentActivityView />);
    fireEvent.click(await screen.findByText("Ran a command"));
    fireEvent.click(screen.getByRole("button", { name: "This chat's activity" }));
    await waitFor(() => expect(lastList()).toEqual({ chat_id: "c1", offset: 0, limit: 100 }));
    expect(screen.getByText("Chat: Fix the disk")).toBeTruthy();
  });

  it("updates while open when agents act", async () => {
    ipc.invoke.mockResolvedValueOnce(response());
    render(<AgentActivityView />);
    await screen.findByText("Ran a command");
    ipc.invoke.mockResolvedValue(response([rec({ id: "r9", at: NOW + 1, tool: "memory_save", summary: null }), rec()]));
    await act(async () => ipc.listeners.get("agent_activity_changed")?.());
    expect(await screen.findByText("Saved a memory")).toBeTruthy();
    expect(screen.getAllByText("Ran a command")).toHaveLength(1);
  });

  it("shows the older page asked for even when agents act while it loads", async () => {
    const newest = [rec({ id: "n0" }), rec({ id: "n1", at: NOW - 1 })];
    const older = rec({ id: "old", at: NOW - 10 * 86_400_000, tool: "memory_save", summary: null });
    ipc.invoke.mockResolvedValueOnce(response(newest, { page: { ...response().page, items: newest, total: 3 } }));
    render(<AgentActivityView />);
    await screen.findAllByText("Ran a command");
    let olderPage!: (r: AgentActivityResponse) => void;
    ipc.invoke.mockImplementation((_cmd: string, req: { offset: number }) =>
      req.offset === 2 ? new Promise((resolve) => (olderPage = resolve)) : Promise.resolve(response(newest, { page: { ...response().page, items: newest, total: 3 } })),
    );
    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    await act(async () => ipc.listeners.get("agent_activity_changed")?.());
    await act(async () => olderPage(response([older], { page: { ...response().page, items: [older], total: 3 } })));
    expect(await screen.findByText("Saved a memory")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("exports what the filters show", async () => {
    ipc.invoke.mockImplementation(async (cmd: string) => (cmd === "agent_activity_export" ? 1 : response()));
    render(<AgentActivityView />);
    await screen.findByText("Ran a command");
    fireEvent.click(screen.getByRole("radio", { name: "Allowed" }));
    fireEvent.click(screen.getByRole("button", { name: /Export CSV/ }));
    await waitFor(() => expect(ipc.invoke).toHaveBeenCalledWith("agent_activity_export", { format: "csv", filter: { outcome: "allowed" } }));
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Exported 1 action"));
  });

  it("reads the log again once a new log is started over an unreadable one", async () => {
    ipc.invoke.mockImplementation(async (channel: string) => (channel === "agent_activity_list" ? response([], { status: "unreadable" }) : undefined));
    render(<AgentActivityView />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete it and start a new log" }));
    ipc.invoke.mockImplementation(async (channel: string) => (channel === "agent_activity_list" ? response([]) : undefined));
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Started a new activity log"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Delete it and start a new log" })).toBeNull());
    expect(ipc.invoke.mock.calls.filter((c) => c[0] === "agent_activity_list")).toHaveLength(2);
  });

  it("tries again after the log could not be loaded", async () => {
    ipc.invoke.mockRejectedValueOnce(new Error("The log is busy"));
    render(<AgentActivityView />);
    ipc.invoke.mockResolvedValue(response());
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Ran a command")).toBeTruthy();
  });

  it("says when the saved log has a record taken out or moved", async () => {
    ipc.invoke.mockResolvedValue(response([rec()], { breaks: 2 }));
    render(<AgentActivityView />);
    expect((await screen.findByText(/2 places in the saved log/)).textContent).toContain("taken out or moved");
  });

  it("has an empty state, and a different one when filters hide everything", async () => {
    ipc.invoke.mockResolvedValue(response([]));
    render(<AgentActivityView />);
    expect(await screen.findByText("No agent activity yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Failed" }));
    expect(await screen.findByText("No actions match these filters")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByText("No agent activity yet")).toBeTruthy();
  });
});

describe("the Agent activity view when a vault locks", () => {
  const vault = (unlocked: boolean) => ({ id: "/v/work.conduit", kind: "personal" as const, name: null, teamId: null, path: "/v/work.conduit", unlocked, lockedReason: unlocked ? null : "idle" });

  it("drops that vault's actions and the open detail, as the log hides them until unlock", async () => {
    useVaultStore.setState({ openVaults: [vault(true)], activeVaultId: "/v/work.conduit" } as never);
    ipc.invoke.mockResolvedValue(response());
    render(<AgentActivityView />);
    fireEvent.click(await screen.findByText("Ran a command"));
    expect(screen.getByRole("complementary", { name: "Action details" })).toBeTruthy();

    ipc.invoke.mockResolvedValue(response([], { page: { items: [], total: 0, hiddenLocked: 1, vaults: [], agents: [], providers: [] } }));
    await act(async () => useVaultStore.setState({ openVaults: [vault(false)] } as never));

    await waitFor(() => expect(screen.queryAllByText("Ran a command")).toEqual([]));
    expect(screen.queryByRole("complementary", { name: "Action details" })).toBeNull();
    expect(screen.queryByText("df -h")).toBeNull();
  });
});

describe("while its tab is behind another", () => {
  const reads = () => ipc.invoke.mock.calls.filter((c) => c[0] === "agent_activity_list").length;
  const agentActs = () => act(async () => ipc.listeners.get("agent_activity_changed")?.());

  it("reads nothing as agents work, and reads once when it is back in front", async () => {
    ipc.invoke.mockResolvedValue(response());
    const { rerender } = render(<AgentActivityView active={false} />);
    await screen.findByText("Ran a command");
    expect(reads()).toBe(1);
    ipc.invoke.mockResolvedValue(response([rec({ id: "r2", summary: "uptime" }), rec()]));
    await agentActs();
    await agentActs();
    expect(reads()).toBe(1);
    await act(async () => rerender(<AgentActivityView active />));
    expect(reads()).toBe(2);
    expect(screen.getByText("uptime")).toBeInTheDocument();
    await agentActs();
    expect(reads()).toBe(3);
  });

  it("reads nothing on its way back when no agent acted", async () => {
    ipc.invoke.mockResolvedValue(response());
    const { rerender } = render(<AgentActivityView active />);
    await screen.findByText("Ran a command");
    await act(async () => rerender(<AgentActivityView active={false} />));
    await act(async () => rerender(<AgentActivityView active />));
    expect(reads()).toBe(1);
  });

  it("hides a vault's actions the moment it locks", async () => {
    ipc.invoke.mockResolvedValue(response());
    useVaultStore.setState({ openVaults: [{ id: "/v/work.conduit", unlocked: true }] as never });
    render(<AgentActivityView active={false} />);
    await screen.findByText("Ran a command");
    ipc.invoke.mockResolvedValue(response([]));
    await act(async () => useVaultStore.setState({ openVaults: [] }));
    expect(screen.queryByText("Ran a command")).toBeNull();
  });
});
