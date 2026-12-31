import { describe, expect, it, vi } from 'vitest';
import { pruneGuards, pruneOrphanFiles } from '../../src/runtime/housekeeping.ts';

const now = Date.parse('2026-12-23T10:00:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const always = () => true;

interface Guard { $id: string; $createdAt: string; scope: string; rev: number }
interface Parsed { method: string; attribute?: string; values?: unknown[] }

function fits(row: Guard, { method, attribute, values = [] }: Parsed): boolean {
  if (method === 'and') return (values as Parsed[]).every((q) => fits(row, q));
  if (method === 'or') return (values as Parsed[]).some((q) => fits(row, q));
  const is = row[attribute as keyof Guard];
  const [value] = values as [string | number];
  if (method === 'equal') return values.includes(is);
  if (method === 'lessThan') return is < value;
  if (method === 'lessThanEqual') return is <= value;
  if (method === 'greaterThan') return is > value;
  if (method === 'greaterThanEqual') return is >= value;
  throw new Error(`The fake does not know ${method}`);
}

/** Answers the queries like Appwrite does, and counts the calls because each one costs the nightly run time. */
class Guards {
  rows: Guard[] = [];
  calls = 0;

  /** Revisions 1 to `count` of one scope, evenly spread between the two ages. */
  add(scope: string, count: number, oldestMs: number, newestMs: number): this {
    for (let i = 0; i < count; i++) {
      const age = count === 1 ? newestMs : oldestMs - ((oldestMs - newestMs) * i) / (count - 1);
      this.rows.push({ $id: `${scope}-${i + 1}`, $createdAt: new Date(now - age).toISOString(), scope, rev: i + 1 });
    }
    return this;
  }

  private find(queries: string[]): Guard[] {
    if (queries.some((q) => q.length > 4_096)) throw new Error('Appwrite refuses a query this long');
    const parsed = queries.map((q) => JSON.parse(q) as Parsed);
    const order = parsed.find((q) => q.method === 'orderAsc');
    const found = this.rows.filter((r) => parsed.filter((q) => !['limit', 'select', 'orderAsc'].includes(q.method)).every((q) => fits(r, q)));
    if (order) found.sort((a, b) => (a[order.attribute as keyof Guard] < b[order.attribute as keyof Guard] ? -1 : 1));
    const limit = parsed.find((q) => q.method === 'limit')?.values?.[0] as number | undefined;
    return found.slice(0, limit);
  }

  listRows = async ({ queries }: { queries?: string[] }) => {
    this.calls++;
    if (!queries?.some((q) => q.includes('$createdAt') && q.includes('greaterThan'))) throw new Error('Without a date this reads the whole table');
    return { total: 0, rows: this.find(queries ?? []) };
  };

  deleteRows = async ({ queries }: { queries?: string[] }) => {
    this.calls++;
    if (!queries?.some((q) => q.includes('$createdAt'))) throw new Error('Without a date this reads the whole table');
    const doomed = new Set(this.find(queries));
    this.rows = this.rows.filter((r) => !doomed.has(r));
    return { total: doomed.size, rows: [] };
  };

  of(scope: string): number[] {
    return this.rows.filter((r) => r.scope === scope).map((r) => r.rev).sort((a, b) => a - b);
  }
}

const prune = (guards: Guards, inTime: () => boolean = always) => pruneGuards(guards as never, now, inTime);

describe('old guard rows', () => {
  it('go when they are older than a day, and the latest of a scope stays', async () => {
    const guards = new Guards().add('busy', 48, 47.5 * HOUR, 0.5 * HOUR).add('quiet', 5, 9 * DAY, 3 * DAY).add('new', 3, 5 * HOUR, HOUR);
    expect(await prune(guards)).toEqual({ removed: 27, done: true });
    expect(guards.of('busy'), 'all of the last day, and the one before them').toEqual(Array.from({ length: 25 }, (_, i) => i + 24));
    expect(guards.of('quiet'), 'only the latest').toEqual([5]);
    expect(guards.of('new')).toEqual([1, 2, 3]);
  });

  it('go with the latest too when nobody wrote in the scope for a month', async () => {
    const guards = new Guards().add('idle', 4, 60 * DAY, 31 * DAY).add('single', 1, 0, 31 * DAY).add('kept', 1, 0, 29 * DAY);
    expect(await prune(guards)).toEqual({ removed: 5, done: true });
    expect(guards.rows.map((r) => r.scope)).toEqual(['kept']);
  });

  it('of a busy day go in a few calls, not one call for each row', async () => {
    const guards = new Guards();
    for (let i = 0; i < 25; i++) guards.add(`account-${i}`, 2_400, 2 * DAY - HOUR, 0);
    const before = guards.rows.length;
    const { removed, done } = await prune(guards);
    expect(done).toBe(true);
    expect(removed).toBeGreaterThan(27_000);
    expect(guards.rows.length).toBe(before - removed);
    expect(guards.calls).toBeLessThan(100);
  });

  it('are found behind thousands of scopes that only have a latest row, which cost no calls of their own', async () => {
    const guards = new Guards();
    for (let i = 0; i < 12_000; i++) guards.add(`quiet-${i}`, 1, 0, 20 * DAY - i * 1_000);
    guards.add('busy', 3, 4 * DAY, 2 * DAY);
    expect(await prune(guards)).toEqual({ removed: 2, done: true });
    expect(guards.rows).toHaveLength(12_001);
    expect(guards.calls).toBeLessThan(10);
  });

  it('that are a month old and those of busy scopes go side by side, so neither waits for the other', async () => {
    const guards = new Guards().add('busy', 9_000, 3 * DAY, 2 * DAY);
    for (let i = 0; i < 3_000; i++) guards.add(`idle-${i}`, 1, 0, 40 * DAY + i);
    let left = 3;
    expect(await prune(guards, () => left-- > 0)).toMatchObject({ done: false });
    expect(guards.of('busy').length).toBeLessThan(9_000);
    expect(guards.rows.filter((r) => r.scope.startsWith('idle')).length).toBeLessThan(3_000);
    expect(await prune(guards)).toMatchObject({ done: true });
    expect(guards.rows.map((r) => r.$id)).toEqual(['busy-9000']);
  });

  it('are found when the revisions of a scope are on different pages', async () => {
    const guards = new Guards().add('slow', 2, 25 * DAY, 2 * DAY);
    for (let i = 0; i < 7_000; i++) guards.add(`quiet-${i}`, 1, 0, 20 * DAY - i * 1_000);
    expect(await prune(guards)).toEqual({ removed: 1, done: true });
    expect(guards.of('slow')).toEqual([2]);
  });

  it('wait for the next night when the time is up, and nothing is lost by it', async () => {
    const guards = new Guards().add('a', 13_500, 9 * DAY, 2 * DAY).add('b', 10, 8 * DAY, 2 * DAY);
    let left = 3;
    const first = await prune(guards, () => left-- > 0);
    expect(first.done).toBe(false);
    expect(first.removed).toBeGreaterThan(9_000);
    expect(await prune(guards, () => false), 'no time at all').toEqual({ removed: 0, done: false });
    expect(await prune(guards)).toEqual({ removed: 13_508 - first.removed, done: true });
    expect([guards.of('a'), guards.of('b')]).toEqual([[13_500], [10]]);
  });

  it('keep their longest scopes within one query', async () => {
    const guards = new Guards();
    for (let i = 0; i < 40; i++) guards.add(`${i}:`.padEnd(200, 'x'), 3, 4 * DAY, 2 * DAY);
    expect(await prune(guards)).toEqual({ removed: 80, done: true });
  });
});

describe('files without a row', () => {
  const file = (id: string, ageMs: number) => ({ $id: id, $createdAt: new Date(now - ageMs).toISOString() });
  const setUp = (files: ReturnType<typeof file>[], known: string[]) => {
    const deleted: string[] = [];
    const storage = {
      listFiles: vi.fn(async ({ bucketId, queries }: { bucketId: string; queries: string[] }) => {
        const cursor = queries.map((q) => JSON.parse(q) as Parsed).find((q) => q.method === 'cursorAfter')?.values?.[0];
        const all = bucketId === 'first' ? files.filter((f) => !deleted.includes(f.$id)) : [];
        const at = all.findIndex((f) => f.$id === cursor);
        if (cursor && at < 0) throw new Error('Cursor not found');
        return { files: all.slice(at + 1, at + 101) };
      }),
    };
    const stored = { delete: async (_bucket: string, fileId: string) => void deleted.push(fileId) };
    const run = (inTime: () => boolean = always) => pruneOrphanFiles(storage as never, stored, ['first', 'second'], new Set(known), now, inTime);
    return { deleted, run, storage };
  };

  it('go after an hour, on every page', async () => {
    const files = Array.from({ length: 150 }, (_, i) => file(`f${i}`, 2 * HOUR));
    const { deleted, run } = setUp([...files, file('fresh', HOUR - 60_000)], files.slice(0, 148).map((f) => f.$id));
    expect(await run()).toEqual({ removed: 2, done: true });
    expect(deleted).toEqual(['f148', 'f149']);
  });

  it('go when they are the last of a page, or all of it', async () => {
    const files = Array.from({ length: 330 }, (_, i) => file(`f${i}`, 2 * HOUR));
    const { deleted, run } = setUp(files, files.slice(0, 90).map((f) => f.$id));
    expect(await run()).toEqual({ removed: 240, done: true });
    expect(deleted).toHaveLength(240);
  });

  it('wait for the next night when the time is up', async () => {
    const { deleted, run, storage } = setUp([file('a', DAY), file('b', DAY), file('c', DAY)], []);
    let left = 3;
    expect(await run(() => left-- > 0)).toEqual({ removed: 2, done: false });
    expect(deleted).toEqual(['a', 'b']);
    storage.listFiles.mockClear();
    expect(await run(() => false)).toEqual({ removed: 0, done: false });
    expect(storage.listFiles).not.toHaveBeenCalled();
  });
});
