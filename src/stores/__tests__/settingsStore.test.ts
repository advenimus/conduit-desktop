import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("../../lib/electron", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

async function loadStore(settings: Record<string, unknown>) {
  vi.resetModules();
  invoke.mockReset();
  invoke.mockResolvedValue(settings);
  const { useSettingsStore } = await import("../settingsStore");
  await useSettingsStore.getState().refresh();
  return useSettingsStore.getState();
}

describe("settingsStore terminal font", () => {
  beforeEach(() => invoke.mockReset());

  it("keeps a saved font name", async () => {
    const state = await loadStore({ session_defaults_terminal: { fontSize: 15, fontFamily: "Maple Mono NF" } });
    expect(state.sessionDefaultsTerminal).toEqual({ fontSize: 15, scrollback: 10000, cursorBlink: true, fontFamily: "Maple Mono NF" });
  });

  it("uses the built-in fonts when the saved name is unsafe or missing", async () => {
    expect((await loadStore({ session_defaults_terminal: { fontFamily: 'x", y' } })).sessionDefaultsTerminal.fontFamily).toBe("");
    expect((await loadStore({ session_defaults_terminal: { fontSize: 12 } })).sessionDefaultsTerminal.fontFamily).toBe("");
    expect((await loadStore({})).sessionDefaultsTerminal.fontFamily).toBe("");
  });
});

describe("settingsStore Full auto", () => {
  it("is locked unless the saved setting is exactly true", async () => {
    expect((await loadStore({ full_auto_allowed: true })).fullAutoAllowed).toBe(true);
    expect((await loadStore({ full_auto_allowed: "true" })).fullAutoAllowed).toBe(false);
    expect((await loadStore({})).fullAutoAllowed).toBe(false);
  });

  it("says external agents run as Ask for changes while they are set to a locked Full auto", async () => {
    expect((await loadStore({ external_agent_mode: "full_auto" })).externalAgentMode).toBe("ask_for_changes");
    expect((await loadStore({ external_agent_mode: "full_auto", full_auto_allowed: true })).externalAgentMode).toBe("full_auto");
    expect((await loadStore({ external_agent_mode: "ask" })).externalAgentMode).toBe("ask");
  });
});
