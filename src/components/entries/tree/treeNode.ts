import type { EntryType } from "../../../types/entry";

export interface TreeNode {
  id: string;
  name: string;
  kind: "folder" | "entry";
  entryType?: EntryType;
  credentialType?: string | null;
  customIcon?: string | null;
  customColor?: string | null;
  children?: TreeNode[];
  sortOrder: number;
}

/** Entries of one folder in search results and favorites, under its path. */
export interface FolderGroup {
  path: string;
  entries: TreeNode[];
}

/** Folders always open and close, also an empty one; an entry only while it holds others. */
export function isExpandableNode(node: TreeNode): boolean {
  return node.kind === "folder" || (node.children?.length ?? 0) > 0;
}
