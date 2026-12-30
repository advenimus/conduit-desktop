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
import { useAuthStore } from "../../../stores/authStore";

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
    memoryOff: false,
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

type Run = { chatId: string; createdAt: number; failed?: boolean; running?: boolean; ranLate?: boolean; scheduleId?: string; archived?: boolean };

let list: ScheduledChat[];
let saving: string;
let ranLate: boolean;
let extraRuns: Run[];
const initialChat = useChatStore.getState();
const initialList = useChatListStore.getState();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  list = [scheduled()];
  saving = "saved";
  ranLate = false;
  extraRuns = [];
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "chat_list") {
      const run = { chatId: RUN, provider: "claude", title: "Check the backups on nas-01.", createdAt: NOW, updatedAt: NOW, pinned: false, archived: false, live: false, running: false, paused: false, failed: false, scheduleId: BACKUPS, ranLate };
      const more = extraRuns.map((r) => ({ ...run, title: `Run ${r.chatId}`, updatedAt: r.createdAt, ranLate: false, scheduleId: BACKUPS, ...r }));
      return { status: "saved", damaged: 0, chats: [run, ...more] };
    }
    if (channel === "scheduled_list") return { scheduled: list, saving };
    if (channel === "scheduled_start_over") {
      saving = "saved";
      return undefined;
    }
    if (channel === "scheduled_run_now") return { chatId: RUN };
    if (channel === "chat_saved_read") return { chat: { chatId: RUN, provider: "claude", events: [{ type: "user_message", text: "Check the backups on nas-01." }], skipped: 0, live: true } };
    return undefined;
  });
  Object.values(toast).forEach((fn) => fn.mockReset());
  useChatStore.setState(initialChat, true);
  useChatListStore.setState(initialList, true);
  useChatListUiStore.setState({ dialog: null, showScheduled: false, showArchived: false });
  useScheduledChatsStore.setState({ items: [], saving: null });
  useAuthStore.setState({ profile: null });
  useVaultStore.setState({ isUnlocked: true, openVaults: [{ id: "v-home", name: "Home", kind: "personal", unlocked: true }] } as never);
});

afterEach(() => vi.useRealTimers());

const scheduledRow = () => document.querySelector<HTMLButtonElement>("[data-cv-scheduled-toggle]")!;

async function shownScheduled() {
  render(<><ChatList /><ChatListDialogs /></>);
  await waitFor(() => expect(scheduledRow()).toBeTruthy());
  fireEvent.click(scheduledRow());
  return screen.findByRole("region", { name: "Scheduled" });
}

const cardOf = (view: HTMLElement, name: string) => within(view).getByText(name).closest<HTMLElement>("[data-cv-scheduled-chat]")!;

const calls = (channel: string) => invoke.mock.calls.filter(([c]) => c === channel).map(([, args]) => args);

describe("whether scheduled chats are saved", () => {
  it("warns that an edit failed to save and must be retried", async () => {
    saving = "write_failed";
    const view = await shownScheduled();
    expect(await within(view).findByText(/could not save scheduled chats/i)).toBeVisible();
  });

  it("says when the saved scheduled chats can't be read, and starts over only after the user confirms", async () => {
    saving = "unreadable";
    const view = await shownScheduled();
    const notice = await waitFor(() => view.querySelector<HTMLElement>('[data-cv-scheduled-saving="unreadable"]')!);
    expect(notice.textContent).toContain("Scheduled chats saved earlier can't be read on this computer");
    fireEvent.click(within(notice).getByRole("button", { name: "Delete and start over" }));
    const confirm = await screen.findByRole("dialog");
    expect(calls("scheduled_start_over")).toHaveLength(0);
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls("scheduled_start_over")).toHaveLength(1));
    await waitFor(() => expect(view.querySelector("[data-cv-scheduled-saving]")).toBeNull());
    expect(toast.success).toHaveBeenCalledWith("Saved scheduled chats deleted", "New scheduled chats are saved again.");
  });

  it("says when scheduled chats are kept only until Conduit quits", async () => {
    saving = "not_saved";
    const view = await shownScheduled();
    await waitFor(() => expect(view.querySelector('[data-cv-scheduled-saving="not_saved"]')).toBeTruthy());
  });
});

describe("scheduled chats in the chat list", () => {
  it("lists each scheduled chat with when it runs, its next run, on or off, and its last run", async () => {
    const view = await shownScheduled();
    const card = cardOf(view, "Backup check");
    const name = card.querySelector("[data-cv-scheduled-name]")!.textContent;
    const summary = [...card.querySelectorAll("[data-cv-scheduled-summary] > span")].map((l) => l.textContent);
    expect([name, ...summary]).toEqual(["Backup check", "Every day at 9:00 AM · Default", "Next run today at 9:00 AM"]);
    expect(card.querySelector("[data-cv-scheduled-last-run]")!.textContent).toBe("DoneToday at 8:00 AM");
    expect(within(card).getByRole("switch", { name: "Run Backup check on schedule" })).toHaveAttribute("aria-checked", "true");
    expect(scheduledRow().textContent).toBe("Scheduled1");
  });

  it("shows the model each run starts on, and the effort when it is not the provider's default, as the model button words them", async () => {
    list = [
      scheduled({ model: "opus", effort: "high" }),
      scheduled({ id: "a1b2c3d4-0000-4000-8000-000000000001", name: "Codex check", provider: "codex", model: null, effort: "medium" }),
    ];
    const view = await shownScheduled();
    const modelLine = (name: string) => cardOf(view, name).querySelector("[data-cv-scheduled-model]")?.textContent;
    expect([modelLine("Backup check"), modelLine("Codex check")]).toEqual(["Opus · High", "Default"]);
  });

  it("names the row only Scheduled, and shows the compact empty line under its New button", async () => {
    list = [];
    useAuthStore.setState({ profile: { tier: { name: "Pro", features: { scheduled_chats_enabled: true } } } } as never);
    const view = await shownScheduled();
    expect(scheduledRow().textContent).toBe("Scheduled");
    expect(within(view).getByText("No scheduled chats yet").closest("[data-cv-scheduled-empty]")).toHaveClass("min-h-7");
    expect(view.querySelector("[data-cv-scheduled-empty] svg")).toBeNull();
    expect(within(view).getAllByRole("button", { name: "New scheduled chat" })).toHaveLength(1);
  });

  it("says on the Free plan, before anything is made, that scheduled chats run on Pro and Team", async () => {
    list = [];
    useAuthStore.setState({ profile: { tier: { name: "Free", features: {} } } } as never);
    const view = await shownScheduled();
    expect(within(view).getByText("Scheduled chats run on Pro and Team")).toBeInTheDocument();
    expect(within(view).queryByText("No scheduled chats yet")).toBeNull();
    expect(within(view).queryByRole("button", { name: /plans/i })).toBeNull();
    expect(within(view).getAllByRole("button", { name: "New scheduled chat" })).toHaveLength(1);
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
    const view = await shownScheduled();
    expect(cardOf(view, "Backup check").textContent).toContain("Runs on Pro and Team");
    expect(within(view).getByText("Scheduled chats run on Pro and Team. They are kept and run again on those plans.")).toBeTruthy();
    fireEvent.click(within(view).getByRole("button", { name: "See plans" }));
    await waitFor(() => expect(calls("auth_open_pricing")).toHaveLength(1));
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("offers no See plans while no run waits on the plan", async () => {
    const view = await shownScheduled();
    expect(within(view).queryByRole("button", { name: "See plans" })).toBeNull();
  });

  it("says when a scheduled chat is paused, or what a due run waits for", async () => {
    list = [scheduled({ paused: true, nextRunAt: null }), scheduled({ id: "a1b2c3d4-3333-4a3c-9e55-2f0c1f6a7d10", name: "Patch report", waiting: { on: "vaults", vaults: [{ id: "v-work", name: "Work" }] } })];
    const view = await shownScheduled();
    expect(cardOf(view, "Backup check").textContent).toContain("Paused");
    expect(within(cardOf(view, "Backup check")).getByRole("switch")).toHaveAttribute("aria-checked", "false");
    expect(cardOf(view, "Patch report").textContent).toContain("A run waits for Work to open");
  });

  it("the user creates a scheduled chat with its own approval mode, timing and vaults", async () => {
    list = [];
    const view = await shownScheduled();
    fireEvent.click(within(view).getByRole("button", { name: "New scheduled chat" }));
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
      memoryOff: false,
      timing: { kind: "weekly", weekday: 1, hour: 7, minute: 30 },
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("asks for every so many hours as a number of hours", async () => {
    list = [];
    const view = await shownScheduled();
    fireEvent.click(within(view).getByRole("button", { name: "New scheduled chat" }));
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
    const view = await shownScheduled();
    fireEvent.click(within(view).getByRole("button", { name: "New scheduled chat" }));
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
    await waitFor(() => expect(scheduledRow()).toBeTruthy());
    fireEvent.click(scheduledRow());
    fireEvent.click(within(await screen.findByRole("region", { name: "Scheduled" })).getByRole("button", { name: "New scheduled chat" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Weekly report" } });
    view.rerender(<><div data-place="rail"><ChatList /></div><ChatListDialogs /></>);
    await waitFor(() => expect(document.querySelector('[data-place="rail"] [data-cv-chat-list]')).not.toBeNull());
    expect(document.querySelector('[data-place="pane"]')).toBeNull();
    expect((within(screen.getByRole("dialog")).getByLabelText("Name") as HTMLInputElement).value).toBe("Weekly report");
    expect(screen.getByRole("region", { name: "Scheduled" })).toBeTruthy();
  });

  it("marks the required fields", async () => {
    const view = await shownScheduled();
    fireEvent.click(within(view).getByRole("button", { name: "New scheduled chat" }));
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
    const view = await shownScheduled();
    fireEvent.click(within(view).getByRole("button", { name: "New scheduled chat" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Long" } });
    fireEvent.change(within(dialog).getByLabelText("Instructions"), { target: { value: "Do it." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await within(dialog).findByText("The instructions are longer than 4000 characters.")).toBeTruthy();
  });

  it("edits a scheduled chat from its menu, starting from what it has", async () => {
    const view = await shownScheduled();
    fireEvent.click(within(cardOf(view, "Backup check")).getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Change" }));
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("Name") as HTMLInputElement).value).toBe("Backup check");
    expect((within(dialog).getByLabelText("Time") as HTMLInputElement).value).toBe("09:00");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Nightly backup check" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("scheduled_update")).toHaveLength(1));
    expect(calls("scheduled_update")[0]).toMatchObject({ id: BACKUPS, name: "Nightly backup check", timing: { kind: "daily", hour: 9, minute: 0 } });
  });

  it("shows Run now and More on the card without hovering", async () => {
    const view = await shownScheduled();
    const card = cardOf(view, "Backup check");
    const hiddenUntilHover = (el: HTMLElement) => {
      for (let node: HTMLElement | null = el; node && node !== card; node = node.parentElement) if (node.classList.contains("opacity-0")) return true;
      return false;
    };
    expect(hiddenUntilHover(within(card).getByRole("button", { name: "Run now" }))).toBe(false);
    expect(hiddenUntilHover(within(card).getByRole("button", { name: "More" }))).toBe(false);
  });

  it("runs a scheduled chat now and opens the run", async () => {
    const view = await shownScheduled();
    fireEvent.click(within(cardOf(view, "Backup check")).getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(calls("scheduled_run_now")).toEqual([{ id: BACKUPS }]));
    await waitFor(() => expect(useChatStore.getState().chatId).toBe(RUN));
  });

  it("turns a scheduled chat off and on with its switch, and deletes it from its menu", async () => {
    const view = await shownScheduled();
    const row = () => cardOf(view, "Backup check");
    fireEvent.click(within(row()).getByRole("switch", { name: "Run Backup check on schedule" }));
    await waitFor(() => expect(calls("scheduled_set_paused")).toEqual([{ id: BACKUPS, paused: true }]));
    list = [scheduled({ paused: true, nextRunAt: null })];
    await useScheduledChatsStore.getState().refresh();
    await waitFor(() => expect(within(row()).getByRole("switch")).toHaveAttribute("aria-checked", "false"));
    fireEvent.click(within(row()).getByRole("switch"));
    await waitFor(() => expect(calls("scheduled_set_paused")).toEqual([{ id: BACKUPS, paused: true }, { id: BACKUPS, paused: false }]));
    fireEvent.click(within(row()).getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls("scheduled_delete")).toEqual([{ id: BACKUPS }]));
  });
});

describe("the Scheduled view over the chat list", () => {
  const HOUR = 60 * 60 * 1000;
  const runIds = (view: HTMLElement) => [...view.querySelectorAll("[data-cv-scheduled-run]")].map((el) => el.getAttribute("data-cv-scheduled-run"));

  it("takes the pane body while open, marks the Scheduled row, and moves focus into it", async () => {
    const view = await shownScheduled();
    expect(view).toHaveFocus();
    expect(scheduledRow()).toHaveAttribute("aria-expanded", "true");
    expect(scheduledRow()).toHaveAttribute("data-selected");
    expect(scheduledRow().getAttribute("aria-controls")).toBe(view.id);
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
    expect(document.querySelector("[data-cv-chat-list-head]")!.closest("[inert]")).not.toBeNull();
  });

  it("closes with its back button, with Escape, and from the Scheduled row, focus going back to the row", async () => {
    const view = await shownScheduled();
    fireEvent.click(within(view).getByRole("button", { name: "Back to chats (Esc)" }));
    await waitFor(() => expect(document.querySelector("[data-cv-scheduled]")).toBeNull());
    expect(scheduledRow()).toHaveFocus();
    expect(scheduledRow()).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "New chat" })).toBeTruthy();

    fireEvent.click(scheduledRow());
    const again = await screen.findByRole("region", { name: "Scheduled" });
    fireEvent.keyDown(within(again).getByText("Backup check"), { key: "Escape" });
    await waitFor(() => expect(document.querySelector("[data-cv-scheduled]")).toBeNull());
    expect(scheduledRow()).toHaveFocus();

    fireEvent.click(scheduledRow());
    await screen.findByRole("region", { name: "Scheduled" });
    fireEvent.click(scheduledRow());
    await waitFor(() => expect(document.querySelector("[data-cv-scheduled]")).toBeNull());
  });

  it("leaves Escape to a menu open inside it", async () => {
    const view = await shownScheduled();
    fireEvent.click(within(cardOf(view, "Backup check")).getByRole("button", { name: "More" }));
    const item = await screen.findByRole("menuitem", { name: "Change" });
    fireEvent.keyDown(item, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(screen.getByRole("region", { name: "Scheduled" })).toBeTruthy();
  });

  it("returns to the chat list as it was: the same list, its scroll, its search text and its tab", async () => {
    render(<><ChatList /><ChatListDialogs /></>);
    await screen.findByText("Check the backups on nas-01.");
    const search = screen.getByLabelText("Search chats") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "backups" } });
    const scroller = document.querySelector<HTMLElement>("[data-cv-chat-group]")!.parentElement!;
    scroller.scrollTop = 120;
    fireEvent.click(scheduledRow());
    const view = await screen.findByRole("region", { name: "Scheduled" });
    fireEvent.click(within(view).getByRole("button", { name: "Back to chats (Esc)" }));
    await waitFor(() => expect(document.querySelector("[data-cv-scheduled]")).toBeNull());
    expect(document.querySelector<HTMLElement>("[data-cv-chat-group]")!.parentElement).toBe(scroller);
    expect(scroller.scrollTop).toBe(120);
    expect((screen.getByLabelText("Search chats") as HTMLInputElement).value).toBe("backups");

    useChatListStore.setState({ view: "needs_you" });
    fireEvent.click(scheduledRow());
    await screen.findByRole("region", { name: "Scheduled" });
    fireEvent.click(scheduledRow());
    await waitFor(() => expect(document.querySelector("[data-cv-scheduled]")).toBeNull());
    expect(useChatListStore.getState().view).toBe("needs_you");
  });

  it("shows a lone scheduled chat's runs, newest first, each with how it went, and opens a run's chat", async () => {
    extraRuns = [
      { chatId: "run-failed", createdAt: NOW - 24 * HOUR, failed: true },
      { chatId: "run-late", createdAt: NOW - 48 * HOUR, ranLate: true, archived: true },
      { chatId: "run-other", createdAt: NOW - HOUR, scheduleId: "someone-else" },
    ];
    const view = await shownScheduled();
    const card = cardOf(view, "Backup check");
    await waitFor(() => expect(runIds(card)).toEqual([RUN, "run-failed", "run-late"]));
    expect(within(card).getByRole("button", { name: /^Runs/ })).toHaveAttribute("aria-expanded", "true");
    const results = [...card.querySelectorAll("[data-cv-scheduled-run]")].map((el) => [el.getAttribute("data-cv-scheduled-run-result"), el.textContent]);
    expect(results).toEqual([
      ["done", "Today at 8:00 AMDone"],
      ["failed", "Yesterday at 8:00 AMFailed"],
      ["done", `${new Date(NOW - 48 * HOUR).toLocaleDateString([], { month: "short", day: "numeric" })} at 8:00 AMRan lateDone`],
    ]);
    fireEvent.click(within(card.querySelector<HTMLElement>('[data-cv-scheduled-run="run-failed"]')!).getByRole("button"));
    await waitFor(() => expect(useChatStore.getState().chatId).toBe("run-failed"));
    expect(screen.getByRole("region", { name: "Scheduled" })).toBeTruthy();
    await waitFor(() => expect(card.querySelector('[data-cv-scheduled-run="run-failed"] [data-selected]')).not.toBeNull());
  });

  it("says a run started late under its time, on a line the result beside it cannot cut off", async () => {
    extraRuns = [{ chatId: "run-late", createdAt: NOW - 48 * HOUR, ranLate: true }];
    const view = await shownScheduled();
    const card = cardOf(view, "Backup check");
    await waitFor(() => expect(runIds(card)).toContain("run-late"));
    const run = card.querySelector<HTMLElement>('[data-cv-scheduled-run="run-late"]')!;
    const late = within(run).getByText("Ran late");
    expect(late).toHaveAttribute("title", "Started late, for a run time it missed");
    expect(late.parentElement).not.toHaveTextContent(/at 8:00 AM/);
    expect(within(run).getByRole("button")).toContainElement(late);
  });

  it("says a failed or working last run on the card, and collapses and expands the runs", async () => {
    extraRuns = [{ chatId: "run-newest", createdAt: NOW + 60_000, failed: true }];
    list = [scheduled(), scheduled({ id: "a1b2c3d4-3333-4a3c-9e55-2f0c1f6a7d10", name: "Patch report" })];
    const view = await shownScheduled();
    const card = cardOf(view, "Backup check");
    await waitFor(() => expect(card.querySelector("[data-cv-scheduled-last-run]")?.getAttribute("data-cv-scheduled-last-run")).toBe("failed"));
    expect(cardOf(view, "Patch report").textContent).toContain("No runs yet");
    const toggle = within(card).getByRole("button", { name: /^Runs/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(card.querySelector("[data-cv-scheduled-history]")).toBeNull();
    fireEvent.click(toggle);
    expect(runIds(card)).toEqual(["run-newest", RUN]);
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)).toContainElement(card.querySelector<HTMLElement>("[data-cv-scheduled-history]"));
    fireEvent.click(toggle);
    expect(card.querySelector("[data-cv-scheduled-history]")).toBeNull();
  });

  it("lists five runs, then all of them on request", async () => {
    extraRuns = Array.from({ length: 6 }, (_, i) => ({ chatId: `run-${i}`, createdAt: NOW - (i + 1) * 24 * HOUR }));
    const view = await shownScheduled();
    const card = cardOf(view, "Backup check");
    await waitFor(() => expect(runIds(card)).toHaveLength(5));
    fireEvent.click(within(card).getByRole("button", { name: "Show all 7 runs" }));
    expect(runIds(card)).toHaveLength(7);
  });
});
