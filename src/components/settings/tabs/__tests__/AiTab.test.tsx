import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AiTab from "../AiTab";
import { useAiStore } from "../../../../stores/aiStore";

vi.mock("../../../../lib/electron", () => ({ invoke: vi.fn(async () => null) }));

describe("AiTab", () => {
  it("shows no MCP tool call counter or limit", () => {
    useAiStore.setState({
      tierCapabilities: { mcp_enabled: true, mcp_daily_quota: -1 } as never,
      engineAvailability: {} as never,
      checkEngineAvailability: async () => {},
    });
    render(<AiTab settings={{ default_engine: "claude-code", cli_font_size: 14 } as never} setSettings={() => {}} onClose={() => {}} />);
    expect(screen.getByText("MCP Server Setup")).toBeTruthy();
    expect(screen.queryByText(/tool calls/i)).toBeNull();
    expect(screen.queryByText(/quota/i)).toBeNull();
  });

  it('shows the "Allow external agents" switch with one plain line, and flips it in the form', () => {
    useAiStore.setState({ engineAvailability: {} as never, checkEngineAvailability: async () => {} });
    const setSettings = vi.fn();
    const settings = { default_engine: "claude-code", cli_font_size: 14, allow_external_agents: false };
    render(<AiTab settings={settings as never} setSettings={setSettings} onClose={() => {}} />);

    const toggle = screen.getByRole("switch", { name: "Allow external agents" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(
      screen.getByText(
        "While on, any program running as you on this computer can use Conduit's tools under the external agent approval mode.",
      ),
    ).toBeTruthy();

    fireEvent.click(toggle);
    expect(setSettings).toHaveBeenCalledWith({ ...settings, allow_external_agents: true });
  });
});
