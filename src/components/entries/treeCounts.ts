import type { EntryMeta, FolderData } from "../../types/entry";

type CountedEntry = Pick<EntryMeta, "id" | "folder_id" | "parent_entry_id">;
type CountedFolder = Pick<FolderData, "id" | "parent_id">;

/** Says which folder an entry ends up in, by the tree's rules; null for the top, and for a loop, which the tree does not show. */
function folderFinder(entries: readonly CountedEntry[], isFolder: (id: string) => boolean): (entry: CountedEntry) => string | null {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const found = new Map<string, string | null>();
  return (entry) => {
    const path = new Set<string>();
    let current: CountedEntry | undefined = entry;
    let folder: string | null = null;
    while (current && !path.has(current.id)) {
      const known = found.get(current.id);
      if (known !== undefined) {
        folder = known;
        break;
      }
      path.add(current.id);
      const parent: CountedEntry | undefined = current.parent_entry_id ? byId.get(current.parent_entry_id) : undefined;
      if (!parent && current.folder_id && isFolder(current.folder_id)) folder = current.folder_id;
      current = parent;
    }
    for (const id of path) found.set(id, folder);
    return folder;
  };
}

/**
 * How many entries each folder holds, with those in its sub-folders and those nested under other entries.
 * It follows the tree: an entry sits under its parent entry, else in its folder, else at the top.
 */
export function entryCountsByFolder(entries: readonly CountedEntry[], folders: readonly CountedFolder[]): ReadonlyMap<string, number> {
  const counts = new Map(folders.map((f) => [f.id, 0]));
  const parentOf = new Map(folders.map((f) => [f.id, f.parent_id]));
  const folderOf = folderFinder(entries, (id) => counts.has(id));

  const direct = new Map<string, number>();
  for (const entry of entries) {
    const folder = folderOf(entry);
    if (folder !== null) direct.set(folder, (direct.get(folder) ?? 0) + 1);
  }

  for (const [folder, count] of direct) {
    const seen = new Set<string>();
    let current: string | null | undefined = folder;
    while (current && counts.has(current) && !seen.has(current)) {
      seen.add(current);
      counts.set(current, (counts.get(current) ?? 0) + count);
      current = parentOf.get(current);
    }
  }
  return counts;
}
