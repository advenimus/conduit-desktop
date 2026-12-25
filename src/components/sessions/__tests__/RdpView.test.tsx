import { fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import RdpView from "../RdpView";

const invoke = vi.fn(async (..._args: unknown[]) => undefined);
vi.mock("../../../lib/electron", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
  listen: async () => () => {},
  listenSync: () => () => {},
}));
vi.mock("../../common/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const keyCalls = () => invoke.mock.calls.filter((c) => String(c[0]).startsWith("rdp_key")).map((c) => [c[0], (c[1] as { code?: string }).code]);

beforeEach(() => invoke.mockClear());

describe("the RDP tab's keyboard", () => {
  it("lets held keys go when the tab loses focus, as Alt+Tab does before Alt goes up", () => {
    const view = render(<RdpView sessionId="s1" isActive width={800} height={600} status="connected" />);
    const screen = view.container.querySelector("[data-session-keyboard]") as HTMLElement;

    fireEvent.keyDown(screen, { key: "Alt", code: "AltLeft", altKey: true });
    fireEvent.blur(screen);
    fireEvent.focus(screen);
    fireEvent.keyDown(screen, { key: "a", code: "KeyA" });

    expect(keyCalls()).toEqual([
      ["rdp_key_down", "AltLeft"],
      ["rdp_keys_release", undefined],
      ["rdp_key_down", "KeyA"],
    ]);
  });
});
