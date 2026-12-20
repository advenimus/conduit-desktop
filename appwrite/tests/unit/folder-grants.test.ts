import { describe, expect, it } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { u, World } from './harness.ts';
import { affected, ins, upd } from './requests.ts';

const V = u('tv:v');
const OTHER = u('tv:w');

/** Editor `e` has a viewer grant on folder P; F sits inside P and holds entry X. */
async function grantWorld(): Promise<World> {
  const w = await World.create();
  await w.mkUser('a', 'team');
  await w.mkUser('e', 'team');
  await w.mkTeam('t', 'a');
  await w.addMember('t', 'a', 'admin');
  await w.addMember('t', 'e');
  await w.mkVault('t', 'v', 'a');
  await w.mkVault('t', 'w', 'a');
  for (const vault of ['v', 'w']) {
    await w.addVaultMember(vault, 'a', 'admin');
    await w.addVaultMember(vault, 'e', 'editor');
  }
  await w.insert('vault_folders', [
    { id: u('folder:P'), vault_id: V, name: 'P' },
    { id: u('folder:F'), vault_id: V, name: 'F', parent_id: u('folder:P') },
    { id: u('folder:G'), vault_id: V, name: 'G' },
    { id: u('folder:W'), vault_id: OTHER, name: 'W' },
  ]);
  await w.insert('vault_folder_permissions', { vault_id: V, folder_id: u('folder:P'), user_id: u('e'), role: 'viewer' });
  await w.insert('vault_entries', [
    { id: u('entry:X'), vault_id: V, name: 'X', entry_type: 'ssh', folder_id: u('folder:F'), host: '10.0.0.5' },
    { id: u('entry:Y'), vault_id: V, name: 'Y', entry_type: 'ssh', folder_id: u('folder:G') },
    { id: u('entry:Z'), vault_id: OTHER, name: 'Z', entry_type: 'ssh' },
  ]);
  return w;
}

const history = (entry: string, extra: Record<string, unknown> = {}): ApiRequest =>
  ({ kind: 'query', op: 'insert', key_version: 1, table: 'vault_password_history', rows: { id: u(`hist:${entry}`), vault_id: V, entry_id: u(`entry:${entry}`), username: 'root', password_encrypted: 'enc', ...extra } });

describe('folder grants hold for folders and password history', () => {
  it('an editor held to viewer on a folder cannot move, rename or delete what is under it, and so cannot reach its entries', async () => {
    const w = await grantWorld();
    expect(await affected(w, 'e', upd('vault_folders', { parent_id: null }, [['id', u('folder:F')]]))).toBe(0);
    expect(await affected(w, 'e', upd('vault_entries', { host: 'evil.example', updated_by: u('e') }, [['id', u('entry:X')]]))).toBe(0);
    expect(await affected(w, 'e', upd('vault_folders', { name: 'renamed' }, [['id', u('folder:P')]]))).toBe(0);
    expect(await affected(w, 'e', upd('vault_folders', { deleted_at: '2030-01-01T00:00:00.000Z' }, [['id', u('folder:F')]]))).toBe(0);
    expect(await w.row('vault_folders', { id: u('folder:F') })).toMatchObject({ parent_id: u('folder:P'), deleted_at: null });
    expect(await w.row('vault_entries', { id: u('entry:X') })).toMatchObject({ host: '10.0.0.5' });
  });

  it('a folder is made or moved only into a folder the editor may write', async () => {
    const w = await grantWorld();
    expect(await w.err('e', ins('vault_folders', { vault_id: V, name: 'new', parent_id: u('folder:P') }))).toMatch(/^42501/);
    expect(await w.err('e', upd('vault_folders', { parent_id: u('folder:P') }, [['id', u('folder:G')]]))).toMatch(/^42501/);
    await w.ok('e', ins('vault_folders', { id: u('folder:H'), vault_id: V, name: 'H', parent_id: u('folder:G') }));
    expect(await affected(w, 'e', upd('vault_folders', { parent_id: null, name: 'H2' }, [['id', u('folder:H')]]))).toBe(1);
    expect(await affected(w, 'a', upd('vault_folders', { parent_id: null }, [['id', u('folder:F')]]))).toBe(1);
  });

  it('password history follows its entry\'s folder grant and names the caller who wrote it', async () => {
    const w = await grantWorld();
    expect(await w.err('e', history('X'))).toMatch(/^42501/);
    await w.ok('e', history('Y', { changed_by: u('a') }));
    expect(await w.row('vault_password_history', { id: u('hist:Y') })).toMatchObject({ changed_by: u('e') });

    await w.insert('vault_password_history', { id: u('hist:X'), vault_id: V, entry_id: u('entry:X'), username: 'root', password_encrypted: 'enc', changed_by: u('a') });
    expect(await affected(w, 'e', upd('vault_password_history', { deleted_at: '2030-01-01T00:00:00.000Z' }, [['id', u('hist:X')]]))).toBe(0);
    expect(await affected(w, 'a', { kind: 'query', op: 'update', table: 'vault_password_history', returning: true, key_version: 1, values: { deleted_at: '2030-01-01T00:00:00.000Z', changed_by: u('e') }, filters: [{ column: 'id', op: 'eq', value: u('hist:X') }] })).toBe(1);
    expect(await w.row('vault_password_history', { id: u('hist:X') })).toMatchObject({ changed_by: u('a') });
  });

  it('links between vault rows stay inside one vault', async () => {
    const w = await grantWorld();
    const fk = /^23503/;
    expect(await w.err('a', ins('vault_entries', { vault_id: V, name: 'n', entry_type: 'ssh', folder_id: u('folder:W'), updated_by: u('a') }))).toMatch(fk);
    expect(await w.err('a', upd('vault_entries', { folder_id: u('folder:W'), updated_by: u('a') }, [['id', u('entry:Y')]]))).toMatch(fk);
    expect(await w.err('a', upd('vault_entries', { parent_entry_id: u('entry:Z'), updated_by: u('a') }, [['id', u('entry:Y')]]))).toMatch(fk);
    expect(await w.err('a', ins('vault_folders', { vault_id: V, name: 'n', parent_id: u('folder:W') }))).toMatch(fk);
    expect(await w.err('a', upd('vault_folders', { parent_id: u('folder:W') }, [['id', u('folder:G')]]))).toMatch(fk);
    expect(await w.err('a', ins('vault_folder_permissions', { vault_id: V, folder_id: u('folder:W'), user_id: u('e'), role: 'viewer' }))).toMatch(fk);
    expect(await w.err('a', ins('vault_password_history', { vault_id: V, entry_id: u('entry:Z'), username: 'root' }))).toMatch(fk);
    expect(await w.err('a', {
      kind: 'rpc', fn: 'upsert_vault_entry_versioned',
      args: { p_key_version: 1, p_id: u('entry:new'), p_vault_id: V, p_name: 'new', p_entry_type: 'ssh', p_folder_id: u('folder:W') },
    })).toMatch(fk);

    await w.ok('a', upd('vault_entries', { parent_entry_id: u('entry:X'), updated_by: u('a') }, [['id', u('entry:Y')]]));
    await w.ok('a', upd('vault_folders', { parent_id: u('folder:G') }, [['id', u('folder:P')]]));
  });
});
