export interface NavRow {
  id: string;
  parentId: string | null;
  expandable: boolean;
  expanded: boolean;
}

export type NavAction =
  | { type: "focus"; id: string }
  | { type: "expand"; id: string }
  | { type: "collapse"; id: string }
  | { type: "activate"; id: string }
  | { type: "menu"; id: string }
  | { type: "rename"; id: string };

export interface NavKey {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

interface NavNode {
  id: string;
  children?: NavNode[];
}

/** The rows a person can see, top to bottom: a container's children follow it only while it is open. */
export function visibleRows<N extends NavNode>(nodes: readonly N[], expanded: ReadonlySet<string>, isExpandable: (node: N) => boolean, parentId: string | null = null): NavRow[] {
  const rows: NavRow[] = [];
  for (const node of nodes) {
    const expandable = isExpandable(node);
    const open = expandable && expanded.has(node.id);
    rows.push({ id: node.id, parentId, expandable, expanded: open });
    if (open && node.children) rows.push(...visibleRows(node.children as N[], expanded, isExpandable, node.id));
  }
  return rows;
}

/** The row that takes the focus when `removed` rows go, with all that is inside them: the next one that stays, else the one before. */
export function rowAfterRemoving(rows: readonly NavRow[], removed: ReadonlySet<string>): string | null {
  const gone = new Set<string>();
  for (const row of rows) if (removed.has(row.id) || (row.parentId !== null && gone.has(row.parentId))) gone.add(row.id);
  const first = rows.findIndex((row) => gone.has(row.id));
  const stays = (row: NavRow) => !gone.has(row.id);
  return (rows.slice(first + 1).find(stays) ?? rows.slice(0, Math.max(first, 0)).reverse().find(stays))?.id ?? null;
}

/** What a key does on the row `currentId`, or null when the tree leaves the key alone. */
export function treeKeyAction(event: NavKey, rows: readonly NavRow[], currentId: string): NavAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const index = rows.findIndex((row) => row.id === currentId);
  if (index < 0) return null;
  const row = rows[index];
  const focusAt = (i: number): NavAction | null => (rows[i] && rows[i].id !== currentId ? { type: "focus", id: rows[i].id } : null);

  if (event.key === "F10" && event.shiftKey) return { type: "menu", id: currentId };
  if (event.shiftKey) return null;

  switch (event.key) {
    case "ArrowDown":
      return focusAt(Math.min(index + 1, rows.length - 1));
    case "ArrowUp":
      return focusAt(Math.max(index - 1, 0));
    case "Home":
      return focusAt(0);
    case "End":
      return focusAt(rows.length - 1);
    case "ArrowRight":
      if (!row.expandable) return null;
      if (!row.expanded) return { type: "expand", id: currentId };
      return rows[index + 1]?.parentId === currentId ? { type: "focus", id: rows[index + 1].id } : null;
    case "ArrowLeft":
      if (row.expanded) return { type: "collapse", id: currentId };
      return row.parentId ? { type: "focus", id: row.parentId } : null;
    case "Enter":
      return { type: "activate", id: currentId };
    case " ":
    case "ContextMenu":
      return { type: "menu", id: currentId };
    case "F2":
      return { type: "rename", id: currentId };
    default:
      return null;
  }
}
