import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ScheduledChatDialog from "../ScheduledChatDialog";
import type { ScheduledChat } from "../../../stores/scheduledChatsStore";

afterEach(cleanup);

const effort = () => screen.getByRole("combobox", { name: "Effort" }) as HTMLSelectElement;
const values = (select: HTMLSelectElement) => [...select.options].map((o) => o.value);

const SAVED: ScheduledChat = {
  id: "s1",
  ownerId: null,
  name: "Backups",
  instructions: "Check the backups.",
  provider: "claude",
  model: null,
  effort: "high",
  approvalMode: "ask",
  reach: { kind: "all" },
  timing: { kind: "daily", hour: 9, minute: 0 },
  paused: false,
  createdAt: 1,
  since: 1,
  lastRunChatId: null,
  nextRunAt: 2,
  waiting: null,
};

function fillAndSave() {
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Backups" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Instructions" }), { target: { value: "Check the backups." } });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
}

describe("the effort of a scheduled chat", () => {
  it("is picked in the dialog, from Claude Code's own default up to max", () => {
    render(<ScheduledChatDialog chat={null} onSave={vi.fn()} onClose={vi.fn()} />);
    expect(values(effort())).toEqual(["", "low", "medium", "high", "xhigh", "max"]);
    expect(effort().value).toBe("");
    expect([...effort().options][0].textContent).toBe("Default");
  });

  it("starts a Codex scheduled chat on medium, with no default entry of its own", () => {
    render(<ScheduledChatDialog chat={null} onSave={vi.fn()} onClose={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Agent" }), { target: { value: "codex" } });
    expect(values(effort())).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(effort().value).toBe("medium");
  });

  it("is saved with the scheduled chat", async () => {
    const onSave = vi.fn(async () => {});
    render(<ScheduledChatDialog chat={null} onSave={onSave} onClose={vi.fn()} />);
    fireEvent.change(effort(), { target: { value: "xhigh" } });
    fillAndSave();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ provider: "claude", effort: "xhigh" })));
  });

  it("saves the default as null", async () => {
    const onSave = vi.fn(async () => {});
    render(<ScheduledChatDialog chat={null} onSave={onSave} onClose={vi.fn()} />);
    fillAndSave();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ effort: null })));
  });

  it("shows the effort a saved scheduled chat has, and changes it", async () => {
    const onSave = vi.fn(async () => {});
    render(<ScheduledChatDialog chat={SAVED} onSave={onSave} onClose={vi.fn()} />);
    expect(effort().value).toBe("high");
    fireEvent.change(effort(), { target: { value: "low" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ effort: "low" })));
  });
});
