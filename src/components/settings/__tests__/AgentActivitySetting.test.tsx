import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const open = vi.hoisted(() => ({ openAgentActivityView: vi.fn() }));
vi.mock("../../../lib/openDashboard", () => open);

import AgentActivitySetting from "../tabs/AgentActivitySetting";

describe("Agent activity in Settings", () => {
  it("closes Settings and opens the Agent activity view", () => {
    const onClose = vi.fn();
    render(<AgentActivitySetting onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /Open agent activity/ }));
    expect(onClose).toHaveBeenCalled();
    expect(open.openAgentActivityView).toHaveBeenCalled();
  });
});
