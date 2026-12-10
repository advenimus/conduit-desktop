import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AiTab from "../AiTab";
import { useAiStore } from "../../../../stores/aiStore";

vi.mock("../../../../lib/electron", () => ({ invoke: vi.fn(async () => null) }));

describe("AiTab", () => {
  it("leads with the providers on this computer, and says what the default engine is for", () => {
    useAiStore.setState({ engineAvailability: {} as never, checkEngineAvailability: async () => {} });
    render(<AiTab settings={{ default_engine: "claude-code", cli_font_size: 14 } as never} setSettings={() => {}} onClose={() => {}} />);
    const providers = screen.getByText("Providers on this computer");
    const engine = screen.getByText("Default Engine");
    expect(providers.compareDocumentPosition(engine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/Used when you open the AI panel\. A chat keeps the provider it started with/)).toBeTruthy();
    expect(screen.queryByText(/switch anytime in the chat header/)).toBeNull();
  });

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
        "While on, any program running as you on this computer can use Conduit's tools, under the approval mode below.",
        { exact: false },
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Terminal chats do not need this on.",
        { exact: false },
      ),
    ).toBeTruthy();

    fireEvent.click(toggle);
    expect(setSettings).toHaveBeenCalledWith({ ...settings, allow_external_agents: true });
  });

  it("shows the one external agent approval mode, starting at Ask for changes, and changes it in the form", () => {
    useAiStore.setState({ engineAvailability: {} as never, checkEngineAvailability: async () => {} });
    const setSettings = vi.fn();
    const settings = { default_engine: "claude-code", cli_font_size: 14, allow_external_agents: true, external_agent_mode: "ask_for_changes" };
    render(<AiTab settings={settings as never} setSettings={setSettings} onClose={() => {}} />);

    const select = screen.getByRole("combobox", { name: "External agent approval mode" }) as HTMLSelectElement;
    expect(select.value).toBe("ask_for_changes");
    expect([...select.options].map((o) => o.text)).toEqual(["Ask", "Ask for changes", "Full auto"]);
    expect(screen.getByText(/One mode for every external agent and every terminal chat\./)).toBeTruthy();

    fireEvent.change(select, { target: { value: "full_auto" } });
    expect(setSettings).toHaveBeenCalledWith({ ...settings, external_agent_mode: "full_auto" });
  });

  it("deletes old chats only when the user picks a time, off by default", () => {
    useAiStore.setState({ engineAvailability: {} as never, checkEngineAvailability: async () => {} });
    const setSettings = vi.fn();
    const settings = { default_engine: "claude-code", cli_font_size: 14 };
    render(<AiTab settings={settings as never} setSettings={setSettings} onClose={() => {}} />);

    const select = screen.getByRole("combobox", { name: "Delete old chats" }) as HTMLSelectElement;
    expect(select.value).toBe("0");
    expect([...select.options].map((o) => o.text)).toEqual(["Never", "After 30 days", "After 90 days", "After 6 months", "After 1 year"]);
    expect(screen.getByText(/Pinned chats and chats running now are kept\./)).toBeTruthy();
    fireEvent.change(select, { target: { value: "90" } });
    expect(setSettings).toHaveBeenCalledWith({ ...settings, chat_auto_delete_days: 90 });
  });
});
