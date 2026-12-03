import { describe, expect, it } from "vitest";
import { dragData, parseDragData } from "../treeDrag";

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
