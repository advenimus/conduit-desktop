import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("../../../../lib/electron", () => ({ invoke: vi.fn(async () => undefined) }));

import MobileTab from "../MobileTab";
import { useAiStore, type AiTierCapabilities } from "../../../../stores/aiStore";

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

describe("Settings, iPhone and iPad: the plan", () => {
  it("says a Free vault is open on one device at a time and offers one See plans link", () => {
    useAiStore.setState({ tierCapabilities: { ...CAPS, vault_max_open_devices: 1 } });
    render(<MobileTab />);
    expect(screen.getByText(/On the Free plan a vault can be open on one device at a time\./)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "See plans" })).toHaveLength(1);
  });

  it("shows no note and no link when the plan allows more devices", () => {
    useAiStore.setState({ tierCapabilities: { ...CAPS, vault_max_open_devices: -1 } });
    render(<MobileTab />);
    expect(screen.queryByText(/On the Free plan/)).toBeNull();
    expect(screen.queryByRole("button", { name: "See plans" })).toBeNull();
  });
});
