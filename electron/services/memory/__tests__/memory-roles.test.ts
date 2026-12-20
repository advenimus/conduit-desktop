// @vitest-environment node
// The user's role in each open team vault, as the server lists the vault's members.
import { describe, expect, it } from 'vitest';
import { OpenVaultRegistry } from '../../open-vaults.js';
import { vaultRolesOf } from '../memory-roles.js';

function registry() {
  const open = new OpenVaultRegistry<object>();
  open.open({ id: 'lin-a', kind: 'personal', vault: {} });
  open.open({ id: 'tv-1', kind: 'team', vault: {}, name: 'Acme Ops', teamId: 't1' });
  open.open({ id: 'tv-2', kind: 'team', vault: {}, name: 'Lab', teamId: 't1' });
  return open;
}

const members = (byVault: Record<string, { user_id: string; role: 'admin' | 'editor' | 'viewer' }[]>) => async (id: string) => {
  if (!byVault[id]) throw new Error('offline');
  return byVault[id];
};

describe('the roles Settings, Memory checks', () => {
  it('are the signed-in user\'s role in each open team vault', async () => {
    const roles = await vaultRolesOf(registry(), members({ 'tv-1': [{ user_id: 'me', role: 'editor' }, { user_id: 'you', role: 'admin' }], 'tv-2': [{ user_id: 'me', role: 'viewer' }] }), 'me');
    expect([roles({ id: 'tv-1', kind: 'team' }), roles({ id: 'tv-2', kind: 'team' })]).toEqual(['editor', 'viewer']);
  });

  it('are unknown, so read only, when the server cannot answer, the user is not a member or nobody is signed in', async () => {
    const some = members({ 'tv-1': [{ user_id: 'you', role: 'admin' }] });
    const roles = await vaultRolesOf(registry(), some, 'me');
    expect([roles({ id: 'tv-1', kind: 'team' }), roles({ id: 'tv-2', kind: 'team' }), roles({ id: 'unknown', kind: 'team' })]).toEqual([null, null, null]);
    const signedOut = await vaultRolesOf(registry(), members({ 'tv-1': [{ user_id: 'me', role: 'admin' }] }), null);
    expect(signedOut({ id: 'tv-1', kind: 'team' })).toBeNull();
  });

  it('ask the server about team vaults only, and about none when nobody is signed in', async () => {
    const asked: string[] = [];
    const listMembers = async (id: string) => {
      asked.push(id);
      return [{ user_id: 'me', role: 'admin' as const }];
    };

    const roles = await vaultRolesOf(registry(), listMembers, 'me');
    expect(asked.sort()).toEqual(['tv-1', 'tv-2']);
    expect(roles({ id: 'lin-a', kind: 'personal' })).toBeNull();

    asked.length = 0;
    await vaultRolesOf(registry(), listMembers, null);
    expect(asked).toEqual([]);
  });
});
