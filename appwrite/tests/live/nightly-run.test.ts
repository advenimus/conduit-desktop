import { ExecutionMethod, Functions, Query, type Runtime, TablesDB } from 'node-appwrite';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { DATABASE_ID, GUARDS_TABLE } from '../../src/schema/tables.ts';
import { pruneGuards } from '../../src/runtime/housekeeping.ts';
import { adminClient } from './env.ts';

const DAY = 86_400_000;
const table = { databaseId: DATABASE_ID, tableId: GUARDS_TABLE };
const db = new TablesDB(adminClient());
const functions = new Functions(adminClient());
const scope = (name: string) => `test-${run}:${name}`;
const run = randomUUID().slice(0, 8);

/** Appwrite sets the age of a row itself unless the key gives it. */
async function add(name: string, revs: number, oldestMs: number, newestMs: number): Promise<void> {
  const rows = Array.from({ length: revs }, (_, i) => ({
    $id: randomUUID(), scope: scope(name), rev: i + 1,
    $createdAt: new Date(Date.now() - oldestMs + ((oldestMs - newestMs) * i) / Math.max(1, revs - 1)).toISOString(),
  }));
  for (let i = 0; i < rows.length; i += 100) await db.createRows({ ...table, rows: rows.slice(i, i + 100) });
}

const left = async (name: string) =>
  (await db.listRows({ ...table, queries: [Query.equal('scope', [scope(name)]), Query.orderAsc('rev'), Query.limit(5_000)] })).rows.map((r) => (r as unknown as { rev: number }).rev);

async function setSchedule(schedule: string): Promise<string> {
  const api = await functions.get({ functionId: 'api' });
  await functions.update({ ...api, functionId: api.$id, runtime: api.runtime as Runtime, scopes: api.scopes as never[], schedule });
  return api.schedule;
}

const scheduledSince = async (start: string) =>
  (await functions.listExecutions({ functionId: 'api', queries: [Query.equal('trigger', ['schedule']), Query.greaterThan('$createdAt', start), Query.orderAsc('$createdAt')] })).executions;

afterAll(async () => {
  await db.deleteRows({ ...table, queries: [Query.startsWith('scope', `test-${run}:`)] });
});

describe('the daily run on a real Appwrite', () => {
  it('deletes old guards by the thousand, and keeps the last day and the latest of a scope', async () => {
    await add('busy', 2_300, 2 * DAY, 0);
    await add('quiet', 40, 9 * DAY, 3 * DAY);
    await add('idle', 3, 60 * DAY, 31 * DAY);
    const { done } = await pruneGuards(db, Date.now(), () => true);
    expect(done).toBe(true);
    const busy = await left('busy');
    expect(busy.length).toBeGreaterThan(1_100);
    expect(busy.length).toBeLessThan(1_200);
    expect(busy, 'without a gap').toEqual(Array.from({ length: busy.length }, (_, i) => 2_300 - busy.length + 1 + i));
    expect(busy.at(-1)).toBe(2_300);
    expect(await left('quiet')).toEqual([40]);
    expect(await left('idle')).toEqual([]);
  }, 60_000);

  it('does not start for any other scheduled run', async () => {
    await add('other', 3, 5 * DAY, 2 * DAY);
    // Appwrite takes whole minutes only, and at least one from now.
    const start = new Date(Math.ceil((Date.now() + 65_000) / 60_000) * 60_000).toISOString();
    const { $id } = await functions.createExecution({ functionId: 'api', async: true, method: ExecutionMethod.POST, scheduledAt: start });
    const state = () => functions.getExecution({ functionId: 'api', executionId: $id });
    await expect.poll(async () => (await state()).status, { timeout: 170_000, interval: 3_000 }).toBe('completed');
    const done = await state();
    expect([done.trigger, done.responseStatusCode]).toEqual(['schedule', 403]);
    expect(await left('other')).toEqual([1, 2, 3]);
  }, 190_000);

  it('finishes in the function itself, on its own schedule', async () => {
    await add('function', 1_500, 5 * DAY, 2 * DAY);
    const start = new Date().toISOString();
    const usual = await setSchedule('* * * * *');
    try {
      await expect.poll(async () => (await scheduledSince(start))[0]?.status, { timeout: 170_000, interval: 3_000 }).toBe('completed');
    } finally {
      await setSchedule(usual);
    }
    const [done] = await scheduledSince(start);
    expect(done!.responseStatusCode).toBe(200);
    expect(await left('function')).toEqual([1_500]);
    expect(done!.logs).toContain('"event":"nightly"');
  }, 190_000);
});
