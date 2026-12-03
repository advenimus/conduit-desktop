import { describe, expect, it } from "vitest";
import { personalInFront } from "../vaultStore";
import type { OpenVaultView } from "../open-vault-list";

const vault = (id: string, kind: "personal" | "team"): OpenVaultView => ({ id, kind, name: null, teamId: null, unlocked: true, lockedReason: null });

describe("the personal vault the window shows", () => {
  it("is the open vault in front when it is personal, by the main process's id", () => {
    const openVaults = [vault("lin-work", "personal"), vault("tv-clinic", "team")];
    expect(personalInFront({ openVaults, activeVaultId: "lin-work" })).toBe("lin-work");
  });

  it("is none while a team vault or no vault is in front", () => {
    const openVaults = [vault("lin-work", "personal"), vault("tv-clinic", "team")];
    expect(personalInFront({ openVaults, activeVaultId: "tv-clinic" })).toBeNull();
    expect(personalInFront({ openVaults, activeVaultId: null })).toBeNull();
  });

  it("is none for a vault the main process has not reported yet, so no call names a made-up id", () => {
    expect(personalInFront({ openVaults: [vault("unreported:personal", "personal")], activeVaultId: "unreported:personal" })).toBeNull();
  });
});
