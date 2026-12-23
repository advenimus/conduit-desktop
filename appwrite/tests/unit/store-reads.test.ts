import { describe, expect, it, vi } from 'vitest';
import { AppwriteStore } from '../../src/api/store.js';
import { tableSpec } from '../../src/schema/tables.js';

/** An Appwrite whose getRow answers from its row cache, written before the last change of the row. */
function appwrite(rows: Record<string, unknown>[]) {
  const listRows = vi.fn(async (_req: { tableId: string; queries: string[] }) => ({ rows }));
  const getRow = vi.fn(async () => ({ $id: 't1', name: 'Before', agent_trust_allowed: false }));
  return { listRows, store: new AppwriteStore({ listRows, getRow } as never) };
}

describe('AppwriteStore.get', () => {
  it('answers with the row as the database has it now', async () => {
    const { store, listRows } = appwrite([{ $id: 't1', name: 'Now', agent_trust_allowed: true }]);
    expect(await store.get(tableSpec('teams'), 't1')).toMatchObject({ id: 't1', name: 'Now', agent_trust_allowed: true });
    const [{ tableId, queries }] = listRows.mock.calls[0]!;
    expect(tableId).toBe('teams');
    expect(queries.map((q) => JSON.parse(q))).toContainEqual({ method: 'equal', attribute: '$id', values: ['t1'] });
  });

  it('answers null for a row that is not there', async () => {
    expect(await appwrite([]).store.get(tableSpec('teams'), 't1')).toBeNull();
  });
});
