import { describe, expect, it } from "vitest";
import { dragData, dragVaultType, isFromAnotherVault, parseDragData } from "../treeDrag";

describe("the vault a drag comes from, readable before the drop", () => {
  const drag = (vaultId: string | null) => ["application/conduit-node", dragVaultType(vaultId)];

  it("is another one unless it is the tree's own, whatever case the browser keeps", () => {
    expect(dragVaultType("Lin-B")).toBe(dragVaultType("lin-b"));
    expect(isFromAnotherVault(drag("Lin-B"), "Lin-B")).toBe(false);
    expect(isFromAnotherVault(drag(null), null)).toBe(false);
    expect(isFromAnotherVault(drag("lin-A"), "Lin-B")).toBe(true);
    expect(isFromAnotherVault(drag(null), "Lin-B")).toBe(true);
  });

  it("is not known for anything else that is dragged", () => {
    expect(isFromAnotherVault(["Files"], "Lin-B")).toBe(false);
  });
});

describe("tree drag data", () => {
  it("carries the dragged items with the vault they are in", () => {
    const raw = dragData("lin-B", [{ id: "e1", kind: "entry" }, { id: "f1", kind: "folder" }]);
    expect(parseDragData(raw)).toEqual({ vaultId: "lin-B", items: [{ id: "e1", kind: "entry" }, { id: "f1", kind: "folder" }] });
  });

  it("keeps a drag of the vault in front as null", () => {
    expect(parseDragData(dragData(null, [{ id: "e1", kind: "entry" }]))?.vaultId).toBeNull();
  });

  it("refuses anything else", () => {
    const refused = [
      "not json",
      "[]",
      "null",
      '"text"',
      '{"vaultId":null}',
      '{"vaultId":3,"items":[]}',
      '{"items":[]}',
      '{"vaultId":null,"items":[null]}',
      '{"vaultId":null,"items":["e1"]}',
      '{"vaultId":null,"items":[{"id":1,"kind":"entry"}]}',
      '{"vaultId":null,"items":[{"id":"e1"}]}',
      '{"vaultId":null,"items":[{"kind":"entry"}]}',
      '{"vaultId":null,"items":[{"id":"e1","kind":"entry"},{"id":"e2"}]}',
    ];
    for (const raw of refused) expect(parseDragData(raw), raw).toBeNull();
  });
});
