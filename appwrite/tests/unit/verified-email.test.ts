import { describe, expect, it } from 'vitest';
import { Ctx } from '../../src/api/context.ts';
import { UnitOfWork } from '../../src/api/uow.ts';
import { userCaller, verifiedEmail } from '../../src/runtime/caller.ts';
import { u, World } from './harness.ts';
import { affected, sel, upd } from './requests.ts';

async function invitedWorld(): Promise<World> {
  const w = await World.create();
  await w.mkUser('admin', 'team');
  await w.mkUser('carol');
  await w.mkTeam('acme', 'admin');
  await w.addMember('acme', 'admin', 'admin');
  await w.insert('team_invitations', { id: u('inv:carol'), team_id: u('team:acme'), email: 'carol@plan.test', invited_by: u('admin') });
  return w;
}

describe('the caller email is the confirmed account address', () => {
  it('an unconfirmed address is no email at all', async () => {
    expect(verifiedEmail({ email: 'carol@plan.test', emailVerification: true })).toBe('carol@plan.test');
    expect(verifiedEmail({ email: 'carol@plan.test', emailVerification: false })).toBeNull();
    expect(verifiedEmail({ email: 'carol@plan.test' })).toBeNull();
    expect(verifiedEmail({ email: '', emailVerification: true })).toBeNull();

    const w = new World();
    const ctx = new Ctx(userCaller(u('carol'), null, async () => ({ email: 'carol@plan.test', emailVerification: false })), new UnitOfWork(w.store), w.directory);
    expect(await ctx.callerEmail()).toBeNull();
  });

  it('an invitation is read and answered only from an account that confirmed its address', async () => {
    const w = await invitedWorld();
    w.unverified.add('carol');
    expect(await w.ok('carol', sel('team_invitations'))).toEqual([]);
    expect(await affected(w, 'carol', upd('team_invitations', { status: 'declined' }, [['id', u('inv:carol')]]))).toBe(0);
    expect((await w.row('team_invitations', { id: u('inv:carol') }))!.status).toBe('pending');

    w.unverified.delete('carol');
    expect(await affected(w, 'carol', sel('team_invitations'))).toBe(1);
    expect(await affected(w, 'carol', upd('team_invitations', { status: 'declined' }, [['id', u('inv:carol')]]))).toBe(1);
  });

  it('a team switch change logs an unconfirmed admin with no address', async () => {
    const w = await invitedWorld();
    w.unverified.add('admin');
    await w.ok('admin', { kind: 'rpc', fn: 'set_team_agent_trust', args: { p_team_id: u('team:acme'), p_allowed: true } });
    const [row] = await w.rows('vault_audit_log', [{ column: 'team_id', op: 'eq', value: u('team:acme') }]);
    expect(row).toMatchObject({ actor_id: u('admin'), actor_email: '' });
  });
});
