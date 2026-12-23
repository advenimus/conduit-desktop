import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import ToolRow from "../ToolRow";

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
