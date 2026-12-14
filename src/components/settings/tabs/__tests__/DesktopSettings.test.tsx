import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("../../../../lib/electron", () => ({ invoke }));
vi.mock("../../../common/Toast", () => ({ toast }));

import DesktopSettings from "../DesktopSettings";

const login = () => screen.getByRole("switch", { name: "Start at login" }) as HTMLButtonElement;

beforeEach(() => {
  invoke.mockReset();
  toast.error.mockReset();
  invoke.mockImplementation(async (channel: string, args?: { on?: boolean }) => (channel === "start_at_login_get" ? false : channel === "start_at_login_set" ? args?.on : undefined));
});

describe("Settings, General, Desktop", () => {
  it("shows Start at login as the system says, and changes it at once without Save", async () => {
    render(<DesktopSettings />);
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
    render(<DesktopSettings />);
    await waitFor(() => expect(login().disabled).toBe(false));
    fireEvent.click(login());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't change Start at login", "EACCES"));
    expect(login().getAttribute("aria-checked")).toBe("false");
  });

  it("no longer holds the notification switches, which are in Chats and agents", async () => {
    render(<DesktopSettings />);
    await waitFor(() => expect(login().disabled).toBe(false));
    expect(screen.queryByRole("switch", { name: /notifications/i })).toBeNull();
  });
});
