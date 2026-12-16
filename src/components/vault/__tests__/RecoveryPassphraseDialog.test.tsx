import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({ invoke }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("../../common/Toast", () => ({ toast }));

import RecoveryPassphraseDialog from "../RecoveryPassphraseDialog";

const PASSPHRASE = "alpha-bravo-charlie-delta";

beforeEach(() => {
  invoke.mockReset();
  Object.values(toast).forEach((fn) => fn.mockReset());
});

describe("copying the recovery passphrase", () => {
  it("goes through the main process, which conceals it and clears it later", async () => {
    invoke.mockResolvedValue(undefined);
    render(<RecoveryPassphraseDialog passphrase={PASSPHRASE} onConfirm={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Recovery passphrase copied"));
    expect(invoke).toHaveBeenCalledWith("secret_copy", { text: PASSPHRASE });
  });

  it("says so when the copy fails", async () => {
    invoke.mockRejectedValue(new Error("clipboard busy"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<RecoveryPassphraseDialog passphrase={PASSPHRASE} onConfirm={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not copy the passphrase", "Write it down instead."));
  });
});
