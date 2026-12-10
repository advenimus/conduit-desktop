import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import SessionWebTab from "../SessionWebTab";
import type { Settings } from "../../SettingsHelpers";
import { HARDCODED_WEB_DEFAULTS } from "../../../../types/entry";

function renderTab(setSettings = vi.fn()) {
  render(<SessionWebTab settings={{ session_defaults_web: { ...HARDCODED_WEB_DEFAULTS } } as Settings} setSettings={setSettings} onClose={vi.fn()} />);
  return setSettings;
}

describe("Settings, Sessions, Web", () => {
  it("heads the tab and uses switches for the on and off settings", () => {
    renderTab();
    expect(screen.getByRole("heading", { name: "Web" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Enable autofill" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Ignore certificate errors" })).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("warns what ignoring certificate errors risks, in plain words", () => {
    renderTab();
    expect(screen.getByText("Only for sites you trust, like a lab router. Anyone on your network could read what you type.")).toBeTruthy();
  });

  it("saves the switch the user turned", () => {
    const setSettings = renderTab();
    fireEvent.click(screen.getByRole("switch", { name: "Ignore certificate errors" }));
    const saved = setSettings.mock.calls[0][0] as Settings;
    expect(saved.session_defaults_web.ignoreCertErrors).toBe(!HARDCODED_WEB_DEFAULTS.ignoreCertErrors);
  });
});
