import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import UnlockDialog from "../UnlockDialog";
import TeamVaultUnlock from "../TeamVaultUnlock";
import { useSyncStore } from "../../../stores/syncStore";
import { useVaultStore } from "../../../stores/vaultStore";

const OFFERS_QUICK_UNLOCK: Readonly<Record<string, boolean>> = { biometric_available: true, biometric_should_prompt: true };
const answers = vi.fn<(channel: string) => unknown>();

/** The vault pane with the button that opens the dialog: the button goes when the vault opens, as in the app. */
function Pane({ team = false }: { team?: boolean }) {
  const [state, setState] = useState<"locked" | "asking" | "open">("locked");
  const props = { onSuccess: () => setState("open"), onCancel: () => setState("locked") };
  return (
    <>
      <div data-cv-sidebar-search="">
        <input aria-label="Search all open vaults" />
      </div>
      {state !== "open" && <button onClick={() => setState("asking")}>Open it</button>}
      {state === "asking" && (team ? <TeamVaultUnlock teamVaultId="t1" vaultName="Acme" {...props} /> : <UnlockDialog {...props} />)}
    </>
  );
}

function ask(team = false) {
  render(<Pane team={team} />);
  const opener = screen.getByRole("button", { name: "Open it" });
  opener.focus();
  fireEvent.click(opener);
}

function unlock() {
  fireEvent.change(screen.getByPlaceholderText("Enter master password"), { target: { value: "secret" } });
  fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
}

/** The box around the vault search: the next Tab goes to the search. */
const atSearch = () => document.querySelector("[data-cv-sidebar-search]");

beforeEach(() => {
  answers.mockReturnValue(false);
  window.electron = { platform: "darwin", invoke: async (channel: string) => answers(channel), send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() } as unknown as typeof window.electron;
  useVaultStore.setState({ vaultExists: true, currentVaultPath: "/tmp/Acme.conduit", error: null, isLoading: false, unlockVault: vi.fn(async () => {}), openTeamVault: vi.fn(async () => {}), enableBiometric: vi.fn(async () => {}) });
  useSyncStore.setState({ openError: null, takeoverMode: false });
});
afterEach(cleanup);

describe("the keyboard after an unlock", () => {
  it("goes right before the vault search when the password opened the vault", async () => {
    ask();
    unlock();
    await waitFor(() => expect(atSearch()).toHaveFocus());
  });

  it.each(["Not now", "Turn on"])("goes there after %s in the Quick Unlock offer too", async (answer) => {
    answers.mockImplementation((channel) => OFFERS_QUICK_UNLOCK[channel] ?? false);
    ask();
    unlock();
    fireEvent.click(await screen.findByRole("button", { name: answer }));
    await waitFor(() => expect(atSearch()).toHaveFocus());
  });

  it("goes there when a team vault opened", async () => {
    ask(true);
    await waitFor(() => expect(atSearch()).toHaveFocus());
  });

  it("goes back to what opened the dialog when it is cancelled", () => {
    ask();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Open it" })).toHaveFocus();
  });
});
