import type { FolderData } from "../../../types/entry";

interface FolderTreeNode {
  folder: FolderData;
  children: FolderTreeNode[];
  depth: number;
}

function buildFolderTree(folders: FolderData[]): FolderTreeNode[] {
  const childrenMap = new Map<string | null, FolderData[]>();
  for (const f of folders) {
    const key = f.parent_id ?? null;
    if (!childrenMap.has(key)) childrenMap.set(key, []);
    childrenMap.get(key)!.push(f);
  }

  function buildLevel(parentId: string | null, depth: number): FolderTreeNode[] {
    const children = childrenMap.get(parentId) ?? [];
    return children
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
      .map((folder) => ({
        folder,
        children: buildLevel(folder.id, depth + 1),
        depth,
      }));
  }

  return buildLevel(null, 0);
}

/** The folders as the tree shows them: each one followed by what is inside it. */
export function folderRows(folders: FolderData[]): FolderTreeNode[] {
  const result: FolderTreeNode[] = [];
  function walk(list: FolderTreeNode[]) {
    for (const node of list) {
      result.push(node);
      walk(node.children);
    }
  }
  walk(buildFolderTree(folders));
  return result;
}
