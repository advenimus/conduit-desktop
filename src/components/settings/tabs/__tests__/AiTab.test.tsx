import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AiTab from "../AiTab";
import { useAiStore } from "../../../../stores/aiStore";
import { useSettingsStore } from "../../../../stores/settingsStore";

vi.mock("../../../../lib/electron", () => ({ invoke: vi.fn(async () => null) }));

beforeEach(() => useSettingsStore.setState({ fullAutoAllowed: false }));

describe("AiTab", () => {
  it("leads with the providers on this computer, and has no default engine or agent panel setting", () => {
    render(<AiTab settings={{ cli_font_size: 14 } as never} setSettings={() => {}} onClose={() => {}} />);
    expect(screen.getByText("Providers on this computer")).toBeTruthy();
    expect(screen.queryByText("Default Engine")).toBeNull();
    expect(screen.queryByText(/AI panel/)).toBeNull();
  });

  it("groups the tab under New chats, Chats, External agents, Terminal chats and Agent activity headings, with the providers first", () => {
    render(<AiTab settings={{ cli_font_size: 14 } as never} setSettings={() => {}} onClose={() => {}} />);
    expect([...document.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Providers on this computer", "New chats", "Chats", "Notifications", "External agents", "Terminal chats", "Agent activity"]);
    const order = ["Providers on this computer", "New chats", "Chats", "Delete old chats", "Notifications", "External agents", "Allow external agents", "Terminal chats", "Agent terminal font size", "Activity log"].map((t) => screen.getByText(t));
    order.slice(1).forEach((el, i) => expect(order[i].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
  });

  it("names the approval mode for what it governs, names always-ask actions, and says it applies to terminal chats only while external agents are off", () => {
    const { rerender } = render(<AiTab settings={{ cli_font_size: 14, allow_external_agents: false } as never} setSettings={() => {}} onClose={() => {}} />);
    expect(screen.getByText("Approval mode")).toBeTruthy();
    expect(screen.getByText("Programs outside Conduit, and terminal chats, that use its tools.")).toBeTruthy();
    expect(screen.getByText("Deleting or revealing still asks, in every mode.")).toBeTruthy();
    expect(screen.getByText("External agents are turned off, so this mode applies to terminal chats only.")).toBeTruthy();
    rerender(<AiTab settings={{ cli_font_size: 14, allow_external_agents: true } as never} setSettings={() => {}} onClose={() => {}} />);
    expect(screen.queryByText(/External agents are turned off/)).toBeNull();
  });

  it('has the "Allow Full auto" switch under Chats, locked at first, and it is not part of the form', () => {
    const setSettings = vi.fn();
    render(<AiTab settings={{ cli_font_size: 14, full_auto_allowed: true } as never} setSettings={setSettings} onClose={() => {}} />);
    const toggle = screen.getByRole("switch", { name: "Allow Full auto" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("Chats").compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toggle.compareDocumentPosition(screen.getByText("Notifications")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(toggle);
    expect(setSettings).not.toHaveBeenCalled();
  });

  it("shows no MCP tool call counter or limit", () => {
    useAiStore.setState({ tierCapabilities: { mcp_enabled: true, mcp_daily_quota: -1 } as never });
    render(<AiTab settings={{ cli_font_size: 14 } as never} setSettings={() => {}} onClose={() => {}} />);
    expect(screen.getByText("MCP setup")).toBeTruthy();
    expect(screen.queryByText(/tool calls/i)).toBeNull();
    expect(screen.queryByText(/quota/i)).toBeNull();
  });

  it('shows the "Allow external agents" switch with one plain line, and flips it in the form', () => {
    const setSettings = vi.fn();
    const settings = { cli_font_size: 14, allow_external_agents: false };
    render(<AiTab settings={settings as never} setSettings={setSettings} onClose={() => {}} />);

    const toggle = screen.getByRole("switch", { name: "Allow external agents" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("Any program running as you on this computer can use Conduit's tools.")).toBeTruthy();

    fireEvent.click(toggle);
    expect(setSettings).toHaveBeenCalledWith({ ...settings, allow_external_agents: true });
  });

  it("does not let external agents be set to Full auto while it is locked, and says where to allow it", () => {
    const mode = () => screen.getByRole("combobox", { name: "External agent approval mode" }) as HTMLSelectElement;
    const { rerender } = render(<AiTab settings={{ cli_font_size: 14, external_agent_mode: "ask" } as never} setSettings={() => {}} onClose={() => {}} />);
    expect([...mode().options].map((o) => [o.text, o.disabled])).toEqual([["Ask", false], ["Ask for changes", false], ["Full auto (locked)", true]]);
    expect(screen.getByText("Full auto is locked. Allow it under Chats, above.")).toBeTruthy();
    rerender(<AiTab settings={{ cli_font_size: 14, external_agent_mode: "full_auto" } as never} setSettings={() => {}} onClose={() => {}} />);
    expect(mode().value).toBe("full_auto");
    expect(screen.getByText("Full auto is locked, so this runs as Ask for changes. Allow it under Chats, above.")).toBeTruthy();
  });

  it("shows the one external agent approval mode, starting at Ask for changes, and changes it in the form", () => {
    useSettingsStore.setState({ fullAutoAllowed: true });
    const setSettings = vi.fn();
    const settings = { cli_font_size: 14, allow_external_agents: true, external_agent_mode: "ask_for_changes" };
    render(<AiTab settings={settings as never} setSettings={setSettings} onClose={() => {}} />);

    const select = screen.getByRole("combobox", { name: "External agent approval mode" }) as HTMLSelectElement;
    expect(select.value).toBe("ask_for_changes");
    expect([...select.options].map((o) => o.text)).toEqual(["Ask", "Ask for changes", "Full auto"]);

    fireEvent.change(select, { target: { value: "full_auto" } });
    expect(setSettings).toHaveBeenCalledWith({ ...settings, external_agent_mode: "full_auto" });
  });

  it("names chats automatically by default, says it uses a small model on the user's own plan, and turns it off in the form", () => {
    const setSettings = vi.fn();
    const settings = { cli_font_size: 14 };
    const { rerender } = render(<AiTab settings={settings as never} setSettings={setSettings} onClose={() => {}} />);
    const toggle = screen.getByRole("switch", { name: "Name chats automatically" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("A small model on your own plan names each new chat from its first message.")).toBeTruthy();
    expect(screen.getByText("Chats").compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(toggle);
    expect(setSettings).toHaveBeenCalledWith({ ...settings, name_chats_automatically: false });
    rerender(<AiTab settings={{ ...settings, name_chats_automatically: false } as never} setSettings={setSettings} onClose={() => {}} />);
    expect(screen.getByRole("switch", { name: "Name chats automatically" }).getAttribute("aria-checked")).toBe("false");
  });

  it("deletes old chats only when the user picks a time, off by default", () => {
    const setSettings = vi.fn();
    const settings = { cli_font_size: 14 };
    render(<AiTab settings={settings as never} setSettings={setSettings} onClose={() => {}} />);

    const select = screen.getByRole("combobox", { name: "Delete old chats" }) as HTMLSelectElement;
    expect(select.value).toBe("0");
    expect([...select.options].map((o) => o.text)).toEqual(["Never", "After 30 days", "After 90 days", "After 6 months", "After 1 year"]);
    expect(screen.getByText(/Pinned chats and chats running now are kept\./)).toBeTruthy();
    fireEvent.change(select, { target: { value: "90" } });
    expect(setSettings).toHaveBeenCalledWith({ ...settings, chat_auto_delete_days: 90 });
  });
});
