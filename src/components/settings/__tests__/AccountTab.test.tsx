import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import AccountTab from "../tabs/AccountTab";
import { useAuthStore } from "../../../stores/authStore";

const signOut = vi.fn(async () => {});

beforeEach(() => {
  signOut.mockClear();
  window.electron = { platform: "darwin", invoke: vi.fn(async () => null), send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
  useAuthStore.setState({
    user: { id: "u1", email: "ops@example.com" } as never,
    profile: { display_name: null, is_team_member: false, tier: { name: "free", display_name: "Free", features: {} } } as never,
    authMode: "authenticated",
    signOut,
  });
});

afterEach(cleanup);

describe("Settings, Account", () => {
  it("calls the row Plan, not Tier", () => {
    render(<AccountTab onClose={vi.fn()} />);
    expect(screen.getByText("Plan")).toBeTruthy();
    expect(screen.queryByText("Tier")).toBeNull();
  });

  it("asks what signing out does, and signs out and closes Settings only after Sign out", async () => {
    const onClose = vi.fn();
    render(<AccountTab onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(screen.getByText(/Open vaults lock and agents lose access/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stay signed in" }));
    expect(signOut).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Sign out" }));
    });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
