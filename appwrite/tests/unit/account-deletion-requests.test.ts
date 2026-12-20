import { TablesDB } from 'node-appwrite';
import { describe, expect, it, vi } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { userDeleted } from '../../src/api/jobs.ts';
import main from '../../src/runtime/main.ts';
import { u, World } from './harness.ts';
import { del, ins, sel, upd } from './requests.ts';

const table = 'account_deletion_requests';
const request = (name: string, flags = {}): ApiRequest => ({
  kind: 'query', op: 'upsert', table,
  rows: { user_id: u(name), ...flags },
  onConflict: 'user_id', ignoreDuplicates: true,
});

describe('account deletion requests', () => {
  it('accepts a service execution only with the correct secret and no user session', async () => {
    vi.stubEnv('CONDUIT_API_ENDPOINT', 'https://example.invalid/v1');
    vi.stubEnv('APPWRITE_FUNCTION_PROJECT_ID', 'test-project');
    vi.stubEnv('CONDUIT_SERVICE_SECRET', 'test-service');
    const read = vi.spyOn(TablesDB.prototype, 'listRows').mockResolvedValue({ total: 0, rows: [] });
    const call = (secret: string, uid = '') => main({
      req: {
        headers: { 'x-appwrite-key': 'test-key', 'x-conduit-service': secret, 'x-appwrite-user-id': uid },
        bodyText: JSON.stringify(sel(table, [['user_id', u('ann')]])),
      },
      res: { json: (body, status) => ({ body, status }) },
      log: vi.fn(),
      error: vi.fn(),
    });
    try {
      expect(await call('wrong')).toMatchObject({ status: 403 });
      expect(await call('test-service', u('ann'))).toMatchObject({ status: 403 });
      expect(read).not.toHaveBeenCalled();
      expect(await call('test-service')).toMatchObject({ status: 200, body: { data: [] } });
      expect(read).toHaveBeenCalledWith(expect.objectContaining({ tableId: table }));
    } finally {
      read.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('stores one durable request per user for the website service and retains its original timestamp and flags', async () => {
    const w = await World.create();
    const id = await w.mkUser('ann');
    const created = w.nowIso;
    await w.ok('service', request('ann', { review_team: true }));
    w.clock += 60_000;
    await w.ok('service', request('ann', { review_billing: true }));
    expect(await w.ok('service', sel(table, [['user_id', id]]))).toEqual([
      { user_id: id, created_at: created, review_team: true, review_billing: false },
    ]);
    expect(await w.err('service', ins(table, { user_id: id }))).toMatch(/^23505/);
    expect(await w.row('user_profiles', { id })).not.toBeNull();
  });

  it('accepts only the four schema fields and checks that the account exists', async () => {
    const w = await World.create();
    expect(await w.err('service', request('missing'))).toMatch(/^23503/);
    const id = await w.mkUser('ann');
    expect(await w.err('service', request('ann', { email: 'ann@example.com' }))).toMatch(/^PGRST204/);
    await w.ok('service', request('ann'));
    expect(await w.rows(table)).toEqual([{ user_id: id, created_at: w.nowIso, review_team: false, review_billing: false }]);
  });

  it.each(['ann', 'bob', 'anon'])('denies %s all operations, even a duplicate check on an existing request', async (who) => {
    const w = await World.create();
    const id = await w.mkUser('ann');
    await w.mkUser('bob');
    await w.ok('service', request('ann'));
    for (const query of [request('ann'), request('bob'), ins(table, { user_id: id }), sel(table), upd(table, { review_team: true }, []), del(table, [])]) {
      expect(await w.err(who, query)).toMatch(/^42501/);
    }
    expect(await w.rows(table)).toEqual([{ user_id: id, created_at: w.nowIso, review_team: false, review_billing: false }]);
  });

  it('removes only the deleted account’s request when Appwrite reports the user deleted', async () => {
    const w = await World.create();
    const ann = await w.mkUser('ann');
    const bob = await w.mkUser('bob');
    await w.ok('service', request('ann', { review_team: true }));
    await w.ok('service', request('bob', { review_billing: true }));
    w.users.delete(ann);
    await userDeleted({ store: w.store, directory: w.directory, files: w.files, effects: w.fx }, ann);
    expect(await w.rows(table)).toEqual([{ user_id: bob, created_at: w.nowIso, review_team: false, review_billing: true }]);
  });
});
