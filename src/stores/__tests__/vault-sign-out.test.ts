/** Signing out: the window shows every vault the main process locked as locked. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OPEN_VAULTS_CHANGED_EVENT, useVaultStore, watchOpenVaults } from "../vaultStore";
import { useAuthStore } from "../authStore";

const WORK = { id: "lineage-1", kind: "personal", name: null, teamId: null, lockReason: null, path: "/v/Work.conduit" };
const CLINIC = { id: "tv-1", kind: "team", name: "Birchwood Clinic", teamId: "org-1", lockReason: null, path: null };

const pushed = new Map<string, (payload: unknown) => void>();
const initial = useVaultStore.getState();

beforeEach(() => {
  pushed.clear();
  const invoke = vi.fn(async (channel: string) => {
    if (channel === "open_vaults_list") return { vaults: [WORK, CLINIC], activeId: CLINIC.id };
    if (channel === "auth_sign_out") {
      // The main process locks each vault before the sign-out call returns; each lock is pushed.
      pushed.get(OPEN_VAULTS_CHANGED_EVENT)?.({ vaults: [CLINIC], activeId: CLINIC.id });
      pushed.get(OPEN_VAULTS_CHANGED_EVENT)?.({ vaults: [], activeId: null });
      return { user: null, profile: null, isAuthenticated: false, emailConfirmed: false };
    }
    return null;
  });
  const on = vi.fn((channel: string, cb: (payload: unknown) => void) => {
    pushed.set(channel, cb);
    return () => pushed.delete(channel);
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on, removeListener: vi.fn() };
  useVaultStore.setState(initial, true);
});

describe("signing out", () => {
  it("shows the personal and the team vault locked, with none listed open", async () => {
    await useVaultStore.getState().refreshOpenVaults();
    expect(useVaultStore.getState().isUnlocked).toBe(true);
    const stop = watchOpenVaults();
    await useAuthStore.getState().signOut();
    stop();
    expect(useVaultStore.getState().openVaults).toEqual([]);
    expect(useVaultStore.getState().isUnlocked).toBe(false);
    expect(useVaultStore.getState().teamVaultId).toBeNull();
  });
});
