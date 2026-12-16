import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import NewChatDefaults from "../NewChatDefaults";
import type { Settings } from "../../SettingsHelpers";

vi.mock("../../../../lib/electron", () => ({ invoke: vi.fn(async () => null) }));

let latest: Settings | null = null;

function Harness({ start = {} }: { start?: Partial<Settings> }) {
  const [settings, setSettings] = useState({ default_engine: "claude-code", cli_font_size: 14, ...start } as Settings);
  latest = settings;
  return <NewChatDefaults settings={settings} setSettings={setSettings} />;
}

const button = (provider: string) => document.querySelector(`button[data-cv-chat-default="${provider}"]`) as HTMLButtonElement;
const menu = () => screen.getByRole("menu", { name: "Model and effort" });

function pick(provider: string, selector: string) {
  fireEvent.click(button(provider));
  if (selector.includes("effort")) fireEvent.click(menu().querySelector('[data-cv-chat-flyout="effort"]')!);
  fireEvent.click(document.querySelector(selector)!);
}

describe("Settings > Chats and agents > New chats", () => {
  it("starts on the last chat's provider and each provider's own default", () => {
    render(<Harness />);
    expect((screen.getByRole("combobox", { name: "Provider for new chats" }) as HTMLSelectElement).value).toBe("");
    expect(button("claude")).toHaveTextContent("Default");
    expect(button("codex")).toHaveTextContent("Default");
  });

  it("sets the provider a new chat starts on", () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("combobox", { name: "Provider for new chats" }), { target: { value: "codex" } });
    expect(latest!.chat_defaults!.provider).toBe("codex");
    fireEvent.change(screen.getByRole("combobox", { name: "Provider for new chats" }), { target: { value: "" } });
    expect(latest!.chat_defaults!.provider).toBeNull();
  });

  it("sets a model per provider from the same menu as the chat, offering only that provider's models", () => {
    render(<Harness />);
    fireEvent.click(button("claude"));
    expect([...menu().querySelectorAll("[data-cv-chat-model-option]")].map((r) => r.getAttribute("data-cv-chat-model-option"))).toEqual(["", "opus", "sonnet", "haiku"]);
    expect(within(menu()).queryByText("Codex")).toBeNull();
    fireEvent.click(menu().querySelector('[data-cv-chat-model-option="sonnet"]')!);
    expect(latest!.chat_defaults!.models).toEqual({ claude: "sonnet", codex: null });
    expect(button("claude")).toHaveTextContent("Sonnet");
  });

  it("keeps an effort for each model, shown when that model is the default", () => {
    render(<Harness />);
    pick("claude", '[data-cv-chat-model-option="opus"]');
    pick("claude", '[data-cv-chat-effort-option="max"]');
    pick("claude", '[data-cv-chat-model-option="sonnet"]');
    pick("claude", '[data-cv-chat-effort-option="low"]');
    expect(latest!.chat_defaults!.efforts.claude).toEqual({ opus: "max", sonnet: "low" });
    expect(button("claude")).toHaveTextContent("Low");
    pick("claude", '[data-cv-chat-model-option="opus"]');
    expect(button("claude")).toHaveTextContent("Max");
  });

  it("saves a Codex effort left on medium as the default", () => {
    render(<Harness />);
    pick("codex", '[data-cv-chat-effort-option="high"]');
    expect(latest!.chat_defaults!.efforts.codex).toEqual({ default: "high" });
    pick("codex", '[data-cv-chat-effort-option="medium"]');
    expect(latest!.chat_defaults!.efforts.codex).toEqual({});
  });

  it("shows what was saved before", () => {
    render(<Harness start={{ chat_defaults: { provider: "claude", models: { claude: "haiku", codex: "gpt-6-luna" }, efforts: { claude: {}, codex: { "gpt-6-luna": "xhigh" } } } }} />);
    expect((screen.getByRole("combobox", { name: "Provider for new chats" }) as HTMLSelectElement).value).toBe("claude");
    expect(button("claude")).toHaveTextContent("Haiku");
    expect(button("codex")).toHaveTextContent("gpt-6-luna");
    expect(button("codex")).toHaveTextContent("Extra high");
  });
});
