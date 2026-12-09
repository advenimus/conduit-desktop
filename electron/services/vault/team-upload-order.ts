// Which team rows a local write changed, and the order a batch of them goes up in: the server
// refuses a row that points at a folder, parent entry or linked credential it does not have yet,
// so whatever a row points at goes first.

import { TBL, type RowKey } from '../sync/types.js';
import type { VaultMutation } from './vault.js';

export type RowKind = VaultMutation['type'];

const KIND_OF_TBL = new Map<number, RowKind>([[TBL.entries, 'entry'], [TBL.folders, 'folder'], [TBL.history, 'password_history']]);

/** The named row and every other content row the write changed or removed, once each. */
export function changedRows(mutation: { type: RowKind; id: string; rows?: readonly RowKey[] }): { type: RowKind; id: string }[] {
  const out = new Map<string, { type: RowKind; id: string }>([[`${mutation.type}:${mutation.id}`, { type: mutation.type, id: mutation.id }]]);
  for (const row of mutation.rows ?? []) {
    const type = KIND_OF_TBL.get(row.tbl);
    if (type !== undefined) out.set(`${type}:${row.rowId}`, { type, id: row.rowId });
  }
  return [...out.values()];
}

export interface LocalRefs {
  folderParent: (id: string) => string | null;
  entryRefs: (id: string) => readonly (string | null)[];
}

const KIND_ORDER = ['folder', 'entry', 'password_history'];

export function uploadOrder(keys: readonly string[], refs: LocalRefs): string[] {
  const inBatch = new Set(keys);
  const out: string[] = [];
  const placed = new Set<string>();
  const visit = (key: string, seen: Set<string>) => {
    if (placed.has(key) || seen.has(key)) return;
    seen.add(key);
    const sep = key.indexOf(':');
    const kind = key.slice(0, sep);
    const id = key.slice(sep + 1);
    const deps = kind === 'folder' ? [refs.folderParent(id)] : kind === 'entry' ? refs.entryRefs(id) : [];
    for (const dep of deps) {
      const depKey = `${kind}:${dep}`;
      if (dep !== null && inBatch.has(depKey)) visit(depKey, seen);
    }
    placed.add(key);
    out.push(key);
  };
  const rank = (key: string) => {
    const i = KIND_ORDER.indexOf(key.slice(0, key.indexOf(':')));
    return i === -1 ? KIND_ORDER.length : i;
  };
  for (const key of [...keys].sort((a, b) => rank(a) - rank(b))) visit(key, new Set());
  return out;
}
