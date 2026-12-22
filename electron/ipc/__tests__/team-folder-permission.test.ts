// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { FakeKeysDb } from '../../services/vault/__tests__/team-keys-fake-db.js';

const env = vi.hoisted(() => ({ db: null as unknown, audited: [] as string[] }));
const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
  app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' },
}));
vi.mock('../../services/audit.js', () => ({ logAudit: (_state: unknown, entry: { action: string }) => void env.audited.push(entry.action) }));
vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ authService: { getDb: () => (env.db as FakeKeysDb).db() }, teamVaultManager: { onIdentityNotice: () => undefined } }) },
}));

const { registerTeamVaultHandlers } = await import('../team-vault.js');
registerTeamVaultHandlers();
const remove = () => handlers.get('team_vault_remove_folder_permission')!(null, { vaultId: 'v', folderId: 'f', userId: 'u' });

beforeEach(() => {
  env.db = new FakeKeysDb();
  env.audited = [];
});

it('a folder permission counts as removed only when the server removed it', async () => {
  (env.db as FakeKeysDb).add('vault_folder_permissions', { vault_id: 'v', folder_id: 'f', user_id: 'u', role: 'viewer' });
  await expect(remove()).resolves.toEqual({ success: true });
  expect(env.audited).toEqual(['permission_revoke']);
  await expect(remove()).rejects.toThrow('No permission was removed.');
  expect(env.audited).toEqual(['permission_revoke']);
});
