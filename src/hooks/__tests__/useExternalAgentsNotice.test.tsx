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

import { useExternalAgentsNotice } from "../useExternalAgentsNotice";

type ToastOpts = { message: string; persistent: boolean; actions: Array<{ label: string; onClick: () => void }> };

beforeEach(() => {
  for (const key of Object.keys(stored)) delete stored[key];
  invoke.mockClear();
  info.mockClear();
});

describe("useExternalAgentsNotice", () => {
  it("tells a current user once that external agents are now off, with a way to the setting", async () => {
    Object.assign(stored, { theme: "dark", external_agents_notice_seen: false });
    const openSettings = vi.fn();
    renderHook(() => useExternalAgentsNotice(true, openSettings));

    await waitFor(() => expect(info).toHaveBeenCalledTimes(1));
    const [title, opts] = info.mock.calls[0] as [string, ToastOpts];
    expect(title).toBe("External agents are now off");
    expect(opts.message).toBe(
      "Programs outside Conduit, like Claude Code or Codex in your own terminal, can no longer use Conduit's tools. " +
        "To let them, turn on Allow external agents in Settings, Chats and agents.",
    );
    expect(opts.persistent).toBe(true);
    expect(opts.actions.map((a) => a.label)).toEqual(["Open settings"]);
    opts.actions[0].onClick();
    expect(openSettings).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(stored.external_agents_notice_seen).toBe(true));
    expect(stored.theme).toBe("dark");

    renderHook(() => useExternalAgentsNotice(true, openSettings));
    await new Promise((r) => setTimeout(r, 20));
    expect(info).toHaveBeenCalledTimes(1);
  });

  it("shows nothing on a fresh install or before the main window is ready", async () => {
    Object.assign(stored, { external_agents_notice_seen: true });
    renderHook(() => useExternalAgentsNotice(true, vi.fn()));
    Object.assign(stored, { external_agents_notice_seen: false });
    renderHook(() => useExternalAgentsNotice(false, vi.fn()));
    await new Promise((r) => setTimeout(r, 20));
    expect(info).not.toHaveBeenCalled();
  });
});
