/** The log with columns and the short Timeline are the same row to the pointer and the keyboard. */
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Timeline, TimelineItem } from "@conduit/design-system";
import { ActivityTimeline } from "../ActivityTimeline";
import type { ActivityRecord } from "../../../types/agentActivity";

const RECORD = { id: "a1", at: "2026-12-29T10:00:00.000Z", tool: "terminal_execute", outcome: "allowed", was_asked: false, agent: { name: "Claude" } } as unknown as ActivityRecord;
/** Height, pointer and focus. */
const ROW_LOOK = ["min-h-row-lg", "rounded-md", "focus-ring", "hover:bg-hover", "active:bg-selected"];

it("a row of the log has the height, hover and focus of a Timeline line", () => {
  render(
    <>
      <ActivityTimeline items={[RECORD]} selectedId={null} onSelect={() => {}} />
      <Timeline>
        <TimelineItem time="2m ago" onClick={() => {}}>
          Ran a command
        </TimelineItem>
      </Timeline>
    </>,
  );
  const [logged, line] = screen.getAllByRole("button");
  expect([...line.classList]).toEqual(expect.arrayContaining(ROW_LOOK));
  expect([...logged.classList]).toEqual(expect.arrayContaining(ROW_LOOK));
});
