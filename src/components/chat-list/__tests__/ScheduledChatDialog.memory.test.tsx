import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ScheduledChatDialog from "../ScheduledChatDialog";
import type { ScheduledChat } from "../../../stores/scheduledChatsStore";

afterEach(cleanup);

const SAVED: ScheduledChat = {
  id: "s1",
  ownerId: null,
  name: "Backups",
  instructions: "Check the backups.",
  provider: "claude",
  model: null,
  effort: null,
  approvalMode: "ask",
  reach: { kind: "all" },
  memoryOff: true,
  timing: { kind: "daily", hour: 9, minute: 0 },
  paused: false,
  createdAt: 1,
  since: 1,
  lastRunChatId: null,
  nextRunAt: 2,
  waiting: null,
};

const choice = () => screen.getByRole("checkbox", { name: /Don't use memory/ }) as HTMLInputElement;

function fillAndSave() {
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Backups" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Instructions" }), { target: { value: "Check the backups." } });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
}

describe("the memory choice of a scheduled chat", () => {
  it("is off by default, so each run uses memory", async () => {
    const onSave = vi.fn(async () => {});
    render(<ScheduledChatDialog chat={null} onSave={onSave} onClose={vi.fn()} />);
    expect(choice().checked).toBe(false);
    fillAndSave();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ memoryOff: false })));
  });

  it("is saved with the setup when the user picks \"Don't use memory\"", async () => {
    const onSave = vi.fn(async () => {});
    render(<ScheduledChatDialog chat={null} onSave={onSave} onClose={vi.fn()} />);
    fireEvent.click(choice());
    fillAndSave();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ memoryOff: true })));
  });

  it("shows what a saved scheduled chat has, and changes it", async () => {
    const onSave = vi.fn(async () => {});
    render(<ScheduledChatDialog chat={SAVED} onSave={onSave} onClose={vi.fn()} />);
    expect(choice().checked).toBe(true);
    fireEvent.click(choice());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ memoryOff: false })));
  });
});
