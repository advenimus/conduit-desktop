import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import SessionRdpTab from "../SessionRdpTab";
import type { Settings } from "../../SettingsHelpers";
import type { RdpGlobalDefaults } from "../../../../types/entry";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

// Saved by a build that had a device-level default gateway.
const WITH_OLD_GATEWAY_KEYS = {
  resolution: "match_window",
  colorDepth: 32,
  sound: "local",
  quality: "good",
  clipboard: true,
  enableNla: true,
  enableHighDpi: true,
  displayScale: 1,
  gatewayEnabled: true,
  gatewayHostname: "gw.example.com",
} as unknown as RdpGlobalDefaults;

describe("SessionRdpTab", () => {
  it("uses switches for High DPI, clipboard and NLA, one row each", () => {
    render(<SessionRdpTab settings={{ session_defaults_rdp: WITH_OLD_GATEWAY_KEYS } as Settings} setSettings={vi.fn()} onClose={vi.fn()} />);
    for (const name of ["High DPI (Retina)", "Clipboard sharing", "Network Level Authentication"]) {
      expect(screen.getByRole("switch", { name })).toBeTruthy();
    }
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("Signs you in before the desktop opens.")).toBeTruthy();
  });

  it("has no default gateway: gateways are vault objects that each RDP entry picks", () => {
    render(<SessionRdpTab settings={{ session_defaults_rdp: WITH_OLD_GATEWAY_KEYS } as Settings} setSettings={vi.fn()} onClose={vi.fn()} />);
    expect(screen.queryByRole("switch", { name: "Default gateway" })).toBeNull();
    expect(screen.queryByLabelText("Gateway server")).toBeNull();
    expect(screen.queryByText(/gateway/i)).toBeNull();
  });
});

describe("SessionRdpTab: Display scale", () => {
  const applied = vi.fn();

  function Page() {
    const [settings, setSettings] = useState({ session_defaults_rdp: { ...WITH_OLD_GATEWAY_KEYS, displayScale: 1 } } as Settings);
    return <SessionRdpTab settings={settings} setSettings={setSettings} onClose={vi.fn()} onApplyDisplayScale={(next) => applied(next.session_defaults_rdp.displayScale)} />;
  }

  afterEach(() => {
    vi.useRealTimers();
    applied.mockClear();
  });

  it("leaves 100% with the arrow keys, which only change the form: open sessions stay connected", () => {
    vi.useFakeTimers();
    render(<Page />);
    const slider = screen.getByRole("slider", { name: "Display scale" });
    for (const key of ["ArrowRight", "ArrowRight", "ArrowLeft"]) {
      fireEvent.keyDown(slider, { key });
      fireEvent.keyUp(slider, { key });
    }
    act(() => vi.runAllTimers());
    fireEvent.blur(slider);
    expect(slider).toHaveAttribute("aria-valuetext", "105%");
    expect(applied).not.toHaveBeenCalled();
  });

  it("reconnects once when the pointer lets go of a new scale", () => {
    render(<Page />);
    const slider = screen.getByRole("slider", { name: "Display scale" });
    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: "75" } });
    expect(applied).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider);
    expect(applied.mock.calls).toEqual([[1.5]]);
  });
});
