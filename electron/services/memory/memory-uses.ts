/**
 * How often each memory was used, kept on this computer only (spec M4.3): memory ids with a count
 * and the time of the last use, never text. Counts never enter a vault, so they cause no sync
 * traffic or conflicts and a team viewer needs no write access. A memory saved on another device
 * starts with no uses here. The counts only order memories; a file that cannot be read or written
 * costs that order, never a chat or a save.
 */

import fs from 'node:fs';
import path from 'node:path';
import { DIR_MODE, writeAtomic } from '../secure-store/sealed-lines.js';

export interface MemoryUse {
  readonly count: number;
  /** When it was last used. */
  readonly at: string;
}

export interface MemoryUses {
  of(id: string): MemoryUse | null;
  /** One use for each id, once even when it is named twice. */
  record(ids: readonly string[], at: string): void;
  /** Merged memories: `into` takes the uses of `from` and one use of its own for the merge. */
  merge(into: string, from: readonly string[], at: string): void;
  drop(ids: readonly string[]): void;
}

const FILE_VERSION = 1;
const LOG = '[memory]';

function parse(text: string): Map<string, MemoryUse> {
  const uses = new Map<string, MemoryUse>();
  try {
    const raw = JSON.parse(text) as { v?: unknown; uses?: unknown };
    if (raw.v !== FILE_VERSION || typeof raw.uses !== 'object' || raw.uses === null) return uses;
    for (const [id, value] of Object.entries(raw.uses)) {
      const { n, at } = (value ?? {}) as { n?: unknown; at?: unknown };
      if (Number.isInteger(n) && (n as number) > 0 && typeof at === 'string') uses.set(id, { count: n as number, at });
    }
  } catch (err) {
    console.warn(`${LOG} could not parse memory uses; starting empty`, { name: err instanceof Error ? err.name : 'Error' });
    uses.clear();
  }
  return uses;
}

const serialize = (uses: ReadonlyMap<string, MemoryUse>): string =>
  JSON.stringify({ v: FILE_VERSION, uses: Object.fromEntries([...uses].map(([id, u]) => [id, { n: u.count, at: u.at }])) });

function counting(load: () => Map<string, MemoryUse>, save: (uses: ReadonlyMap<string, MemoryUse>) => void): MemoryUses {
  let uses: Map<string, MemoryUse> | null = null;
  const current = () => (uses ??= load());
  const bump = (map: Map<string, MemoryUse>, id: string, by: number, at: string) => map.set(id, { count: (map.get(id)?.count ?? 0) + by, at });
  return {
    of: (id) => current().get(id) ?? null,
    record(ids, at) {
      if (ids.length === 0) return;
      for (const id of new Set(ids)) bump(current(), id, 1, at);
      save(current());
    },
    merge(into, from, at) {
      const map = current();
      const carried = [...new Set(from)].filter((id) => id !== into).reduce((sum, id) => sum + (map.get(id)?.count ?? 0), 0);
      bump(map, into, 1 + carried, at);
      for (const id of from) if (id !== into) map.delete(id);
      save(map);
    },
    drop(ids) {
      const map = current();
      const had = ids.filter((id) => map.delete(id));
      if (had.length > 0) save(map);
    },
  };
}

/** Uses held in memory only, for tests and for a computer with nowhere to keep them. */
export function inMemoryUses(): MemoryUses {
  return counting(() => new Map(), () => undefined);
}

/** Uses kept in one file beside the saved chats. */
export function fileMemoryUses(file: () => string): MemoryUses {
  return counting(
    () => {
      try {
        return parse(fs.readFileSync(file(), 'utf8'));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`${LOG} could not read memory uses`, { name: err instanceof Error ? err.name : 'Error' });
        return new Map();
      }
    },
    (uses) => {
      try {
        fs.mkdirSync(path.dirname(file()), { recursive: true, mode: DIR_MODE });
        writeAtomic(file(), serialize(uses));
      } catch (err) {
        console.warn(`${LOG} could not save memory uses`, { name: err instanceof Error ? err.name : 'Error' });
      }
    },
  );
}
