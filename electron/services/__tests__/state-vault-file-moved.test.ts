// @vitest-environment node
/** A vault file the sync engine followed to a new place keeps its list place, startup choice and trust. */
import { describe, expect, it, vi } from 'vitest';
import type { ConduitVault } from '../vault/vault.js';
import type { AppSettings } from '../../ipc/settings.js';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' }, BrowserWindow: class {} }));

let stored: Partial<AppSettings> = {};
vi.mock('../../ipc/settings.js', async (original) => ({
  ...(await original<object>()),
  readSettings: () => stored,
  writeSettings: (next: Partial<AppSettings>) => void (stored = next),
}));

const { AppState } = await import('../state.js');

const FROM = '/Drive/Work.conduit';
const TO = '/Drive/Moved/Work.conduit';

describe('the sync engine moved an open vault file', () => {
  it('recent vaults, the startup vault and the trust record all name the new file', () => {
    stored = {
      recent_vaults: [FROM],
      last_vault_path: FROM,
      startup_vault: { kind: 'personal', path: FROM, lineageId: 'lineage-W' },
      trusted_vaults: [{ vaultId: 'lineage-W', kind: 'personal', path: FROM, grantedAt: 1, accountId: null, usedAt: null }],
    };
    const state = AppState.getInstance();
    const vault = { rebindSharedPath: vi.fn() } as unknown as ConduitVault;
    (state as unknown as { followSharedFile(c: { from: string; to: string }, v: ConduitVault): void }).followSharedFile({ from: FROM, to: TO }, vault);
    expect(stored.recent_vaults).toEqual([TO]);
    expect(stored.last_vault_path).toBe(TO);
    expect(stored.startup_vault).toEqual({ kind: 'personal', path: TO, lineageId: 'lineage-W' });
    expect(stored.trusted_vaults?.map((r) => r.path)).toEqual([TO]);
  });
});
