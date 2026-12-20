import type { ApiRequest } from '../../src/api/handler.ts';
import type { World } from './harness.ts';

type Where = [string, unknown][];
const eqs = (filters: Where) => filters.map(([column, value]) => ({ column, op: 'eq' as const, value }));

export const ins = (table: string, rows: Record<string, unknown> | Record<string, unknown>[]): ApiRequest => ({ kind: 'query', op: 'insert', table, rows });
export const upd = (table: string, values: Record<string, unknown>, filters: Where): ApiRequest => ({
  kind: 'query', op: 'update', table, values, filters: eqs(filters), returning: true,
});
export const del = (table: string, filters: Where): ApiRequest => ({ kind: 'query', op: 'delete', table, filters: eqs(filters), returning: true });
export const sel = (table: string, filters: Where = []): ApiRequest => ({ kind: 'query', op: 'select', table, filters: eqs(filters) });

/** Rows a write or read returned. */
export const affected = async (w: World, who: string, req: ApiRequest): Promise<number> => ((await w.ok(who, req)) as unknown[]).length;
