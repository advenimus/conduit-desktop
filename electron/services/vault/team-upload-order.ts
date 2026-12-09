// The order a batch of team changes goes up in: the server refuses a row that points at a folder,
// parent entry or linked credential it does not have yet, so whatever a row points at goes first.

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
