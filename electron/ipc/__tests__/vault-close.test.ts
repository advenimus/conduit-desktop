// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (event: unknown, args?: unknown) => Promise<unknown> | unknown;
const handlers = new Map<string, Handler>();
const shown: string[] = [];
const calls: string[] = [];
const open = new Map<string, { kind: 'personal' | 'team' }>();
let recent: string[] = [];

vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, fn: Handler) => handlers.set(c, fn) },
  shell: { showItemInFolder: (p: string) => shown.push(p) },
}));
vi.mock('../vault-locks.js', () => ({
  lockOneVault: async (_s: unknown, id: string) => {
    calls.push(`lock:${id}`);
    return true;
  },
}));
vi.mock('../startup-vault.js', () => ({
  stopOpeningAtStart: (item: { kind: string; path?: string; teamVaultId?: string }) => calls.push(`startup:${item.path ?? item.teamVaultId}`),
}));
vi.mock('../settings.js', () => ({
  readSettings: () => ({ recent_vaults: recent }),
  forgetLastTeamVault: (id: string) => calls.push(`last-team:${id}`),
  hideTeamVault: (id: string) => {
    calls.push(`hide:${id}`);
    return [id];
  },
  removeRecentVaultFromSettings: async (p: string) => {
    calls.push(`recent:${p}`);
    recent = recent.filter((r) => r !== p);
    return recent;
  },
}));
vi.mock('../vault-trust.js', () => ({
  endTrustOfRemoved: (_s: unknown, left: { kind: string; teamVaultId?: string }) => calls.push(`trust-ends:${left.teamVaultId}`),
}));
vi.mock('../../services/state.js', () => ({
  AppState: {
    getInstance: () => ({
      openVaults: { get: (id: string) => open.get(id) ?? null },
      appSync: { heldVaults: () => [{ lineageId: 'L1', path: '/v/Work.conduit' }] },
    }),
  },
}));

const { registerVaultCloseHandlers } = await import('../vault-close.js');
const call = (channel: string, args?: unknown) => handlers.get(channel)!(null, args);

beforeAll(() => registerVaultCloseHandlers());
beforeEach(() => {
  calls.length = 0;
  shown.length = 0;
  recent = ['/v/Work.conduit', '/v/Home.conduit'];
  open.clear();
  open.set('L1', { kind: 'personal' });
  open.set('tv-1', { kind: 'team' });
});

describe('vault_close', () => {
  it('locks the vault it names with the same flow as Lock, then stops it opening at start', async () => {
    expect(await call('vault_close', { vaultId: 'L1' })).toBe(true);
    expect(calls).toEqual(['lock:L1', 'startup:/v/Work.conduit']);
  });

  it('closes a team vault by its id and forgets it as the last team vault', async () => {
    await call('vault_close', { vaultId: 'tv-1' });
    expect(calls).toEqual(['lock:tv-1', 'startup:tv-1', 'last-team:tv-1']);
  });

  it('needs a vault id; it never falls back to the vault in front', async () => {
    await expect(call('vault_close', {})).rejects.toThrow('Choose an open vault.');
    expect(calls).toEqual([]);
  });
});

describe('vault_remove_from_list and vault_reveal_file', () => {
  it('removes an open personal vault after closing it', async () => {
    expect(await call('vault_remove_from_list', { vaultId: 'L1', path: '/v/Work.conduit' })).toEqual({ recentVaults: ['/v/Home.conduit'], hiddenTeamVaults: null });
    expect(calls).toEqual(['lock:L1', 'startup:/v/Work.conduit', 'recent:/v/Work.conduit']);
  });

  it('ends a team vault\'s trust before hiding it', async () => {
    await call('vault_remove_from_list', { vaultId: 'tv-1', teamVaultId: 'tv-1' });
    expect(calls.slice(-2)).toEqual(['trust-ends:tv-1', 'hide:tv-1']);
  });

  it('shows only a file Conduit lists or holds', async () => {
    await call('vault_reveal_file', { path: '/v/Home.conduit' });
    await call('vault_reveal_file', { path: '/v/Work.conduit' });
    await expect(call('vault_reveal_file', { path: '/v/Other.conduit' })).rejects.toThrow('does not know');
    expect(shown).toEqual(['/v/Home.conduit', '/v/Work.conduit']);
  });
});
