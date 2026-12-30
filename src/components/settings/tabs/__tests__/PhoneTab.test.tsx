import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({ state: { authMode: "authenticated", user: { email: "sam@example.test" }, exitToSignIn: vi.fn() } }));
vi.mock("../../../../lib/electron", () => ({ invoke, listenSync: () => () => {} }));
vi.mock("../../../common/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../../../../stores/authStore", () => ({
  useAuthStore: Object.assign((pick: (s: typeof auth.state) => unknown) => pick(auth.state), { getState: () => auth.state }),
}));

import PhoneTab from "../PhoneTab";

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => (channel === "remotes_list" ? { remotes: [] } : { phase: "idle" }));
  auth.state = { authMode: "authenticated", user: { email: "sam@example.test" }, exitToSignIn: vi.fn() };
});

describe("Settings, Phone", () => {
  it("is one page: the paired phones, then where to get the app", async () => {
    render(<PhoneTab onClose={() => {}} />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("remotes_list"));
    const titles = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(titles.indexOf("Paired phones")).toBeGreaterThanOrEqual(0);
    expect(titles.indexOf("Get the phone app")).toBeGreaterThan(titles.indexOf("Paired phones"));
    expect(screen.getByRole("button", { name: "Pair your phone" })).toBeTruthy();
    expect(screen.getByLabelText("QR code to download Conduit on the App Store")).toBeTruthy();
  });

  it("in local mode says pairing needs an account, with no red error and no Pair button, and Sign in leaves for the sign-in screen", async () => {
    auth.state = { authMode: "local", user: null as never, exitToSignIn: vi.fn() };
    const onClose = vi.fn();
    render(<PhoneTab onClose={onClose} />);
    expect(screen.getByText("Pairing needs a Conduit account")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pair your phone|Pair another phone/ })).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith("remotes_list");
    expect(document.querySelector("[role='alert'], [data-tone='danger']")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(onClose).toHaveBeenCalled();
    expect(auth.state.exitToSignIn).toHaveBeenCalled();
    expect(screen.getByLabelText("QR code to download Conduit on the App Store")).toBeTruthy();
  });
});
