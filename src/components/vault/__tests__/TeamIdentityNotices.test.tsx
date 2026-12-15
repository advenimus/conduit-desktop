import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import TeamIdentityNotices from "../TeamIdentityNotices";
import { TEAM_IDENTITY_NOTICE_EVENT } from "../identityKeys";
import { toast } from "../../common/Toast";
import { useVaultStore } from "../../../stores/vaultStore";

vi.mock("../../common/Toast", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

const handlers = new Map<string, (payload: unknown) => void>();
const send = (payload: unknown) => handlers.get(TEAM_IDENTITY_NOTICE_EVENT)?.(payload);

beforeEach(() => {
  handlers.clear();
  vi.mocked(toast.info).mockClear();
  vi.mocked(toast.error).mockClear();
  window.electron = {
    platform: "darwin",
    invoke: vi.fn(),
    send: vi.fn(),
    on: vi.fn((channel: string, cb: (payload: unknown) => void) => {
      handlers.set(channel, cb);
      return () => handlers.delete(channel);
    }),
    removeListener: vi.fn(),
  };
});

afterEach(cleanup);

describe("notices about teammates' identity keys", () => {
  it("say, naming the person, that a vault key was not shared, until dismissed", () => {
    render(<TeamIdentityNotices />);
    send({ kind: "refused", message: "Bob's identity key changed. Compare safety numbers with Bob, then trust the new key in the vault's Members." });
    expect(toast.error).toHaveBeenCalledWith("Vault key not shared", {
      message: "Bob's identity key changed. Compare safety numbers with Bob, then trust the new key in the vault's Members.",
      persistent: true,
    });
  });

  it("name the team admins waiting to join a vault, with Review opening its Members", async () => {
    const opened = vi.fn();
    document.addEventListener("conduit:vault-settings", opened);
    render(<TeamIdentityNotices />);
    send({ kind: "admins-waiting", teamVaultId: "tv-1", vaultName: "Ops", names: ["Alice"] });
    send({ kind: "admins-waiting", teamVaultId: "tv-1", vaultName: "Ops", names: ["Alice", "Carol"] });
    expect(vi.mocked(toast.info).mock.calls.map((c) => c[0])).toEqual(["Alice is waiting to join Ops", "2 team admins are waiting to join Ops"]);
    const options = vi.mocked(toast.info).mock.calls[0][1] as { actions: Array<{ label: string; onClick: () => void }> };
    options.actions[0].onClick();
    await vi.waitFor(() => expect(opened).toHaveBeenCalled());
    expect((opened.mock.calls[0][0] as CustomEvent).detail).toEqual({ tab: "members" });
    document.removeEventListener("conduit:vault-settings", opened);
  });

  it("bring the notice's vault to front before Review opens its Members, since Vault settings shows the vault in front", async () => {
    useVaultStore.setState({ activeVaultId: "personal-1" });
    const calls: string[] = [];
    vi.mocked(window.electron.invoke).mockImplementation(async (channel: string, args?: unknown) => {
      calls.push(`${channel} ${JSON.stringify(args)}`);
    });
    const opened = vi.fn(() => calls.push("vault-settings"));
    document.addEventListener("conduit:vault-settings", opened);
    render(<TeamIdentityNotices />);
    send({ kind: "admins-waiting", teamVaultId: "tv-1", vaultName: "Ops", names: ["Alice"] });
    const options = vi.mocked(toast.info).mock.calls[0][1] as { actions: Array<{ label: string; onClick: () => void }> };
    options.actions[0].onClick();
    await vi.waitFor(() => expect(opened).toHaveBeenCalled());
    expect(calls[0]).toBe('open_vaults_activate {"vaultId":"tv-1"}');
    expect(calls[calls.length - 1]).toBe("vault-settings");
    document.removeEventListener("conduit:vault-settings", opened);
  });

  it("say so when the notice's vault can no longer come to front, and open nothing", async () => {
    useVaultStore.setState({ activeVaultId: "personal-1" });
    vi.mocked(window.electron.invoke).mockRejectedValue(new Error("That vault is not open"));
    const opened = vi.fn();
    document.addEventListener("conduit:vault-settings", opened);
    render(<TeamIdentityNotices />);
    send({ kind: "admins-waiting", teamVaultId: "tv-1", vaultName: "Ops", names: ["Alice"] });
    const options = vi.mocked(toast.info).mock.calls[0][1] as { actions: Array<{ label: string; onClick: () => void }> };
    options.actions[0].onClick();
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(opened).not.toHaveBeenCalled();
    document.removeEventListener("conduit:vault-settings", opened);
  });

  it("ignore anything else on the channel", () => {
    render(<TeamIdentityNotices />);
    send({ kind: "other" });
    send(null);
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});
