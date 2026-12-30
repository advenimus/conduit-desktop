import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Question } from "../../ai/ApprovalQuestionBody";

vi.mock("../../../lib/electron", () => ({ invoke: vi.fn() }));
const { default: ToolRow } = await import("../ToolRow");

afterEach(cleanup);

it("shows a running call by turning a plain element around its icon, and a finished one by a still icon", () => {
  const call = { kind: "tool", id: "t1", name: "mcp__conduit__terminal_execute", input: {} } as const;
  const { container, rerender } = render(<ToolRow block={{ ...call, status: "running" }} />);
  const turning = container.querySelector(".animate-spin");
  expect(turning).toBeInstanceOf(HTMLElement);
  expect(turning?.querySelector("svg")).toHaveAttribute("width", "16");

  rerender(<ToolRow block={{ ...call, status: "done" }} />);
  expect(container.querySelector(".animate-spin")).toBeNull();
});

const QUESTION: Question = {
  request_id: "q1",
  kind: "normal",
  choices: ["once", "deny"],
  vault: { id: "v1", name: "Acme Infrastructure" },
  agent_name: "Claude",
  detail: { type: "tool_call", tool: "terminal_execute", tool_class: "act", target: "web-01", summary: "uptime" },
};

it("folds an answered question into its row once, and the row is at rest afterwards", () => {
  const call = { kind: "tool", id: "t1", name: "mcp__conduit__terminal_execute", input: { command: "uptime" }, status: "running" } as const;
  // jsdom lays nothing out, so the card is given a height.
  const laidOut = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ height: 200 } as DOMRect);
  const { container, rerender } = render(<ToolRow block={call} question={QUESTION} />);
  expect(screen.getByRole("group", { name: "Approval request" })).toHaveTextContent("Waiting for your OK");

  rerender(<ToolRow block={call} />);
  const row = container.querySelector("[data-cv-chat-tool='running']")!;
  expect(row).toHaveClass("cv-fold");
  // jsdom knows no animations, so React listens for the older name.
  fireEvent(row, new Event("webkitAnimationEnd", { bubbles: true }));
  expect(row).not.toHaveClass("cv-fold");
  laidOut.mockRestore();
});

it("marks each line break of a folded command, so two commands do not read as one, and keeps the text as it was", () => {
  const command = "uptime\npsql acme -c 'select 1'";
  const { container, rerender } = render(<ToolRow block={{ kind: "tool", id: "t1", name: "terminal_execute", input: { command }, status: "done" }} />);
  const label = () => container.querySelector("[data-cv-chat-tool-label]")!;
  const marks = () => label().querySelectorAll("[aria-hidden]");
  expect(marks()).toHaveLength(1);
  expect(marks()[0]).toHaveClass("group-open:hidden");
  expect(label().textContent).toBe(command);

  const long = `${"a\n".repeat(150)}${"b\n".repeat(400)}`;
  rerender(<ToolRow block={{ kind: "tool", id: "t2", name: "terminal_execute", input: { command: long }, status: "done" }} />);
  expect(marks().length).toBeLessThanOrEqual(150);
  expect(label().textContent).toBe(long);
});

it("a call that was never asked about is just there", () => {
  const { container } = render(<ToolRow block={{ kind: "tool", id: "t1", name: "uptime", input: {}, status: "done" }} />);
  expect(container.querySelector("details")).not.toHaveClass("cv-fold");
});
