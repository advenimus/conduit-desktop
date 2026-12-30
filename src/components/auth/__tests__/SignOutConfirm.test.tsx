import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import SignOutConfirm from "../SignOutConfirm";

afterEach(cleanup);

describe("SignOutConfirm", () => {
  it("asks the question and says what signing out does to vaults, agents and chats", () => {
    render(<SignOutConfirm onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Sign out of Conduit?" })).toBeTruthy();
    expect(screen.getByText(/Open vaults lock and agents lose access/)).toBeTruthy();
    expect(screen.getByText(/Chats that use those vaults pause/)).toBeTruthy();
  });

  it("offers Sign out and Stay signed in, never a bare Confirm", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(<SignOutConfirm onConfirm={onConfirm} onCancel={onCancel} />);
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stay signed in" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
