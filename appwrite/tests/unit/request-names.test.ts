import { describe, expect, it } from 'vitest';
import { World } from './harness.ts';

// Names a request carries (function, column, relation) resolve only to what the api defines,
// never to properties every JavaScript object inherits.
const INHERITED = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', '__defineGetter__'];

describe('names in a request resolve only to what the api defines', () => {
  it('refuses a function name that is not one of the api functions', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    for (const fn of INHERITED) {
      const r = await w.call('ann', { kind: 'rpc', fn, args: {} });
      expect(r.status, fn).toBe(404);
      expect(r.body.error?.code, fn).toBe('PGRST202');
      expect(r.body.data, fn).toBeNull();
    }
  });

  it('refuses an inherited name as a column in a filter, an order, a select or an upsert target', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    for (const name of INHERITED) {
      const filter = await w.call('ann', { kind: 'query', op: 'select', table: 'tiers', filters: [{ column: name, op: 'eq', value: 'x' }] });
      expect(filter.body.error?.code, name).toBe('42703');
      const order = await w.call('ann', { kind: 'query', op: 'select', table: 'tiers', order: [{ column: name }] });
      expect(order.body.error?.code, name).toBe('42703');
      const select = await w.call('ann', { kind: 'query', op: 'select', table: 'tiers', select: name });
      expect(select.body.error?.code, name).toBe('42703');
      const upsert = await w.call('ann', { kind: 'query', op: 'upsert', table: 'feedback_submissions', rows: {}, onConflict: name });
      expect(upsert.body.error?.code, name).toBe('42703');
    }
  });

  it('refuses an inherited name as an embedded relation', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    for (const name of INHERITED) {
      const r = await w.call('ann', { kind: 'query', op: 'select', table: 'user_profiles', select: `*, ${name}(*)` });
      expect(r.body.error?.code, name).toBe('PGRST200');
    }
  });

  it('refuses an inherited name as a column of a written row', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    for (const name of ['constructor', 'toString', 'valueOf']) {
      const r = await w.call('ann', { kind: 'query', op: 'update', table: 'user_profiles', values: { [name]: 'x' }, filters: [] });
      expect(r.body.error?.code, name).toBe('PGRST204');
    }
  });
});
