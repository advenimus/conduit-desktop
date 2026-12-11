import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Settings } from "../../SettingsHelpers";

const invoke = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("../../../../lib/electron", () => ({ invoke }));
vi.mock("../../../common/Toast", () => ({ toast }));

import DesktopSettings from "../DesktopSettings";

let latest: Settings;
function Harness({ start }: { start: Partial<Settings> }) {
  const [settings, setSettings] = useState({ ...start } as Settings);
  latest = settings;
  return <DesktopSettings settings={settings} setSettings={setSettings} />;
}

const login = () => screen.getByRole("switch", { name: "Start at login" }) as HTMLButtonElement;
const notices = () => screen.getByRole("switch", { name: "Desktop notifications" }) as HTMLButtonElement;

beforeEach(() => {
  invoke.mockReset();
  toast.error.mockReset();
  invoke.mockImplementation(async (channel: string, args?: { on?: boolean }) => (channel === "start_at_login_get" ? false : channel === "start_at_login_set" ? args?.on : undefined));
});

describe("Settings, General, Desktop", () => {
  it("shows Start at login as the system says, and changes it at once without Save", async () => {
    render(<Harness start={{}} />);
    await waitFor(() => expect(login().disabled).toBe(false));
    expect(login().getAttribute("aria-checked")).toBe("false");
    fireEvent.click(login());
    await waitFor(() => expect(login().getAttribute("aria-checked")).toBe("true"));
    expect(invoke).toHaveBeenCalledWith("start_at_login_set", { on: true });
    expect(invoke).not.toHaveBeenCalledWith("settings_save", expect.anything());
  });

  it("shows what the system kept when it could not change, and says so", async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "start_at_login_get") return false;
      throw new Error("EACCES");
    });
    render(<Harness start={{}} />);
    await waitFor(() => expect(login().disabled).toBe(false));
    fireEvent.click(login());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't change Start at login", "EACCES"));
    expect(login().getAttribute("aria-checked")).toBe("false");
  });

  it("has Desktop notifications on unless it was saved off, and writes the choice into the settings for Save", async () => {
    render(<Harness start={{}} />);
    expect(notices().getAttribute("aria-checked")).toBe("true");
    fireEvent.click(notices());
    expect(latest.desktop_notifications).toBe(false);
    expect(notices().getAttribute("aria-checked")).toBe("false");
    fireEvent.click(notices());
    expect(latest.desktop_notifications).toBe(true);
  });

  it("starts with notifications off when they were saved off", () => {
    render(<Harness start={{ desktop_notifications: false }} />);
    expect(notices().getAttribute("aria-checked")).toBe("false");
  });
});
