import { describe, expect, it } from "vitest";
import { entryCountsByFolder } from "../treeCounts";

const entry = (id: string, folder_id: string | null = null, parent_entry_id: string | null = null) => ({ id, folder_id, parent_entry_id });
const folder = (id: string, parent_id: string | null = null) => ({ id, parent_id });
const counts = (entries: ReturnType<typeof entry>[], folders: ReturnType<typeof folder>[]) => Object.fromEntries(entryCountsByFolder(entries, folders));

describe("entryCountsByFolder", () => {
  it("counts a folder's own entries, and none for an empty one", () => {
    expect(counts([entry("a", "f"), entry("b", "f"), entry("top")], [folder("f"), folder("empty")])).toEqual({ f: 2, empty: 0 });
  });

  it("counts what is in sub-folders, at any depth", () => {
    expect(counts([entry("a", "f"), entry("b", "g"), entry("c", "h")], [folder("h", "g"), folder("g", "f"), folder("f")])).toEqual({ f: 3, g: 2, h: 1 });
  });

  it("counts entries nested under other entries, listed in any order", () => {
    expect(counts([entry("c", null, "b"), entry("b", null, "a"), entry("a", "f")], [folder("f")])).toEqual({ f: 3 });
    expect(counts([entry("a", "f"), entry("b", null, "a"), entry("c", null, "b")], [folder("f")])).toEqual({ f: 3 });
  });

  it("goes by the parent entry when an entry names a folder as well", () => {
    expect(counts([entry("a", "f"), entry("b", "g", "a")], [folder("f"), folder("g")])).toEqual({ f: 2, g: 0 });
    expect(counts([entry("a"), entry("b", "g", "a")], [folder("g")])).toEqual({ g: 0 });
  });

  it("falls back to the folder when the parent entry is gone, and to the top when the folder is gone too", () => {
    expect(counts([entry("a", "f", "gone"), entry("b", "gone"), entry("c", null, "gone")], [folder("f")])).toEqual({ f: 1 });
  });

  it("shows a folder whose parent is gone at the top, with its own count", () => {
    expect(counts([entry("a", "f")], [folder("f", "gone")])).toEqual({ f: 1 });
  });

  it("leaves out entries that are each other's parent, as the tree does, with what hangs under them", () => {
    const looped = [entry("a", "f", "b"), entry("b", "f", "a"), entry("c", "f", "a"), entry("self", "f", "self"), entry("d", "f")];
    expect(counts(looped, [folder("f")])).toEqual({ f: 1 });
  });

  it("ends when folders are each other's parent", () => {
    expect(counts([entry("a", "f")], [folder("f", "g"), folder("g", "f"), folder("self", "self")])).toEqual({ f: 1, g: 1, self: 0 });
  });

  it("counts 1,000 entries in 200 folders in under 5 ms", () => {
    const folders = Array.from({ length: 200 }, (_, i) => folder(`f${i}`, i === 0 ? null : `f${Math.floor((i - 1) / 3)}`));
    const entries = Array.from({ length: 1000 }, (_, i) => entry(`e${i}`, `f${i % 200}`, i % 4 === 3 ? `e${i - 1}` : null));
    const times = Array.from({ length: 5 }, () => {
      const start = performance.now();
      expect(entryCountsByFolder(entries, folders).get("f0")).toBe(1000);
      return performance.now() - start;
    });
    expect(Math.min(...times)).toBeLessThan(5);
  });
});
