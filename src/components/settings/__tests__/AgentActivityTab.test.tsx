import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const open = vi.hoisted(() => ({ openAgentActivityView: vi.fn() }));
vi.mock("../../../lib/openDashboard", () => open);

import AgentActivityTab from "../tabs/AgentActivityTab";

describe("Agent activity in Settings", () => {
  it("closes Settings and opens the Agent activity view", () => {
    const onClose = vi.fn();
    render(<AgentActivityTab onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /Open Agent activity/ }));
    expect(onClose).toHaveBeenCalled();
    expect(open.openAgentActivityView).toHaveBeenCalled();
  });
});
