import { describe, expect, it } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { u, World } from './harness.ts';
import { affected, ins, upd } from './requests.ts';

const V = u('tv:v');

async function lockWorld(): Promise<World> {
  const w = await World.create();
  await w.mkUser('a', 'team');
  await w.mkUser('m', 'team');
  await w.mkUser('outsider', 'pro');
  await w.mkTeam('t', 'a');
  await w.addMember('t', 'a', 'admin');
  await w.addMember('t', 'm');
  await w.mkVault('t', 'v', 'a');
  await w.addVaultMember('v', 'a', 'admin');
  await w.addVaultMember('v', 'm', 'viewer');
  return w;
}

const lock = (who: string, expires: string): ApiRequest =>
  ins('vault_locks', { vault_id: V, locked_by: u(who), expires_at: expires, device_id: 'dev', user_email: 'a@plan.test' });

describe('vault locks', () => {
  it('only a member of the vault takes its lock', async () => {
    const w = await lockWorld();
    expect(await w.err('outsider', lock('outsider', w.ago(-60)))).toMatch(/^42501/);
    await w.ok('m', lock('m', w.ago(-60)));
  });

  it('a lock lasts at most five minutes and names the caller\'s own address', async () => {
    const w = await lockWorld();
    await w.ok('m', lock('m', '9999-01-01T00:00:00.000Z'));
    expect(await w.row('vault_locks', { vault_id: V })).toMatchObject({ expires_at: w.ago(-300), user_email: 'm@plan.test' });

    expect(await affected(w, 'm', upd('vault_locks', { expires_at: '9999-01-01T00:00:00.000Z', user_email: 'a@plan.test' }, [['vault_id', V]]))).toBe(1);
    expect(await w.row('vault_locks', { vault_id: V })).toMatchObject({ expires_at: w.ago(-300), user_email: 'm@plan.test' });

    await w.ok('m', upd('vault_locks', { expires_at: w.ago(-60) }, [['vault_id', V]]));
    expect((await w.row('vault_locks', { vault_id: V }))!.expires_at).toBe(w.ago(-60));
  });
});
