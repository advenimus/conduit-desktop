/** The renderer's trusted vaults follow the main process; granting and removing go through it. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { VAULT_TRUST_CHANGED_EVENT, trustedVault, useTrustStore, watchTrust, type TrustedVault } from "../trustStore";

const warned = vi.hoisted(() => vi.fn());
vi.mock("../../components/common/Toast", () => ({ toast: { warning: warned } }));

const HOME: TrustedVault = { vaultId: "lin-home", kind: "personal", path: "/v/Home.conduit", grantedAt: 1, accountId: null, usedAt: null };
let note: { title: string; message: string } | null;
const pushed = new Map<string, (payload: unknown) => void>();
let invoke: ReturnType<typeof vi.fn<(channel: string, args?: unknown) => Promise<unknown>>>;

beforeEach(() => {
  pushed.clear();
  warned.mockClear();
  note = null;
  invoke = vi.fn(async (channel: string) => (channel === "agent_rules_note_take" ? note : channel === "vault_trust_list" || channel === "vault_trust_grant" ? [HOME] : []));
  const on = vi.fn((channel: string, cb: (payload: unknown) => void) => {
    pushed.set(channel, cb);
    return () => pushed.delete(channel);
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on, removeListener: vi.fn() };
  useTrustStore.setState({ trusted: [], asking: null });
});

describe("trust store", () => {
  it("reads the trusted vaults, then follows every pushed change", async () => {
    await useTrustStore.getState().refresh();
    expect(useTrustStore.getState().trusted).toEqual([HOME]);
    const stop = watchTrust();
    pushed.get(VAULT_TRUST_CHANGED_EVENT)?.([]);
    expect(useTrustStore.getState().trusted).toEqual([]);
    pushed.get(VAULT_TRUST_CHANGED_EVENT)?.("damaged");
    expect(useTrustStore.getState().trusted).toEqual([]);
    stop();
    expect(pushed.has(VAULT_TRUST_CHANGED_EVENT)).toBe(false);
  });

  it("grants with the vault id and the typed password, and removes with the id alone", async () => {
    await useTrustStore.getState().grant("lin-home", "pw");
    expect(invoke).toHaveBeenCalledWith("vault_trust_grant", { vaultId: "lin-home", password: "pw" });
    expect(useTrustStore.getState().trusted).toEqual([HOME]);
    await useTrustStore.getState().remove("lin-home");
    expect(invoke).toHaveBeenCalledWith("vault_trust_remove", { vaultId: "lin-home" });
    expect(useTrustStore.getState().trusted).toEqual([]);
  });

  it("shows main's note when a change of trust lasts only until Conduit quits, and nothing otherwise", async () => {
    await useTrustStore.getState().grant("lin-home", "pw");
    await useTrustStore.getState().remove("lin-home");
    expect(warned).not.toHaveBeenCalled();
    note = { title: "Agent settings last until Conduit quits", message: "Check them." };
    await useTrustStore.getState().grant("lin-home", "pw");
    expect(warned.mock.calls).toEqual([[note.title, { message: note.message, persistent: true }]]);
    await useTrustStore.getState().remove("lin-home");
    expect(warned).toHaveBeenCalledTimes(2);
  });

  it("asks about one vault at a time", () => {
    useTrustStore.getState().ask({ vaultId: "lin-home", name: "Home", kind: "personal" });
    expect(useTrustStore.getState().asking).toEqual({ vaultId: "lin-home", name: "Home", kind: "personal" });
    useTrustStore.getState().stopAsking();
    expect(useTrustStore.getState().asking).toBeNull();
  });
});

describe("which vault a record trusts", () => {
  it("an open vault by its id, a locked vault file by its path", () => {
    expect(trustedVault([HOME], { vaultId: "lin-home", path: "/v/Other.conduit", teamVaultId: null })).toBe(true);
    expect(trustedVault([HOME], { vaultId: null, path: "/v/Home.conduit", teamVaultId: null })).toBe(true);
    expect(trustedVault([HOME], { vaultId: "lin-other", path: "/v/Home.conduit", teamVaultId: null })).toBe(false);
    expect(trustedVault([HOME], { vaultId: null, path: "/v/Other.conduit", teamVaultId: null })).toBe(false);
    expect(trustedVault([], { vaultId: "lin-home", path: null, teamVaultId: null })).toBe(false);
  });

  it("a locked team vault by its team vault id", () => {
    const team: TrustedVault = { vaultId: "tv-1", kind: "team", path: null, grantedAt: 1, accountId: null, usedAt: null };
    expect(trustedVault([team], { vaultId: null, path: null, teamVaultId: "tv-1" })).toBe(true);
    expect(trustedVault([team], { vaultId: null, path: null, teamVaultId: "tv-2" })).toBe(false);
  });
});
