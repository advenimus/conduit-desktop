/** What a tree drag carries: the dragged items and the vault they are in (null: the vault in front). */

export interface DraggedItem {
  readonly id: string;
  readonly kind: string;
}

export interface TreeDrag {
  readonly vaultId: string | null;
  readonly items: readonly DraggedItem[];
}

export function dragData(vaultId: string | null, items: readonly DraggedItem[]): string {
  return JSON.stringify({ vaultId, items });
}

function isItem(value: unknown): value is DraggedItem {
  const v = value as Partial<DraggedItem> | null;
  return typeof v === "object" && v !== null && typeof v.id === "string" && typeof v.kind === "string";
}

/** Null for anything that is not a tree drag. */
export function parseDragData(raw: string): TreeDrag | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const v = parsed as { vaultId?: unknown; items?: unknown } | null;
  if (typeof v !== "object" || v === null || !Array.isArray(v.items) || !v.items.every(isItem)) return null;
  if (v.vaultId !== null && typeof v.vaultId !== "string") return null;
  return { vaultId: v.vaultId, items: v.items };
}
