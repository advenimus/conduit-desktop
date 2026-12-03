import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const stored: Record<string, unknown> = {};
const invoke = vi.fn(async (cmd: string, args?: { settings: Record<string, unknown> }) => {
  if (cmd === "settings_get") return { ...stored };
  if (cmd === "settings_save") Object.assign(stored, args!.settings);
  return null;
});
vi.mock("../../lib/electron", () => ({ invoke: (cmd: string, args?: never) => invoke(cmd, args) }));

const info = vi.fn((_title: string, _opts?: unknown) => "toast-1");
vi.mock("../../components/common/Toast", () => ({ toast: { info: (t: string, o?: unknown) => info(t, o) } }));

import { useRemovedAgentNotice } from "../useRemovedAgentNotice";

type ToastOpts = { message: string; persistent: boolean; actions: Array<{ label: string; onClick: () => void }> };

beforeEach(() => {
  for (const key of Object.keys(stored)) delete stored[key];
  invoke.mockClear();
  info.mockClear();
});

describe("useRemovedAgentNotice", () => {
  it("tells a user whose default agent was removed that Claude Code opens now, once, with a way to pick Codex", async () => {
    Object.assign(stored, { theme: "dark", default_engine: "claude-code", removed_agent_notice: "Grok Build" });
    const openSettings = vi.fn();
    renderHook(() => useRemovedAgentNotice(true, openSettings));

    await waitFor(() => expect(info).toHaveBeenCalledTimes(1));
    const [title, opts] = info.mock.calls[0] as [string, ToastOpts];
    expect(title).toBe("Grok Build is no longer available");
    expect(opts.message).toBe(
      "Conduit now runs Claude Code and Codex only. New agents open in Claude Code. " +
        "To use Codex instead, pick it as the default engine in Settings, under AI.",
    );
    expect(opts.persistent).toBe(true);
    expect(opts.actions.map((a) => a.label)).toEqual(["Open Settings"]);
    opts.actions[0].onClick();
    expect(openSettings).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(stored.removed_agent_notice).toBeNull());
    expect(stored).toMatchObject({ theme: "dark", default_engine: "claude-code" });

    renderHook(() => useRemovedAgentNotice(true, openSettings));
    await new Promise((r) => setTimeout(r, 20));
    expect(info).toHaveBeenCalledTimes(1);
  });

  it("shows nothing when the saved agent is still hosted, or before the main window is ready", async () => {
    Object.assign(stored, { default_engine: "codex", removed_agent_notice: null });
    renderHook(() => useRemovedAgentNotice(true, vi.fn()));
    Object.assign(stored, { removed_agent_notice: "Gemini CLI" });
    renderHook(() => useRemovedAgentNotice(false, vi.fn()));
    await new Promise((r) => setTimeout(r, 20));
    expect(info).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalledWith("settings_save", expect.anything());
  });
});
