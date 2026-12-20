// @vitest-environment node
/** A password being set must meet the minimum length; unlocking accepts any length. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from './sync-fakes.js';

type Handler = (event: unknown, args?: unknown) => Promise<unknown>;
const handlers = new Map<string, Handler>();
const opened: { password: string; source: string }[] = [];
const changed: { current: string; next: string }[] = [];

vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, fn: Handler) => handlers.set(channel, fn) } }));
vi.mock('../settings.js', () => ({ readSettings: () => ({}), writeSettings: () => undefined, updateRecentVaults: () => undefined }));
vi.mock('../vault-wiring.js', () => ({ completePersonalUnlock: () => undefined, wireBackupServices: () => undefined }));
vi.mock('../vault-events.js', () => ({ emitPersonalUnlocked: () => undefined }));
vi.mock('../biometric-lineage.js', () => ({ resolveBiometricKeys: async () => null, restoreBiometricAfterPasswordChange: async () => undefined }));
vi.mock('../vault-trust.js', () => ({ endTrustBy: async () => undefined }));
vi.mock('../auto-unlock-lifecycle.js', () => ({ resealAfterPasswordChange: async () => undefined, savedUnlockAt: () => null }));
vi.mock('../startup-vault.js', () => ({ lifecycleDeps: () => ({}) }));
vi.mock('../../services/memory/memory-key-change.js', () => ({ resealMemoriesAround: async (_v: unknown, run: () => Promise<void>) => run() }));
vi.mock('../personal-target.js', () => ({
  NOT_PERSONAL_MESSAGE: 'not personal',
  unlockedPersonalTarget: () => ({ lineageId: 'L1', path: '/vaults/Work.conduit', vault: { setOnMutation: () => undefined } }),
}));

const fakeState = {
  appSync: {
    openPersonalVault: async (req: { password: string; source: string }) => {
      opened.push({ password: req.password, source: req.source });
      return { lineageId: 'L1', shared: false, engine: true };
    },
    isEngineManaged: () => true,
    changePassword: async (_id: string, current: string, next: string) => void changed.push({ current, next }),
  },
  backupSlotOf: () => ({ currentMasterPassword: null }),
  stopBackupsOf: () => undefined,
};

const { registerPersonalUnlockHandlers } = await import('../vault-unlock.js');
const { registerVaultManageHandlers } = await import('../vault-manage.js');

const call = (channel: string, args?: unknown) => handlers.get(channel)!(null, args);
const SHORT = 'a'.repeat(7);
const LONG = 'a'.repeat(8);

beforeEach(() => {
  silenceConsole();
  handlers.clear();
  opened.length = 0;
  changed.length = 0;
  registerPersonalUnlockHandlers(fakeState as never);
  registerVaultManageHandlers(fakeState as never);
});

describe('master password length', () => {
  it.each(['vault_create', 'vault_initialize'])('%s refuses a short password and creates nothing', async (channel) => {
    await expect(call(channel, { filePath: '/vaults/New.conduit', masterPassword: SHORT })).rejects.toThrow('at least 8 characters');
    expect(opened).toEqual([]);
  });

  it.each(['vault_create', 'vault_initialize'])('%s accepts a password of the minimum length', async (channel) => {
    await call(channel, { filePath: '/vaults/New.conduit', masterPassword: LONG });
    expect(opened).toEqual([{ password: LONG, source: channel }]);
  });

  it('vault_change_password refuses a short new password and changes nothing', async () => {
    await expect(call('vault_change_password', { vaultId: 'L1', currentPassword: 'x', newPassword: SHORT })).rejects.toThrow('at least 8 characters');
    expect(changed).toEqual([]);
  });

  it('vault_change_password accepts a new password of the minimum length', async () => {
    await call('vault_change_password', { vaultId: 'L1', currentPassword: 'x', newPassword: LONG });
    expect(changed).toEqual([{ current: 'x', next: LONG }]);
  });

  it('an unlock accepts a password shorter than the minimum', async () => {
    await call('vault_unlock', { filePath: '/vaults/Old.conduit', masterPassword: SHORT });
    expect(opened).toEqual([{ password: SHORT, source: 'vault_unlock' }]);
  });
});
