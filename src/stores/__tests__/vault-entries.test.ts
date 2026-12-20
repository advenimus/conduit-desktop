import { describe, expect, it } from "vitest";
import type { EntryMeta } from "../../types/entry";
import { patchVaultEntries, vaultEntriesOf, type VaultEntriesShape } from "../vault-entries";

const e = (id: string) => ({ id, name: id }) as unknown as EntryMeta;
const shape = (extra: Partial<VaultEntriesShape> = {}): VaultEntriesShape => ({
  entries: [e("a1")], hiddenEntries: [], folders: [], byVault: { B: { entries: [e("b1")], hiddenEntries: [], folders: [] } }, shownVaultId: "A", ...extra,
});

describe("vault entry lists", () => {
  it("reads the shown vault from the top-level lists and every other vault by its id", () => {
    expect(vaultEntriesOf(shape(), "A").entries.map((x) => x.id)).toEqual(["a1"]);
    expect(vaultEntriesOf(shape(), "B").entries.map((x) => x.id)).toEqual(["b1"]);
    expect(vaultEntriesOf(shape(), null).entries.map((x) => x.id)).toEqual(["a1"]);
  });

  it("reads empty lists for a vault it holds nothing of", () => {
    expect(vaultEntriesOf(shape(), "Z")).toEqual({ entries: [], hiddenEntries: [], folders: [] });
  });

  it("before the first load, the vault in front owns the top-level lists", () => {
    expect(vaultEntriesOf(shape({ shownVaultId: null }), "A", "A").entries.map((x) => x.id)).toEqual(["a1"]);
    expect(vaultEntriesOf(shape({ shownVaultId: null }), "A", "B").entries).toEqual([]);
  });

  it("changes only the named vault's lists", () => {
    const other = patchVaultEntries(shape(), "B", null, (l) => ({ entries: [...l.entries, e("b2")] }));
    expect(other).toEqual({ byVault: { B: { entries: [e("b1"), e("b2")], hiddenEntries: [], folders: [] } } });
    const shown = patchVaultEntries(shape(), "A", null, (l) => ({ entries: [...l.entries, e("a2")] }));
    expect(shown).toEqual({ entries: [e("a1"), e("a2")] });
  });
});
