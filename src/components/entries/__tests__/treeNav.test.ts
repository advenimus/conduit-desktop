import { describe, expect, it } from "vitest";
import { rowAfterRemoving, treeKeyAction, visibleRows } from "../treeNav";

const NODES = [
  { id: "f1", children: [{ id: "f2", children: [{ id: "e2" }] }, { id: "e1" }] },
  { id: "e3" },
];
const isExpandable = (n: { id: string; children?: unknown[] }) => n.id.startsWith("f");

describe("visibleRows", () => {
  it("lists only the children of open containers, with their parent", () => {
    expect(visibleRows(NODES, new Set(), isExpandable).map((r) => r.id)).toEqual(["f1", "e3"]);
    const open = visibleRows(NODES, new Set(["f1"]), isExpandable);
    expect(open.map((r) => [r.id, r.parentId])).toEqual([["f1", null], ["f2", "f1"], ["e1", "f1"], ["e3", null]]);
    expect(visibleRows(NODES, new Set(["f1", "f2"]), isExpandable).map((r) => r.id)).toEqual(["f1", "f2", "e2", "e1", "e3"]);
  });

  it("does not open an entry that cannot expand", () => {
    expect(visibleRows(NODES, new Set(["e3"]), isExpandable).find((r) => r.id === "e3")?.expanded).toBe(false);
  });
});

describe("rowAfterRemoving", () => {
  const rows = visibleRows(NODES, new Set(["f1", "f2"]), isExpandable);
  const after = (...ids: string[]) => rowAfterRemoving(rows, new Set(ids));

  it("is the next row that stays, past all that goes with a folder", () => {
    expect(after("e2")).toBe("e1");
    expect(after("f2")).toBe("e1");
    expect(after("f1")).toBe("e3");
    expect(after("e2", "e1")).toBe("e3");
  });

  it("is the row before at the end, and none when nothing stays or nothing went", () => {
    expect(after("e3")).toBe("e1");
    expect(after("e1", "e3")).toBe("e2");
    expect(after("f1", "e3")).toBeNull();
  });
});

describe("treeKeyAction", () => {
  const rows = visibleRows(NODES, new Set(["f1"]), isExpandable);

  it("moves with the arrow keys, Home and End, and stops at the ends", () => {
    expect(treeKeyAction({ key: "ArrowDown" }, rows, "f1")).toEqual({ type: "focus", id: "f2" });
    expect(treeKeyAction({ key: "ArrowUp" }, rows, "e1")).toEqual({ type: "focus", id: "f2" });
    expect(treeKeyAction({ key: "Home" }, rows, "e1")).toEqual({ type: "focus", id: "f1" });
    expect(treeKeyAction({ key: "End" }, rows, "f1")).toEqual({ type: "focus", id: "e3" });
    expect(treeKeyAction({ key: "ArrowUp" }, rows, "f1")).toBeNull();
    expect(treeKeyAction({ key: "ArrowDown" }, rows, "e3")).toBeNull();
  });

  it("opens a closed folder on Right, then steps into it", () => {
    expect(treeKeyAction({ key: "ArrowRight" }, rows, "f2")).toEqual({ type: "expand", id: "f2" });
    expect(treeKeyAction({ key: "ArrowRight" }, rows, "f1")).toEqual({ type: "focus", id: "f2" });
    expect(treeKeyAction({ key: "ArrowRight" }, rows, "e1")).toBeNull();
  });

  it("closes an open folder on Left, then steps out to the parent", () => {
    expect(treeKeyAction({ key: "ArrowLeft" }, rows, "f1")).toEqual({ type: "collapse", id: "f1" });
    expect(treeKeyAction({ key: "ArrowLeft" }, rows, "e1")).toEqual({ type: "focus", id: "f1" });
    expect(treeKeyAction({ key: "ArrowLeft" }, rows, "e3")).toBeNull();
  });

  it("opens with Enter, renames with F2 and opens the menu with Space, the menu key or Shift+F10", () => {
    expect(treeKeyAction({ key: "Enter" }, rows, "e1")).toEqual({ type: "activate", id: "e1" });
    expect(treeKeyAction({ key: "F2" }, rows, "e1")).toEqual({ type: "rename", id: "e1" });
    expect(treeKeyAction({ key: " " }, rows, "e1")).toEqual({ type: "menu", id: "e1" });
    expect(treeKeyAction({ key: "ContextMenu" }, rows, "e1")).toEqual({ type: "menu", id: "e1" });
    expect(treeKeyAction({ key: "F10", shiftKey: true }, rows, "e1")).toEqual({ type: "menu", id: "e1" });
  });

  it("leaves shortcuts with a modifier, other keys and unknown rows alone", () => {
    expect(treeKeyAction({ key: "ArrowDown", ctrlKey: true }, rows, "f1")).toBeNull();
    expect(treeKeyAction({ key: "c", metaKey: true }, rows, "f1")).toBeNull();
    expect(treeKeyAction({ key: "Delete" }, rows, "f1")).toBeNull();
    expect(treeKeyAction({ key: "ArrowDown" }, rows, "gone")).toBeNull();
  });
});
