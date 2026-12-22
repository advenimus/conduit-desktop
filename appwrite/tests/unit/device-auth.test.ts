import { beforeEach, describe, expect, it } from 'vitest';
import { nightly } from '../../src/api/jobs.js';
import { World, u } from './harness.js';
import { affected, ins, sel, upd } from './requests.js';

let w: World;
const ID = '3f1a2b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b';
const ask = { id: ID, user_id: u('ann'), requesting_device_id: 'new-mac', requesting_device_name: 'New Mac', requesting_public_key_b64: 'pk', status: 'pending' };

beforeEach(async () => {
  w = await World.create();
  await w.mkUser('ann', 'team');
});

describe('a new device that asks for the team key', () => {
  it('names its own request', async () => {
    await w.ok('ann', ins('device_auth_requests', ask));
    expect(await w.row('device_auth_requests', { id: ID })).toMatchObject({ id: ID, status: 'pending' });
  });

  it('is seen and answered for ten minutes by the clock of the server, and an answer stays readable', async () => {
    await w.ok('ann', ins('device_auth_requests', ask));
    const seen = () => affected(w, 'ann', sel('device_auth_requests'));
    const answer = (status: string) => affected(w, 'ann', upd('device_auth_requests', { status }, [['id', ID]]));
    w.clock += 10 * 60_000 - 1;
    expect(await seen()).toBe(1);
    w.clock += 1;
    expect([await seen(), await answer('approved')]).toEqual([0, 0]);
    w.clock -= 1;
    expect(await answer('approved')).toBe(1);
    w.clock += 60_000;
    expect(await seen()).toBe(1);
  });

  it('gets its times and its first status from the server, whatever the app sends', async () => {
    await w.ok('ann', ins('device_auth_requests', { ...ask, status: 'approved', created_at: w.ago(-3_600), expires_at: w.ago(-86_400) }));
    expect(await w.row('device_auth_requests', { id: ID })).toMatchObject({
      status: 'pending', created_at: w.nowIso, expires_at: new Date(w.clock + 10 * 60_000).toISOString(),
    });
  });

  it.each(['approved', 'denied'])('is answered once: %s stays', async (first) => {
    await w.ok('ann', ins('device_auth_requests', ask));
    expect(await affected(w, 'ann', upd('device_auth_requests', { status: first, encrypted_private_key_b64: 'k', ephemeral_public_key_b64: 'e' }, [['id', ID]]))).toBe(1);
    for (const values of [{ status: 'approved' }, { status: 'denied' }, { status: 'pending' }, { encrypted_private_key_b64: 'other' }]) {
      expect(await w.err('ann', upd('device_auth_requests', values, [['id', ID]]))).toMatch(/^42501/);
      expect(await affected(w, 'ann', upd('device_auth_requests', values, [['id', ID], ['status', 'pending']]))).toBe(0);
    }
    expect(await w.row('device_auth_requests', { id: ID })).toMatchObject({ status: first, encrypted_private_key_b64: 'k' });
  });

  it('is answered by one of two devices that answer at the same time', async () => {
    await w.ok('ann', ins('device_auth_requests', ask));
    const answer = (key: string) => w.call('ann', upd('device_auth_requests', { status: 'approved', encrypted_private_key_b64: key }, [['id', ID], ['status', 'pending']]));
    const answers = await Promise.all([answer('one'), answer('two')]);
    const taken = answers.map((a) => (a.body.data as unknown[] | null)?.length ?? 0);
    expect(taken.sort()).toEqual([0, 1]);
  });

  it.each([
    [{ status: 'expired' }], [{ status: 'pending' }], [{ encrypted_private_key_b64: 'k' }],
    [{ status: 'approved', requesting_public_key_b64: 'other' }], [{ status: 'approved', requesting_device_name: 'Other' }],
    [{ status: 'approved', expires_at: '2027-01-01T00:00:00.000Z' }], [{ status: 'approved', created_at: '2026-01-01T00:00:00.000Z' }],
  ])('takes nothing but an answer: %j', async (values) => {
    await w.ok('ann', ins('device_auth_requests', ask));
    const before = await w.row('device_auth_requests', { id: ID });
    expect(await w.err('ann', upd('device_auth_requests', values, [['id', ID]]))).toMatch(/^42501/);
    expect(await w.row('device_auth_requests', { id: ID })).toEqual(before);
  });

  it('is deleted by the nightly job a day after it was made', async () => {
    await w.ok('ann', ins('device_auth_requests', ask));
    const night = () => nightly({ store: w.store, files: w.files, directory: w.directory, effects: w.fx, now: () => w.clock });
    w.clock += 86_400_000;
    expect(await night()).toMatchObject({ device_auth_requests: 0 });
    w.clock += 1;
    expect(await night()).toMatchObject({ device_auth_requests: 1 });
    expect(await w.rows('device_auth_requests')).toEqual([]);
  });
});
