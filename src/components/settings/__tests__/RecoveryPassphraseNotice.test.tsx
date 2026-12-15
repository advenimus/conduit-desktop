import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import RecoveryPassphraseNotice from "../RecoveryPassphraseNotice";

const CODE = "ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345";

function withStatus(status: { hasBackup: boolean; outdated: boolean; canRenew: boolean }) {
  const invoke = vi.fn(async (channel: string) => {
    if (channel === "identity_key_recovery_status") return status;
    if (channel === "identity_key_renew_recovery") return { recoveryPassphrase: CODE };
    return null;
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => undefined), removeListener: vi.fn() };
  return invoke;
}

describe("the new recovery passphrase offer", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("shows for a backup with a 6-word passphrase on a device that holds the team key, and makes nothing until asked", async () => {
    const invoke = withStatus({ hasBackup: true, outdated: true, canRenew: true });
    render(<RecoveryPassphraseNotice />);

    expect(await screen.findByText("Make a new recovery passphrase")).toBeTruthy();
    expect(invoke).not.toHaveBeenCalledWith("identity_key_renew_recovery", undefined);

    fireEvent.click(screen.getByRole("button", { name: "Make new passphrase" }));

    expect(await screen.findByText("ABCD")).toBeTruthy();
    expect(screen.getByText("2345")).toBeTruthy();
    expect(invoke).toHaveBeenCalledWith("identity_key_renew_recovery", undefined);
  });

  it("does not show for a recovery code backup or a device without the team key", async () => {
    for (const status of [{ hasBackup: true, outdated: false, canRenew: true }, { hasBackup: true, outdated: true, canRenew: false }]) {
      const invoke = withStatus(status);
      const { unmount } = render(<RecoveryPassphraseNotice />);
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("identity_key_recovery_status", undefined));
      expect(screen.queryByText("Make a new recovery passphrase")).toBeNull();
      unmount();
    }
  });
});
