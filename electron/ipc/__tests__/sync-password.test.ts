// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from './sync-fakes.js';

const bio = vi.hoisted(() => ({ enabled: new Set<string>(), storePassword: vi.fn(async () => {}), removePassword: vi.fn() }));

vi.mock('../vault.js', () => ({ wireBackupServices: vi.fn() }));
vi.mock('../../services/vault/biometric.js', () => ({
  vaultLineageToKey: (id: string) => `lineage:${id}`,
  vaultPathToKey: (p: string) => `path:${p}`,
  moveKey: vi.fn(),
  getBiometricService: () => ({ isEnabledForVault: (k: string) => bio.enabled.has(k), storePassword: bio.storePassword, removePassword: bio.removePassword }),
}));

const { wireBackupServices } = await import('../vault.js');
const { applyVaultPasswordChange } = await import('../sync-password.js');

function fakeState(previous: string | null, chatUnlocked: boolean) {
  const chatStore = { isUnlocked: () => chatUnlocked, exists: () => true, changePassword: vi.fn(), unlock: vi.fn() };
  const work = { name: 'work' };
  const home = { name: 'home' };
  const slots = new Map<unknown, { currentMasterPassword: string | null }>([
    [work, { currentMasterPassword: previous }],
    [home, { currentMasterPassword: 'home-pw' }],
  ]);
  return {
    work,
    home,
    slots,
    chatStore,
    chatStoreVault: work as unknown,
    backupSlotOf: (v: unknown) => slots.get(v)!,
    openVaults: { get: () => ({ kind: 'personal' }) },
    appSync: {
      lineageForPath: async () => 'L1',
      heldVaults: () => [
        { lineageId: 'L1', vault: work, path: '/vaults/Work.conduit' },
        { lineageId: 'L2', vault: home, path: '/vaults/Home.conduit' },
      ],
    },
  };
}

const workTarget = (state: ReturnType<typeof fakeState>) => ({ lineageId: 'L1', vault: state.work, path: '/vaults/Work.conduit' });

beforeEach(() => {
  vi.clearAllMocks();
  silenceConsole();
  bio.enabled.clear();
});

describe('app follow-up after a sync password change', () => {
  it('rekeys the chat store, rewires backups and updates the biometric entry', async () => {
    bio.enabled.add('lineage:L1');
    const state = fakeState('old', true);
    await applyVaultPasswordChange(state as never, 'L1', 'new');
    expect(state.chatStore.changePassword).toHaveBeenCalledWith('old', 'new');
    expect(state.slots.get(state.work)!.currentMasterPassword).toBe('new');
    expect(state.slots.get(state.home)!.currentMasterPassword).toBe('home-pw');
    expect(wireBackupServices).toHaveBeenCalledWith(state, workTarget(state), 'new');
    expect(bio.storePassword).toHaveBeenCalledTimes(1);
    expect(bio.storePassword).toHaveBeenCalledWith('lineage:L1', 'new');
  });

  it('moves a legacy path-keyed entry to the lineage key, like vault_change_password', async () => {
    bio.enabled.add('lineage:L1');
    bio.enabled.add('path:/vaults/Work.conduit');
    await applyVaultPasswordChange(fakeState('old', true) as never, 'L1', 'new');
    expect(bio.storePassword).toHaveBeenCalledTimes(1);
    expect(bio.storePassword).toHaveBeenCalledWith('lineage:L1', 'new');
    expect(bio.removePassword).toHaveBeenCalledWith('path:/vaults/Work.conduit');
  });

  it('does nothing when the password did not change', async () => {
    const state = fakeState('same', true);
    await applyVaultPasswordChange(state as never, 'L1', 'same');
    expect(wireBackupServices).not.toHaveBeenCalled();
  });

  it('keeps going when the chat store refuses', async () => {
    const state = fakeState('old', true);
    state.chatStore.changePassword.mockImplementation(() => {
      throw new Error('Current password is incorrect for chat database');
    });
    await applyVaultPasswordChange(state as never, 'L1', 'new');
    expect(wireBackupServices).toHaveBeenCalledWith(state, workTarget(state), 'new');
  });

  it('leaves the chat store alone when it follows another vault', async () => {
    const state = fakeState('old', true);
    state.chatStoreVault = state.home;
    await applyVaultPasswordChange(state as never, 'L1', 'new');
    expect(state.chatStore.changePassword).not.toHaveBeenCalled();
    expect(state.slots.get(state.work)!.currentMasterPassword).toBe('new');
  });
});
