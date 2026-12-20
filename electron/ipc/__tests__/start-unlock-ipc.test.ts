// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from './sync-fakes.js';

type Handler = (event: unknown, args?: unknown) => Promise<unknown> | unknown;
const handlers = new Map<string, Handler>();
const entries = new Map<string, string>();
const prompts: string[][] = [];
const opens: { path: string; source: string }[] = [];
const removedEntries: string[] = [];
let openError: Error | null = null;

vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, fn: Handler) => handlers.set(channel, fn) } }));
vi.mock('../../services/vault/biometric.js', () => ({
  getBiometricService: () => ({
    isEnabledForVault: (key: string) => entries.has(key),
    retrievePasswords: async (keys: string[]) => {
      prompts.push(keys);
      return new Map(keys.flatMap((k) => (entries.has(k) ? [[k, entries.get(k)!] as const] : [])));
    },
  }),
  vaultLineageToKey: (l: string) => `key:${l}`,
}));
vi.mock('../vault-trust.js', () => ({
  trustedVaults: () => [
    { vaultId: 'lin-home', kind: 'personal', path: '/v/Home.conduit', grantedAt: 1 },
    { vaultId: 'lin-old', kind: 'personal', path: '/v/Old.conduit', grantedAt: 1 },
  ],
}));
vi.mock('node:fs', () => ({ default: { existsSync: () => true } }));
vi.mock('../biometric-lineage.js', () => ({ removeBiometricForPath: async (_s: unknown, p: string) => removedEntries.push(p) }));
vi.mock('../vault-lock-flow.js', () => ({ lockPersonalVaultOf: async () => true }));
const unlocked = new Set<string>();
vi.mock('../vault-unlock.js', () => ({
  openPersonalAndFinish: async (_s: unknown, req: { path: string; source: string }, onRefused: (err: unknown) => Promise<void>) => {
    opens.push({ path: req.path, source: req.source });
    if (openError) {
      await onRefused(openError);
      throw openError;
    }
    const lineage = req.path === '/v/Home.conduit' ? 'lin-home' : 'lin-old';
    unlocked.add(lineage);
    return { lineageId: lineage };
  },
}));
const fakeState = {
  appSync: {
    lineageForPath: async (p: string) => (p === '/v/Home.conduit' ? 'lin-home' : 'lin-old'),
    heldVaults: () => [...unlocked].map((lineageId) => ({ lineageId, vault: { isUnlocked: () => true } })),
  },
};
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => fakeState } }));

const { changedElsewhereError } = await import('../../services/vault-session/open-errors.js');
const { registerStartUnlockHandlers } = await import('../start-unlock.js');

beforeEach(() => {
  silenceConsole();
  handlers.clear();
  entries.clear();
  prompts.length = 0;
  opens.length = 0;
  removedEntries.length = 0;
  unlocked.clear();
  openError = null;
  entries.set('key:lin-home', 'home-pw');
  registerStartUnlockHandlers();
});

const call = (channel: string, args?: unknown) => handlers.get(channel)!(null, args);

describe('start unlock in main', () => {
  it("lists the trusted vaults, with Touch ID only where the vault's own entry exists", async () => {
    expect(await call('start_unlock_begin')).toEqual([
      { vaultId: 'lin-home', name: 'Home', path: '/v/Home.conduit', touchId: true, open: false },
      { vaultId: 'lin-old', name: 'Old', path: '/v/Old.conduit', touchId: false, open: false },
    ]);
  });

  it('Touch ID opens a vault as a Touch ID unlock, from its own entry', async () => {
    await call('start_unlock_begin');
    const reply = (await call('start_unlock_touch_id')) as { results: unknown[]; vaults: { open: boolean }[] };
    expect(prompts).toEqual([['key:lin-home']]);
    expect(opens).toEqual([{ path: '/v/Home.conduit', source: 'biometric_unlock' }]);
    expect(reply.results).toEqual([{ vaultId: 'lin-home', opened: true, error: null }]);
    expect(reply.vaults.map((v) => v.open)).toEqual([true, false]);
  });

  it('a password opens a vault as a password unlock', async () => {
    await call('start_unlock_begin');
    await call('start_unlock_password', { vaultId: 'lin-old', password: 'old-pw' });
    expect(opens).toEqual([{ path: '/v/Old.conduit', source: 'vault_unlock' }]);
  });

  it('a Touch ID entry superseded by a password change elsewhere is removed', async () => {
    openError = changedElsewhereError({ changedByDeviceName: 'MacBook', changedMs: 1, needsPreviousPassword: false, deleteBiometric: true });
    await call('start_unlock_begin');
    await call('start_unlock_touch_id');
    expect(removedEntries).toEqual(['/v/Home.conduit']);
  });

  it('after the prompt ends, nothing opens through it', async () => {
    await call('start_unlock_begin');
    await call('start_unlock_end');
    await expect(call('start_unlock_password', { vaultId: 'lin-old', password: 'old-pw' })).rejects.toThrow();
    expect(opens).toEqual([]);
  });
});
