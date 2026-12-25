import { cleanup, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useSettingsStore } from "../../../stores/settingsStore";
import { ScheduleRows, scheduleQuestionTitle, type ScheduleInQuestion } from "../ScheduleInQuestion";

const NEW: ScheduleInQuestion = {
  action: "create",
  current_name: null,
  name: "Backup check",
  instructions: "Check the backups on nas-01.",
  provider: "claude",
  model: null,
  effort: null,
  approval_mode: "full_auto",
  vaults: { kind: "chosen", vaults: [{ id: "v1", name: "Home" }, { id: "v2", name: "Clinic" }] },
  timing: { kind: "hours", every: 6, from: 0 },
  paused: false,
  changes: [],
};

function rows(schedule: ScheduleInQuestion) {
  render(
    <dl>
      <ScheduleRows schedule={schedule} />
    </dl>,
  );
  const terms = screen.getAllByRole("term").map((t) => t.textContent);
  const values = screen.getAllByRole("definition").map((d) => d.textContent);
  return Object.fromEntries(terms.map((t, i) => [t, values[i]]));
}

beforeEach(() => useSettingsStore.setState({ fullAutoAllowed: true }));

describe("a question about an agent's scheduled chat", () => {
  it("names the action and the scheduled chat in its title", () => {
    expect(scheduleQuestionTitle(NEW)).toBe('Set up the scheduled chat "Backup check"?');
    const old = { ...NEW, current_name: "Nightly" };
    expect(scheduleQuestionTitle({ ...old, action: "change" })).toBe('Change the scheduled chat "Nightly"?');
    expect(scheduleQuestionTitle({ ...old, action: "pause" })).toBe('Pause the scheduled chat "Nightly"?');
    expect(scheduleQuestionTitle({ ...old, action: "resume" })).toBe('Resume the scheduled chat "Nightly"?');
    expect(scheduleQuestionTitle({ ...old, action: "delete" })).toBe('Delete the scheduled chat "Nightly"?');
  });

  it("shows what it does, when it runs, its vaults, its mode and its agent", () => {
    expect(rows(NEW)).toEqual({
      Name: "Backup check",
      "Each run": "Check the backups on nas-01.",
      When: "Every 6 hours",
      Vaults: "Home, Clinic",
      Mode: "Full auto: runs act without asking",
      Agent: "Claude",
    });
  });

  it("does not say that runs act without asking while Full auto is locked", () => {
    useSettingsStore.setState({ fullAutoAllowed: false });
    expect(rows(NEW).Mode).toBe("Full auto (locked)");
    cleanup();
    expect(rows({ ...NEW, approval_mode: "ask" }).Mode).toBe("Ask");
  });

  it("shows every open vault and a chosen model in words", () => {
    const shown = rows({ ...NEW, vaults: { kind: "all" }, approval_mode: "ask", provider: "codex", model: "gpt-5" });
    expect([shown.Vaults, shown.Mode, shown.Agent]).toEqual(["Every open vault", "Ask", "Codex (gpt-5)"]);
  });

  it("shows a chosen effort with the model, and marks a change of effort on the agent", () => {
    expect(rows({ ...NEW, provider: "codex", model: "gpt-5", effort: "high" }).Agent).toBe("Codex (gpt-5, High effort)");
    cleanup();
    expect(rows({ ...NEW, effort: "max", action: "change", current_name: "Backup check", changes: ["effort"] }).Agent).toBe("Claude (Max effort)Changed");
  });

  it("marks the parts a change changes, and whether it would be paused", () => {
    render(
      <dl>
        <ScheduleRows schedule={{ ...NEW, action: "change", current_name: "Backup check", paused: true, changes: ["approval_mode", "paused"] }} />
      </dl>,
    );
    const changed = screen.getAllByTitle("Changed by this call").map((el) => el.closest("dd")?.previousElementSibling?.textContent);
    expect(changed).toEqual(["Mode", "State"]);
    expect(screen.getByText("Paused")).toBeTruthy();
  });

  it("marks Full auto as a warning", () => {
    render(
      <dl>
        <ScheduleRows schedule={NEW} />
      </dl>,
    );
    expect(screen.getByText("Full auto: runs act without asking").className).toContain("text-warning");
  });
});
