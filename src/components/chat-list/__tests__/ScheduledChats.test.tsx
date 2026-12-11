import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScheduledChat } from "../../../stores/scheduledChatsStore";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({ invoke, listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));
const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() }));
vi.mock("../../common/Toast", () => ({ toast }));

import ChatList from "../ChatList";
import ChatListDialogs from "../ChatListDialogs";
import { useChatListUiStore } from "../../../stores/chatListUiStore";
import { useChatListStore } from "../../../stores/chatListStore";
import { useChatStore } from "../../../stores/chatStore";
import { useScheduledChatsStore } from "../../../stores/scheduledChatsStore";
import { useVaultStore } from "../../../stores/vaultStore";

const NOW = new Date(2026, 11, 3, 8, 0).getTime();
const BACKUPS = "f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11";
const RUN = "0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10";

function scheduled(more: Partial<ScheduledChat> = {}): ScheduledChat {
  return {
    id: BACKUPS,
    ownerId: null,
    name: "Backup check",
    instructions: "Check the backups on nas-01.",
    provider: "claude",
    model: null,
    effort: null,
    approvalMode: "ask_for_changes",
    reach: { kind: "all" },
    timing: { kind: "daily", hour: 9, minute: 0 },
    paused: false,
    createdAt: NOW,
    since: NOW,
    lastRunChatId: null,
    nextRunAt: new Date(2026, 11, 3, 9, 0).getTime(),
    waiting: null,
    ...more,
  };
}

let list: ScheduledChat[];
let ranLate: boolean;
const initialChat = useChatStore.getState();
const initialList = useChatListStore.getState();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  list = [scheduled()];
  ranLate = false;
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "chat_list") {
      const run = { chatId: RUN, provider: "claude", title: "Check the backups on nas-01.", createdAt: NOW, updatedAt: NOW, pinned: false, archived: false, live: false, running: false, paused: false, scheduleId: BACKUPS, ranLate };
      return { status: "saved", damaged: 0, chats: [run] };
    }
    if (channel === "scheduled_list") return { scheduled: list };
    if (channel === "scheduled_run_now") return { chatId: RUN };
    if (channel === "chat_saved_read") return { chat: { chatId: RUN, provider: "claude", events: [{ type: "user_message", text: "Check the backups on nas-01." }], skipped: 0, live: true } };
    return undefined;
  });
  Object.values(toast).forEach((fn) => fn.mockReset());
  useChatStore.setState(initialChat, true);
  useChatListStore.setState(initialList, true);
  useChatListUiStore.setState({ dialog: null, showScheduled: false, showArchived: false });
  useScheduledChatsStore.setState({ items: [] });
  useVaultStore.setState({ isUnlocked: true, openVaults: [{ id: "v-home", name: "Home", kind: "personal", unlocked: true }] } as never);
});

afterEach(() => vi.useRealTimers());

async function shownScheduled() {
  render(<><ChatList /><ChatListDialogs /></>);
  await waitFor(() => expect(screen.getByRole("button", { name: /Scheduled/ })).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: /Scheduled/ }));
  return screen.findByRole("region", { name: "Scheduled chats" });
}

const calls = (channel: string) => invoke.mock.calls.filter(([c]) => c === channel).map(([, args]) => args);

describe("scheduled chats in the chat list", () => {
  it("sit in their own group at the bottom, each with when it runs and its next run", async () => {
    const group = await shownScheduled();
    const row = within(group).getByText("Backup check").closest<HTMLElement>("[data-cv-scheduled-chat]")!;
    expect(row.textContent).toContain("Every day at 9:00 AM");
    expect(row.textContent).toContain("Next run today at 9:00 AM");
    const lines = [...row.querySelectorAll("button > span:nth-child(2) > span")].map((l) => l.textContent);
    expect(lines).toEqual(["Backup check", "Every day at 9:00 AM", "Next run today at 9:00 AM"]);
    expect(screen.getByRole("button", { name: /Scheduled/ }).textContent).toContain("1");
  });

  it("says what a scheduled chat is when there are none, on the row that opens them too", async () => {
    list = [];
    const group = await shownScheduled();
    expect(screen.getByRole("button", { name: /Scheduled/ }).textContent).toContain("Run chats on a timer");
    expect(within(group).getByText("No scheduled chats yet")).toBeInTheDocument();
    expect(within(group).getByText(/Run a chat on a timer, like a nightly check/)).toBeInTheDocument();
  });

  it("names the scheduled chat a run belongs to on the run's row, while that scheduled chat exists", async () => {
    render(<><ChatList /><ChatListDialogs /></>);
    const title = await screen.findByText("Check the backups on nas-01.");
    const entry = title.closest<HTMLElement>("[data-cv-chat-entry]")!;
    await waitFor(() => expect(entry.querySelector("[data-cv-chat-schedule-name]")?.textContent).toBe("From Backup check"));
    expect(entry.querySelector("[data-cv-chat-scheduled]")?.getAttribute("title")).toBe("Scheduled run of Backup check");
    useScheduledChatsStore.setState({ items: [] });
    await waitFor(() => expect(entry.querySelector("[data-cv-chat-schedule-name]")).toBeNull());
    expect(entry.querySelector("[data-cv-chat-scheduled]")?.getAttribute("title")).toBe("Scheduled run");
  });

  it("marks each run in the list as a scheduled run, where it shows as a normal chat", async () => {
    render(<><ChatList /><ChatListDialogs /></>);
    const title = await screen.findByText("Check the backups on nas-01.");
    const entry = title.closest<HTMLElement>("[data-cv-chat-entry]")!;
    expect(entry.closest("[data-cv-chat-group]")?.getAttribute("data-cv-chat-group")).toBe("today");
    expect(entry.querySelector("[data-cv-chat-scheduled]")).not.toBeNull();
  });

  it("notes in the list a run that ran late", async () => {
    ranLate = true;
    render(<><ChatList /><ChatListDialogs /></>);
    const entry = (await screen.findByText("Check the backups on nas-01.")).closest<HTMLElement>("[data-cv-chat-entry]")!;
    expect(entry.querySelector("[data-cv-chat-ran-late]")).not.toBeNull();
    expect(entry.textContent).toContain("Ran late");
  });

  it("an on-time run has no late note", async () => {
    render(<><ChatList /><ChatListDialogs /></>);
    const entry = (await screen.findByText("Check the backups on nas-01.")).closest<HTMLElement>("[data-cv-chat-entry]")!;
    expect(entry.querySelector("[data-cv-chat-ran-late]")).toBeNull();
    expect(entry.textContent).not.toContain("Ran late");
  });

  it("tells the user once when a run waits for an unlock, and not for a run that waits on the last one", async () => {
    const PATCH = "a1b2c3d4-3333-4a3c-9e55-2f0c1f6a7d10";
    list = [scheduled({ waiting: { on: "previous_run", chatId: RUN } }), scheduled({ id: PATCH, name: "Patch report", waiting: { on: "vaults", vaults: [{ id: "v-work", name: "Work" }] } })];
    render(<><ChatList /><ChatListDialogs /></>);
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    expect(toast.warning).toHaveBeenCalledWith("Patch report waits for an unlock", "Its run is due. Unlock Work in Conduit to start it.");
    await useScheduledChatsStore.getState().refresh();
    expect(toast.warning).toHaveBeenCalledTimes(1);
    list = [scheduled({ waiting: { on: "any_vault" } }), scheduled({ id: PATCH, name: "Patch report" })];
    await useScheduledChatsStore.getState().refresh();
    expect(toast.warning).toHaveBeenLastCalledWith("Backup check waits for an unlock", "Its run is due. Unlock a vault in Conduit to start it.");
    list = [scheduled({ waiting: { on: "any_vault" } }), scheduled({ id: PATCH, name: "Patch report", waiting: { on: "vaults", vaults: [{ id: "v-work", name: "Work" }] } })];
    await useScheduledChatsStore.getState().refresh();
    expect(toast.warning).toHaveBeenCalledTimes(3);
  });

  it("a run waiting on the plan says it runs on Pro and Team, offers See plans, and raises no unlock notice", async () => {
    list = [scheduled({ waiting: { on: "plan" } })];
    const group = await shownScheduled();
    const row = within(group).getByText("Backup check").closest("[data-cv-scheduled-chat]")!;
    expect(row.textContent).toContain("Runs on Pro and Team");
    expect(within(group).getByText("Scheduled chats run on Pro and Team. They are kept and run again on those plans.")).toBeTruthy();
    fireEvent.click(within(group).getByRole("button", { name: "See plans" }));
    await waitFor(() => expect(calls("auth_open_pricing")).toHaveLength(1));
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("offers no See plans while no run waits on the plan", async () => {
    const group = await shownScheduled();
    expect(within(group).queryByRole("button", { name: "See plans" })).toBeNull();
  });

  it("says when a scheduled chat is paused, or what a due run waits for", async () => {
    list = [scheduled({ paused: true, nextRunAt: null }), scheduled({ id: "a1b2c3d4-3333-4a3c-9e55-2f0c1f6a7d10", name: "Patch report", waiting: { on: "vaults", vaults: [{ id: "v-work", name: "Work" }] } })];
    const group = await shownScheduled();
    expect(within(group).getByText("Backup check").closest("[data-cv-scheduled-chat]")!.textContent).toContain("Paused");
    expect(within(group).getByText("Patch report").closest("[data-cv-scheduled-chat]")!.textContent).toContain("A run waits for Work to open");
  });

  it("the user creates a scheduled chat with its own approval mode, timing and vaults", async () => {
    list = [];
    const group = await shownScheduled();
    fireEvent.click(within(group).getByRole("button", { name: "New scheduled chat" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Weekly report" } });
    fireEvent.change(within(dialog).getByLabelText("Instructions"), { target: { value: "Summarise the week's alerts." } });
    fireEvent.change(within(dialog).getByLabelText("Repeats"), { target: { value: "weekly" } });
    fireEvent.change(within(dialog).getByLabelText("Day of the week"), { target: { value: "1" } });
    fireEvent.change(within(dialog).getByLabelText("Time"), { target: { value: "07:30" } });
    fireEvent.change(within(dialog).getByLabelText("Approval mode"), { target: { value: "full_auto" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(calls("scheduled_create")).toHaveLength(1));
    expect(calls("scheduled_create")[0]).toEqual({
      name: "Weekly report",
      instructions: "Summarise the week's alerts.",
      provider: "claude",
      model: null,
      effort: null,
      approvalMode: "full_auto",
      reach: "all",
      timing: { kind: "weekly", weekday: 1, hour: 7, minute: 30 },
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("asks for every so many hours as a number of hours", async () => {
    list = [];
    const group = await shownScheduled();
    fireEvent.click(within(group).getByRole("button", { name: "New scheduled chat" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Ping check" } });
    fireEvent.change(within(dialog).getByLabelText("Instructions"), { target: { value: "Ping the routers." } });
    fireEvent.change(within(dialog).getByLabelText("Repeats"), { target: { value: "hours" } });
    fireEvent.change(within(dialog).getByLabelText("Hours between runs"), { target: { value: "6" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(calls("scheduled_create")).toHaveLength(1));
    expect(calls("scheduled_create")[0]).toMatchObject({ timing: { kind: "hours", every: 6 } });
  });

  it("marks the field that is missing, next to it, and clears the mark when it is fixed", async () => {
    const group = await shownScheduled();
    fireEvent.click(within(group).getByRole("button", { name: "New scheduled chat" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    const name = within(dialog).getByLabelText("Name");
    expect(within(dialog).getByText("Name the scheduled chat.")).toBeTruthy();
    expect(within(dialog).getByText("Say what the scheduled chat should do.")).toBeTruthy();
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveFocus();
    expect(calls("scheduled_create")).toEqual([]);
    fireEvent.change(name, { target: { value: "Empty" } });
    expect(within(dialog).queryByText("Name the scheduled chat.")).toBeNull();
    expect(within(dialog).getByText("Say what the scheduled chat should do.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(within(dialog).getByLabelText("Instructions")).toHaveFocus();
  });

  it("keeps the dialog and its typed text when the list moves to another place in the shell", async () => {
    const view = render(<><div data-place="pane"><ChatList /></div><ChatListDialogs /></>);
    await waitFor(() => expect(screen.getByRole("button", { name: /Scheduled/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Scheduled/ }));
    fireEvent.click(within(await screen.findByRole("region", { name: "Scheduled chats" })).getByRole("button", { name: "New scheduled chat" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Weekly report" } });
    view.rerender(<><div data-place="rail"><ChatList /></div><ChatListDialogs /></>);
    await waitFor(() => expect(document.querySelector('[data-place="rail"] [data-cv-chat-list]')).not.toBeNull());
    expect(document.querySelector('[data-place="pane"]')).toBeNull();
    expect((within(screen.getByRole("dialog")).getByLabelText("Name") as HTMLInputElement).value).toBe("Weekly report");
    expect(screen.getByRole("region", { name: "Scheduled chats" })).toBeTruthy();
  });

  it("marks the required fields", async () => {
    const group = await shownScheduled();
    fireEvent.click(within(group).getByRole("button", { name: "New scheduled chat" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("aria-required", "true");
    expect(within(dialog).getByLabelText("Instructions")).toHaveAttribute("aria-required", "true");
  });

  it("shows the main process's message when a setup is refused, keeping the dialog open", async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "scheduled_create") throw new Error("The instructions are longer than 4000 characters.");
      if (channel === "scheduled_list") return { scheduled: [] };
      if (channel === "chat_list") return { status: "saved", damaged: 0, chats: [] };
      return undefined;
    });
    const group = await shownScheduled();
    fireEvent.click(within(group).getByRole("button", { name: "New scheduled chat" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Long" } });
    fireEvent.change(within(dialog).getByLabelText("Instructions"), { target: { value: "Do it." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await within(dialog).findByText("The instructions are longer than 4000 characters.")).toBeTruthy();
  });

  it("edits a scheduled chat from its row, starting from what it has", async () => {
    const group = await shownScheduled();
    fireEvent.click(within(group).getByText("Backup check"));
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("Name") as HTMLInputElement).value).toBe("Backup check");
    expect((within(dialog).getByLabelText("Time") as HTMLInputElement).value).toBe("09:00");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Nightly backup check" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("scheduled_update")).toHaveLength(1));
    expect(calls("scheduled_update")[0]).toMatchObject({ id: BACKUPS, name: "Nightly backup check", timing: { kind: "daily", hour: 9, minute: 0 } });
  });

  it("runs a scheduled chat now and opens the run", async () => {
    const group = await shownScheduled();
    const row = within(group).getByText("Backup check").closest<HTMLElement>("[data-cv-scheduled-chat]")!;
    fireEvent.click(within(row).getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(calls("scheduled_run_now")).toEqual([{ id: BACKUPS }]));
    await waitFor(() => expect(useChatStore.getState().chatId).toBe(RUN));
  });

  it("pauses and deletes from the row's menu", async () => {
    const group = await shownScheduled();
    const row = () => within(group).getByText("Backup check").closest<HTMLElement>("[data-cv-scheduled-chat]")!;
    fireEvent.click(within(row()).getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Pause" }));
    await waitFor(() => expect(calls("scheduled_set_paused")).toEqual([{ id: BACKUPS, paused: true }]));
    fireEvent.click(within(row()).getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls("scheduled_delete")).toEqual([{ id: BACKUPS }]));
  });
});
