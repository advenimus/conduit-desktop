// Full auto in a scheduled chat's setup: while it is locked it cannot be picked, and a scheduled chat
// already set to it keeps the setting and says what its runs do meanwhile.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ScheduledChatDialog from "../ScheduledChatDialog";
import type { ScheduledChat } from "../../../stores/scheduledChatsStore";
import { useSettingsStore } from "../../../stores/settingsStore";

const ON_FULL_AUTO: ScheduledChat = {
  id: "s1",
  ownerId: null,
  name: "Backups",
  instructions: "Check the backups.",
  provider: "claude",
  model: null,
  effort: null,
  approvalMode: "full_auto",
  reach: { kind: "all" },
  memoryOff: false,
  timing: { kind: "daily", hour: 9, minute: 0 },
  paused: false,
  createdAt: 1,
  since: 1,
  lastRunChatId: null,
  nextRunAt: 2,
  waiting: null,
};

const mode = () => screen.getByRole("combobox", { name: "Approval mode" }) as HTMLSelectElement;
const choices = () => [...mode().options].map((o) => [o.text, o.disabled]);

beforeEach(() => useSettingsStore.setState({ fullAutoAllowed: false }));
afterEach(cleanup);

describe("Full auto in a scheduled chat's setup", () => {
  it("cannot be picked while it is locked, and says where to allow it", () => {
    render(<ScheduledChatDialog chat={{ ...ON_FULL_AUTO, approvalMode: "ask" }} onSave={vi.fn()} onClose={vi.fn()} />);
    expect(choices()).toEqual([["Ask", false], ["Ask for changes", false], ["Full auto (locked)", true]]);
    expect(screen.getByText(/Full auto is locked\. Allow it in Settings, Chats and agents\./)).toBeInTheDocument();
  });

  it("can be picked once the user allowed it", () => {
    useSettingsStore.setState({ fullAutoAllowed: true });
    render(<ScheduledChatDialog chat={{ ...ON_FULL_AUTO, approvalMode: "ask" }} onSave={vi.fn()} onClose={vi.fn()} />);
    expect(choices()).toEqual([["Ask", false], ["Ask for changes", false], ["Full auto", false]]);
    expect(screen.queryByText(/locked/)).toBeNull();
  });

  it("stays the setting of a scheduled chat already set to it, which is told its runs ask for changes", async () => {
    const onSave = vi.fn(async () => {});
    render(<ScheduledChatDialog chat={ON_FULL_AUTO} onSave={onSave} onClose={vi.fn()} />);
    expect(mode().value).toBe("full_auto");
    expect(screen.getByText("Full auto is locked, so this runs as Ask for changes. Allow it in Settings, Chats and agents.")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Nightly backups" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: "Nightly backups", approvalMode: "full_auto" })));
  });
});
