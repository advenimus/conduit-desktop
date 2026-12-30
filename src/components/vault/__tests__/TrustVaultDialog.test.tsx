import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import TrustVaultDialog from "../TrustVaultDialog";
import { useTrustStore } from "../../../stores/trustStore";

const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock("../../common/Toast", () => ({ toast: { success: toastSuccess, error: vi.fn() } }));

let invoke: ReturnType<typeof vi.fn<(channel: string, args?: unknown) => Promise<unknown>>>;

beforeEach(() => {
  toastSuccess.mockClear();
  invoke = vi.fn(async (channel: string, args?: unknown) => {
    if (channel !== "vault_trust_grant") return [];
    if ((args as { password?: string } | undefined)?.password !== "right") throw new Error("Error invoking remote method 'vault_trust_grant': Error: That password didn't work.");
    return [{ vaultId: "lin-clients", kind: "personal", path: "/v/Clients.conduit", grantedAt: 1 }];
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => undefined), removeListener: vi.fn() };
  useTrustStore.setState({ trusted: [], asking: { vaultId: "lin-clients", name: "Clients", kind: "personal" } });
});

const dialog = () => document.querySelector("[data-cv-trust-dialog]");
const typePassword = (value: string) => fireEvent.change(screen.getByLabelText("Master password for Clients"), { target: { value } });

describe("the trust dialog", () => {
  it("says plainly what agents can then do, and claims no protection from the system keychain", () => {
    render(<TrustVaultDialog />);
    expect(screen.getByText("Let agents use Clients?")).toBeTruthy();
    const text = dialog()!.textContent!;
    expect(text).toMatch(/without asking you to unlock it/);
    expect(text).toMatch(/stays open until Conduit quits, even with the window closed or the screen locked/);
    expect(text).toMatch(/type its passwords into those assets/);
    expect(text).toMatch(/Anyone using this computer while Conduit runs can see its passwords/);
    expect(text).toMatch(/still asks you every time/);
    expect(text).toMatch(/no agent uses it for 30 days/);
    expect(text).not.toMatch(/keychain|keyring|credential store/i);
    expect(text).not.toContain("—");
  });

  it("asks for nothing while closed", () => {
    useTrustStore.setState({ asking: null });
    render(<TrustVaultDialog />);
    expect(dialog()).toBeNull();
  });

  it("trusts the vault only with the master password typed again", async () => {
    render(<TrustVaultDialog />);
    const trust = screen.getByRole("button", { name: "Trust this vault" }) as HTMLButtonElement;
    expect(trust.disabled).toBe(true);
    typePassword("right");
    await act(async () => {
      fireEvent.click(trust);
    });
    expect(invoke).toHaveBeenCalledWith("vault_trust_grant", { vaultId: "lin-clients", password: "right" });
    expect(useTrustStore.getState().asking).toBeNull();
    expect(useTrustStore.getState().trusted.map((t) => t.vaultId)).toEqual(["lin-clients"]);
    expect(toastSuccess).toHaveBeenCalledWith("Clients is trusted", expect.any(String));
  });

  it("stays open with the reason when the password is wrong, and trusts nothing", async () => {
    render(<TrustVaultDialog />);
    typePassword("wrong");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Trust this vault" }));
    });
    expect(dialog()!.textContent).toContain("That password didn't work.");
    const field = screen.getByLabelText("Master password for Clients");
    expect(field).toHaveAccessibleDescription("That password didn't work.");
    expect(field).toHaveFocus();
    expect(useTrustStore.getState().asking).not.toBeNull();
    expect(useTrustStore.getState().trusted).toEqual([]);
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("closes on Cancel without asking the main process", () => {
    render(<TrustVaultDialog />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(useTrustStore.getState().asking).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith("vault_trust_grant", expect.anything());
  });
});

describe("the trust dialog for a team vault", () => {
  beforeEach(() => {
    invoke.mockImplementation(async (channel: string) =>
      channel === "vault_trust_grant" ? [{ vaultId: "tv-north", kind: "team", path: null, grantedAt: 1 }] : [],
    );
    useTrustStore.setState({ trusted: [], asking: { vaultId: "tv-north", name: "Northwind IT", kind: "team" } });
  });

  it("warns the same way, says the team admin allowed it and can end it, and asks for no password", () => {
    render(<TrustVaultDialog />);
    const text = dialog()!.textContent!;
    expect(text).toMatch(/Anyone using this computer while Conduit runs can see its passwords/);
    expect(text).toMatch(/still asks you every time/);
    expect(text).toMatch(/Your team admin allows agent trust for this team's vaults/);
    expect(text).toMatch(/a team admin turns agent trust off/);
    expect(text).not.toMatch(/unlock it once each time Conduit starts/);
    expect(text).not.toMatch(/keychain|keyring|credential store/i);
    expect(screen.queryByLabelText(/Master password/)).toBeNull();
  });

  it("trusts the vault with one click on Trust this vault", async () => {
    render(<TrustVaultDialog />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Trust this vault" }));
    });
    expect(invoke).toHaveBeenCalledWith("vault_trust_grant", { vaultId: "tv-north" });
    expect(useTrustStore.getState().asking).toBeNull();
    expect(useTrustStore.getState().trusted.map((t) => t.vaultId)).toEqual(["tv-north"]);
  });

  it("shows main's reason when the admin has turned it off since", async () => {
    invoke.mockImplementation(async () => {
      throw new Error("Error invoking remote method 'vault_trust_grant': Error: A team vault can be trusted only when a team admin allows it.");
    });
    render(<TrustVaultDialog />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Trust this vault" }));
    });
    expect(dialog()!.textContent).toMatch(/A team vault can be trusted only when a team admin allows it\./);
    expect(useTrustStore.getState().trusted).toEqual([]);
  });
});

describe("the trust dialog asked for another vault", () => {
  it("does not keep the password typed for the first vault", () => {
    render(<TrustVaultDialog />);
    typePassword("fake-typed-master");
    act(() => useTrustStore.getState().ask({ vaultId: "lin-home", name: "Home", kind: "personal" }));
    expect((screen.getByLabelText("Master password for Home") as HTMLInputElement).value).toBe("");
    expect(screen.queryByDisplayValue("fake-typed-master")).toBeNull();
  });
});
