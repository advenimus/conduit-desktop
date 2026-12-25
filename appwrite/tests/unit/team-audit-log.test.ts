import { describe, expect, it } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { u, World } from './harness.ts';
import { ins } from './requests.ts';

async function auditWorld(): Promise<World> {
  const w = await World.create();
  await w.mkUser('admin', 'team');
  await w.mkUser('member', 'team');
  await w.mkTeam('acme', 'admin');
  await w.mkTeam('other', 'admin');
  await w.addMember('acme', 'admin', 'admin');
  await w.addMember('acme', 'member');
  await w.addMember('other', 'admin', 'admin');
  await w.mkVault('acme', 'av', 'admin');
  await w.mkVault('other', 'ov', 'admin');
  return w;
}

const audit = (who: string, values: Record<string, unknown>): ApiRequest =>
  ins('vault_audit_log', { team_id: u('team:acme'), actor_id: u(who), actor_email: 'admin@plan.test', action: 'entry_update', ...values });

const logged = async (w: World) => w.rows('vault_audit_log', [{ column: 'team_id', op: 'eq', value: u('team:acme') }]);

describe('the team audit log records who really acted', () => {
  it('a member\'s row carries the member\'s own confirmed address, whatever the request says', async () => {
    const w = await auditWorld();
    await w.ok('member', audit('member', { team_vault_id: u('tv:av') }));
    w.unverified.add('member');
    await w.ok('member', audit('member', { action: 'vault_access' }));
    expect((await logged(w)).map((r) => [r.actor_id, r.actor_email])).toEqual([[u('member'), 'member@plan.test'], [u('member'), '']]);
  });

  it('a member\'s row carries the time the server got it, whatever the request says', async () => {
    const w = await auditWorld();
    await w.ok('member', audit('member', { created_at: '2020-01-01T00:00:00.000Z' }));
    expect((await logged(w)).map((r) => r.created_at)).toEqual([w.nowIso]);
  });

  it('the app writes only the actions it logs itself; the rest come from the server', async () => {
    const w = await auditWorld();
    await w.update('teams', { agent_trust_allowed: true }, [{ column: 'id', op: 'eq', value: u('team:acme') }]);
    for (const action of [
      'entry_create', 'entry_update', 'entry_delete', 'entry_view', 'folder_create', 'folder_update', 'folder_delete',
      'member_add', 'member_remove', 'member_role_change', 'vault_create', 'vault_access', 'permission_grant', 'permission_revoke',
      'invitation_accepted', 'invitation_declined', 'vault_trust_granted', 'vault_trust_removed',
    ]) {
      await w.ok('member', audit('member', { action }));
    }
    for (const action of ['vault_delete', 'invitation_sent', 'agent_trust_allowed', 'agent_trust_blocked', 'agent_memory_allowed', 'agent_memory_blocked']) {
      expect(await w.err('member', audit('member', { action }))).toMatch(/^42501/);
    }
    await w.ok('service', audit('admin', { action: 'invitation_sent' }));
  });

  it('a row names a vault only of its own team', async () => {
    const w = await auditWorld();
    expect(await w.err('admin', audit('admin', { team_vault_id: u('tv:ov') }))).toMatch(/^42501/);
    expect(await w.err('admin', audit('admin', { team_vault_id: u('tv:nowhere') }))).toMatch(/^42501/);
    await w.ok('admin', audit('admin', { team_vault_id: u('tv:av') }));
  });
});
