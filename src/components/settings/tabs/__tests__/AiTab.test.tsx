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
    expect(screen.getByText(/Used when you open the AI panel\. Chats start on the provider set under New chats/)).toBeTruthy();
    expect(screen.queryByText(/switch anytime in the chat header/)).toBeNull();
  });

  it("groups the tab under New chats, Chats, External agents and AI panel headings, with the providers first", () => {
    useAiStore.setState({ engineAvailability: {} as never, checkEngineAvailability: async () => {} });
    render(<AiTab settings={{ default_engine: "claude-code", cli_font_size: 14 } as never} setSettings={() => {}} onClose={() => {}} />);
    expect([...document.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["New chats", "Chats", "External agents", "AI panel"]);
    const order = ["Providers on this computer", "New chats", "Chats", "Delete old chats", "External agents", "Allow external agents", "AI panel", "Default Engine", "Agent terminal font size"].map((t) => screen.getByText(t));
    order.slice(1).forEach((el, i) => expect(order[i].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
  });

  it("names the approval mode for what it governs, lists the three modes, and says it applies to terminal chats only while outside programs are off", () => {
    useAiStore.setState({ engineAvailability: {} as never, checkEngineAvailability: async () => {} });
    const { rerender } = render(<AiTab settings={{ default_engine: "claude-code", cli_font_size: 14, allow_external_agents: false } as never} setSettings={() => {}} onClose={() => {}} />);
    expect(screen.getByText("Approval mode for terminal chats and outside programs")).toBeTruthy();
    expect(screen.getByText("Ask for changes: looking is free, changes need your OK.")).toBeTruthy();
    expect(screen.getByText("Outside programs are turned off, so this mode applies to terminal chats only.")).toBeTruthy();
    rerender(<AiTab settings={{ default_engine: "claude-code", cli_font_size: 14, allow_external_agents: true } as never} setSettings={() => {}} onClose={() => {}} />);
    expect(screen.queryByText(/Outside programs are turned off/)).toBeNull();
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
