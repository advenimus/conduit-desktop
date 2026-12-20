import { describe, expect, it } from "vitest";
import type { OpenVaultView } from "../../../stores/open-vault-list";
import { importChoices } from "../importTarget";

const personal = (id: string, path: string | null, unlocked = true): OpenVaultView =>
  ({ id, kind: "personal", name: null, teamId: null, path, unlocked, lockedReason: unlocked ? null : "open_elsewhere" });
const team = (id: string, name: string | null): OpenVaultView => ({ id, kind: "team", name, teamId: "t", unlocked: true, lockedReason: null });

describe("importChoices", () => {
  it("offers every open, unlocked vault by a name the user knows", () => {
    expect(importChoices([personal("lin-A", "/v/Home.conduit"), team("tv-clinic", "Birchwood Clinic")])).toEqual([
      { id: "lin-A", label: "Home (personal)" },
      { id: "tv-clinic", label: "Birchwood Clinic (team)" },
    ]);
  });

  it("leaves out vaults that are locked or taken over, and vaults main has not reported", () => {
    const unreported: OpenVaultView = { ...personal("unreported:personal", null), unlocked: true };
    expect(importChoices([personal("lin-A", "/v/Home.conduit", false), unreported, team("tv-clinic", "Clinic")])).toEqual([
      { id: "tv-clinic", label: "Clinic (team)" },
    ]);
  });

  it("names a vault whose name is not known yet by its kind", () => {
    expect(importChoices([personal("lin-A", null), team("tv-x", null)])).toEqual([
      { id: "lin-A", label: "Personal vault" },
      { id: "tv-x", label: "Team vault" },
    ]);
  });
});
