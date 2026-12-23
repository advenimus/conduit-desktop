import { Query, type Storage, type TablesDB } from 'node-appwrite';
import { inBatches } from '../api/batches.ts';
import type { Deps } from '../api/handler.ts';
import { jobsInto, nightly } from '../api/jobs.ts';
import type { FileStore } from '../api/storage.ts';
import { BUCKETS, DATABASE_ID, GUARDS_TABLE, tableSpec } from '../schema/tables.ts';
import { checkDeletionQueue } from './operations.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The function has 30 seconds for all of its work, and the last step of each job can still be running at its limit. */
const GUARDS_UNTIL_MS = 10_000;
const FILES_UNTIL_MS = 24_000;

/** Appwrite deletes this many rows in one transaction. */
const ROWS_AT_ONCE = 1_000;
const ROWS_READ_AT_ONCE = 5_000;
/** One query may have 4,096 characters, and a scope 200. */
const SCOPES_IN_ONE_CALL = 10;
const FILES_AT_ONCE = 100;

interface Guard {
  $createdAt: string;
  scope: string;
  rev: number;
}

export interface Pruned {
  removed: number;
  /** False when the time was up first. The next night goes on with the rest. */
  done: boolean;
}

/**
 * Old guard revisions are only needed while a writer might still race on them, and a month-old scope is idle.
 * Every query has a range of dates, because MongoDB does not use the index on the scope and would read the whole table.
 */
export async function pruneGuards(db: Pick<TablesDB, 'listRows' | 'deleteRows'>, now: number, inTime: () => boolean): Promise<Pruned> {
  const table = { databaseId: DATABASE_ID, tableId: GUARDS_TABLE };
  const monthAgo = new Date(now - 30 * DAY).toISOString();
  const dayAgo = new Date(now - DAY).toISOString();
  let removed = 0;
  const remove = async (queries: string[]): Promise<number> => {
    const { total } = await db.deleteRows({ ...table, queries });
    removed += total;
    return total;
  };

  const idle = async (): Promise<boolean> => {
    while (inTime()) {
      if ((await remove([Query.lessThan('$createdAt', monthAgo), Query.limit(ROWS_AT_ONCE)])) < ROWS_AT_ONCE) return true;
    }
    return false;
  };

  const replaced = async (): Promise<boolean> => {
    const highest = new Map<string, number>();
    let from = Query.greaterThanEqual('$createdAt', monthAgo);
    while (inTime()) {
      const { rows } = await db.listRows({
        ...table, total: false,
        queries: [Query.select(['$createdAt', 'scope', 'rev']), from, Query.lessThan('$createdAt', dayAgo), Query.orderAsc('$createdAt'), Query.limit(ROWS_READ_AT_ONCE)],
      });
      const page = rows as unknown as Guard[];
      const behind = new Set<string>();
      for (const { scope, rev } of page) {
        const known = highest.get(scope);
        if (known !== undefined && known !== rev) behind.add(scope);
        highest.set(scope, Math.max(known ?? 0, rev));
      }
      const last = page[page.length - 1]?.$createdAt;
      if (last && behind.size > 0) {
        const range = [Query.greaterThanEqual('$createdAt', monthAgo), Query.lessThanEqual('$createdAt', last)];
        const older = [...behind].map((scope) => Query.and([Query.equal('scope', [scope]), Query.lessThan('rev', highest.get(scope)!)]));
        const groups = Array.from({ length: Math.ceil(older.length / SCOPES_IN_ONE_CALL) }, (_, i) => older.slice(i * SCOPES_IN_ONE_CALL, (i + 1) * SCOPES_IN_ONE_CALL));
        await inBatches(groups, async (group) => void (await remove([...range, group.length > 1 ? Query.or(group) : group[0]!])));
      }
      if (!last || page.length < ROWS_READ_AT_ONCE) return true;
      from = Query.greaterThan('$createdAt', last);
    }
    return false;
  };

  const done = await Promise.all([idle(), replaced()]);
  return { removed, done: done.every(Boolean) };
}

/** Bytes whose upload never committed (a lost race or a crash between the two steps). */
export async function pruneOrphanFiles(
  storage: Pick<Storage, 'listFiles'>, files: Pick<FileStore, 'delete'>, bucketIds: readonly string[], known: ReadonlySet<string>, now: number, inTime: () => boolean,
): Promise<Pruned> {
  let removed = 0;
  for (const bucketId of bucketIds) {
    let cursor: string | undefined;
    for (;;) {
      if (!inTime()) return { removed, done: false };
      const { files: page } = await storage.listFiles({ bucketId, queries: [Query.limit(FILES_AT_ONCE), ...(cursor ? [Query.cursorAfter(cursor)] : [])] });
      for (const f of page) {
        if (known.has(f.$id) || Date.parse(f.$createdAt) >= now - HOUR) {
          // Appwrite goes on only after a file that still exists.
          cursor = f.$id;
          continue;
        }
        if (!inTime()) return { removed, done: false };
        await files.delete(bucketId, f.$id);
        removed++;
      }
      if (page.length < FILES_AT_ONCE) break;
    }
  }
  return { removed, done: true };
}

/** All work of the daily schedule. The guards go first, because every other write of the night looks one up. */
export async function nightlyRun(
  deps: Deps, db: Pick<TablesDB, 'listRows' | 'deleteRows'>, storage: Pick<Storage, 'listFiles'>,
  { log, warn }: { log: (event: Record<string, string | number>) => void; warn: Parameters<typeof checkDeletionQueue>[2] },
): Promise<Record<string, number>> {
  const clock = deps.now ?? Date.now;
  const now = clock();
  const before = (ms: number) => () => clock() - now < ms;
  const counts: Record<string, number> = { pending_deletions: await checkDeletionQueue(deps.store, now, warn) };
  const job = jobsInto(counts);
  await job('clean-up of old guards', async () => {
    const { removed, done } = await pruneGuards(db, now, before(GUARDS_UNTIL_MS));
    return { guards: removed, guards_done: Number(done) };
  });
  await nightly(deps, now, counts);
  await job('clean-up of files without a row', async () => {
    const known = new Set((await deps.store.list(tableSpec('cloud_files'), [])).map((r) => r.file_id as string));
    const { removed, done } = await pruneOrphanFiles(storage, deps.files, BUCKETS.map((b) => b.id), known, now, before(FILES_UNTIL_MS));
    return { orphan_files: removed, orphan_files_done: Number(done) };
  });
  // Not console: the runtime gives its lines to whichever request started last, and Appwrite keeps no answer of a scheduled run.
  log({ event: 'nightly', ms: clock() - now, ...counts });
  return counts;
}
