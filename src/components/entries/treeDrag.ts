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

const VAULT_TYPE = "application/x-conduit-vault.";

/**
 * Names the vault a drag comes from. What a drag carries can be read only once it is dropped; the types it has can be
 * read all the way. Browsers put them in small letters.
 */
export function dragVaultType(vaultId: string | null): string {
  return `${VAULT_TYPE}${vaultId ?? ""}`.toLowerCase();
}

/** The drag over a tree is of another vault's rows, which cannot move into this one. */
export function isFromAnotherVault(types: readonly string[], vaultId: string | null): boolean {
  const from = types.find((type) => type.startsWith(VAULT_TYPE));
  return from !== undefined && from !== dragVaultType(vaultId);
}

function isItem(value: unknown): value is DraggedItem {
  const v = value as Partial<DraggedItem> | null | undefined;
  return typeof v?.id === "string" && typeof v?.kind === "string";
}

/** Null for anything that is not a tree drag. */
export function parseDragData(raw: string): TreeDrag | null {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Not JSON: not a tree drag.
  }
  const v = parsed as { vaultId?: unknown; items?: unknown } | null;
  if (!Array.isArray(v?.items) || !v.items.every(isItem)) return null;
  if (v.vaultId !== null && typeof v.vaultId !== "string") return null;
  return { vaultId: v.vaultId, items: v.items };
}
