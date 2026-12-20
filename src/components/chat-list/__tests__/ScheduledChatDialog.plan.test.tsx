import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import ScheduledChatDialog from "../ScheduledChatDialog";
import { useAiStore, type AiTierCapabilities } from "../../../stores/aiStore";

const CAPS: AiTierCapabilities = {
  cli_agents_enabled: true,
  mcp_enabled: true,
  cloud_sync_enabled: false,
  shared_vaults: false,
  tier_name: "free",
  tier_display_name: "Free",
  is_team_member: false,
};

afterEach(() => {
  cleanup();
  useAiStore.setState({ tierCapabilities: null });
});

describe("the scheduled chat dialog and the plan", () => {
  it("tells a Free account in plain words that runs are part of Pro and Team, with the same pill and one See plans link", () => {
    useAiStore.setState({ tierCapabilities: { ...CAPS, scheduled_chats_enabled: false } });
    render(<ScheduledChatDialog chat={null} onSave={vi.fn()} onClose={vi.fn()} />);
    expect(document.querySelector("[data-cv-plan-badge]")?.textContent).toBe("Pro and Team");
    expect(screen.getByText(/Running scheduled chats is part of Pro and Team\./)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /See plans/ })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /upgrade|trial|buy/i })).toBeNull();
  });

  it("shows no plan note when the plan runs scheduled chats, or the plan is not known", () => {
    useAiStore.setState({ tierCapabilities: { ...CAPS, scheduled_chats_enabled: true } });
    const { unmount } = render(<ScheduledChatDialog chat={null} onSave={vi.fn()} onClose={vi.fn()} />);
    expect(document.querySelector("[data-cv-plan-badge]")).toBeNull();
    expect(screen.queryByRole("button", { name: "See plans" })).toBeNull();
    unmount();
    useAiStore.setState({ tierCapabilities: null });
    render(<ScheduledChatDialog chat={null} onSave={vi.fn()} onClose={vi.fn()} />);
    expect(document.querySelector("[data-cv-plan-badge]")).toBeNull();
  });
});
