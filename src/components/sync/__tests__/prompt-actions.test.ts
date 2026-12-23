import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openOtherVault } from "../prompt-actions";
import { useVaultStore } from "../../../stores/vaultStore";
import { toast } from "../../common/Toast";

vi.mock("../../common/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const original = {
  lockAllVaults: useVaultStore.getState().lockAllVaults,
  lockOneVault: useVaultStore.getState().lockOneVault,
  openVault: useVaultStore.getState().openVault,
};
const order: string[] = [];
const unlockRequests = vi.fn();

beforeEach(() => {
  order.length = 0;
  unlockRequests.mockClear();
  vi.mocked(toast.error).mockClear();
  useVaultStore.setState({
    lockAllVaults: vi.fn(async () => void order.push("lockAllVaults")),
    lockOneVault: vi.fn(async (id: string) => void order.push(`lockOne:${id}`)),
    openVault: vi.fn(async (path: string) => {
      order.push(`open:${path}`);
      return true;
    }),
  });
  document.addEventListener("conduit:unlock-vault", unlockRequests);
});

afterEach(() => {
  document.removeEventListener("conduit:unlock-vault", unlockRequests);
  useVaultStore.setState(original);
});

describe("openOtherVault", () => {
  it("locks only the vault named, then opens the other file and asks for its password", async () => {
    await openOtherVault("/v/Other.conduit", "L-lab");
    expect(order).toEqual(["lockOne:L-lab", "open:/v/Other.conduit"]);
    expect(unlockRequests).toHaveBeenCalledTimes(1);
  });

  it("locks nothing when no vault is named: every open vault stays open", async () => {
    await openOtherVault("/v/Other.conduit");
    expect(order).toEqual(["open:/v/Other.conduit"]);
    expect(useVaultStore.getState().lockAllVaults).not.toHaveBeenCalled();
    expect(unlockRequests).toHaveBeenCalledTimes(1);
  });

  it("never locks every vault, whichever way it is called", async () => {
    await openOtherVault("/v/Other.conduit", "L-lab");
    await openOtherVault("/v/Other.conduit", null);
    expect(useVaultStore.getState().lockAllVaults).not.toHaveBeenCalled();
  });

  it("says why when the open fails, and asks nothing", async () => {
    vi.mocked(useVaultStore.getState().openVault).mockRejectedValueOnce(new Error("File is gone"));
    await openOtherVault("/v/Other.conduit", "L-lab");
    expect(toast.error).toHaveBeenCalledWith("Could not open the vault", expect.stringContaining("File is gone"));
    expect(unlockRequests).not.toHaveBeenCalled();
  });
});
