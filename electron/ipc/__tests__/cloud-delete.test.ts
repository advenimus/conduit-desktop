// @vitest-environment node
// Deleting a vault's cloud copy turns its cloud backup off before it waits for anything, so a lock
// meanwhile cannot leave the backup on; a delete that fails turns it on again.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (event: unknown, args: unknown) => Promise<unknown>>());
const app = vi.hoisted(() => ({ state: null as unknown }));
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, handler: never) => void handlers.set(channel, handler) } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => app.state } }));
vi.mock('../settings.js', () => ({ readSettings: () => ({}) }));
vi.mock('../vault.js', () => ({ rebuildMutationCallback: vi.fn() }));
vi.mock('../backup-restore-app.js', () => ({ backupSnapshot: () => null }));
vi.mock('../backup-restore.js', () => ({ RESTORE_GENERIC_MESSAGE: 'x' }));

const { registerCloudSyncHandlers } = await import('../cloud-sync.js');

function setup() {
  let unlocked = true;
  let backupOn = true;
  let enabled = true;
  let finish = { done: () => {}, fail: (_err: Error) => {} };
  const vault = {
    isUnlocked: () => unlocked,
    getVaultId: () => 'v1',
    setCloudSyncEnabled: (on: boolean) => {
      if (!unlocked) throw new Error('locked');
      backupOn = on;
    },
  };
  const cloudSync = {
    getState: () => ({ enabled }),
    disable: () => void (enabled = false),
    configure: vi.fn(() => void (enabled = true)),
    notifyMutation: vi.fn(),
    deleteCloudVault: vi.fn(() => new Promise<void>((resolve, reject) => (finish = { done: resolve, fail: reject }))),
  };
  const slot = { cloudSync, currentMasterPassword: 'pw' };
  app.state = {
    openVaults: { get: () => ({ kind: 'personal' }) },
    appSync: { heldVaults: () => [{ lineageId: 'l1', vault, path: '/v/Work.conduit' }] },
    backupSlotOf: () => slot,
    authService: { getAuthState: () => ({ user: { id: 'u1' } }) },
  };
  registerCloudSyncHandlers();
  return {
    remove: () => handlers.get('cloud_vault_delete')!(null, { vaultId: 'l1' }),
    lock: () => void (unlocked = false),
    done: () => finish.done(),
    fail: () => finish.fail(new Error('no network')),
    backup: () => ({ inVault: backupOn, running: enabled }),
    cloudSync,
  };
}

beforeEach(() => handlers.clear());

describe('deleting the cloud copy of a vault', () => {
  it('has the backup off while it waits, so a lock meanwhile leaves it off', async () => {
    const app = setup();
    const removing = app.remove();
    expect(app.backup()).toEqual({ inVault: false, running: false });
    app.lock();
    app.done();
    await removing;
    expect(app.backup()).toEqual({ inVault: false, running: false });
  });

  it('turns the backup on again when the delete fails, sends what changed meanwhile, and says so', async () => {
    const app = setup();
    const removing = app.remove();
    app.fail();
    await expect(removing).rejects.toThrow('no network');
    expect(app.backup()).toEqual({ inVault: true, running: true });
    expect(app.cloudSync.configure).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', vaultId: 'v1', vaultPath: '/v/Work.conduit', masterPassword: 'pw' }));
    expect(app.cloudSync.notifyMutation).toHaveBeenCalledTimes(1);
  });

  it('says so when it fails after the vault locked, and leaves the backup off', async () => {
    const app = setup();
    const removing = app.remove();
    app.lock();
    app.fail();
    await expect(removing).rejects.toThrow('no network');
    expect(app.cloudSync.configure).not.toHaveBeenCalled();
  });
});
