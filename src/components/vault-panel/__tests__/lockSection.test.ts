import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});
const lockOneVault = vi.fn();
vi.mock("../../../stores/vaultStore", () => ({ useVaultStore: { getState: () => ({ lockOneVault }) } }));
vi.mock("../../../stores/lockWarningStore", () => ({ confirmVaultLock: vi.fn(async () => true) }));
vi.mock("../../common/Toast", () => ({ toast: { error: vi.fn() } }));

const { lockSection } = await import("../useVaultSections");
const { toast } = await import("../../common/Toast");

const VAULT = { key: "lin-clients", vaultId: "lin-clients", kind: "personal", name: "Clients", path: "/v/Clients.conduit", teamVaultId: null, state: "open", lockedReason: null, front: true } as const;

beforeEach(() => {
  lockOneVault.mockReset();
  vi.mocked(toast.error).mockClear();
});

describe("locking a vault from its section", () => {
  it("locks the vault it names", async () => {
    await lockSection(VAULT);
    expect(lockOneVault).toHaveBeenCalledWith("lin-clients");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says so when the vault could not be locked", async () => {
    lockOneVault.mockRejectedValueOnce(new Error("This vault is not open."));
    await lockSection(VAULT);
    expect(toast.error).toHaveBeenCalledWith("Could not lock Clients", "This vault is not open.");
  });
});
