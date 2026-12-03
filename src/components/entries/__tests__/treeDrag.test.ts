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
    for (const raw of ["not json", "[]", '{"items":[{"id":1}]}', '{"vaultId":3,"items":[]}', "null"]) {
      expect(parseDragData(raw)).toBeNull();
    }
  });
});
