// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../team-crypto.js', () => ({ getOrCreateDeviceId: () => 'device-1' }));

const { VaultLockService } = await import('../vault-lock.js');

const HEARTBEAT_MS = 30_000;

/** The vault_locks calls the service makes: insert always succeeds; updates and deletes are recorded by vault. */
function fakeDb() {
  const beats: string[] = [];
  const deleted: string[] = [];
  const db = {
    from: () => ({
      insert: async () => ({ error: null }),
      update: () => {
        const filter = { vault: '' };
        const chain = {
          eq: (col: string, value: string) => {
            if (col === 'vault_id') filter.vault = value;
            return chain;
          },
          then: (resolve: (v: unknown) => void) => {
            beats.push(filter.vault);
            resolve({ error: null });
          },
        };
        return chain;
      },
      delete: () => {
        const filter = { vault: '' };
        const chain = {
          eq: (col: string, value: string) => {
            if (col === 'vault_id') filter.vault = value;
            return chain;
          },
          then: (resolve: (v: unknown) => void) => {
            deleted.push(filter.vault);
            resolve({ error: null });
          },
        };
        return chain;
      },
    }),
  };
  return { db, beats, deleted };
}

function service() {
  const fake = fakeDb();
  const auth = {
    getDb: () => fake.db,
    getAuthState: () => ({ isAuthenticated: true, user: { id: 'user-1', email: 'u@example.test' } }),
  };
  return { svc: new VaultLockService(auth as never), ...fake };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('cloud locks on team vaults, one per vault', () => {
  it('holding two team vault locks keeps both alive', async () => {
    const { svc, beats } = service();
    await svc.acquireCloudLock('tv-1');
    await svc.acquireCloudLock('tv-2');
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
    expect(beats.sort()).toEqual(['tv-1', 'tv-2']);
  });

  it('releasing one vault\'s lock leaves the other vault\'s lock alive', async () => {
    const { svc, beats, deleted } = service();
    await svc.acquireCloudLock('tv-1');
    await svc.acquireCloudLock('tv-2');
    await svc.releaseCloudLock('tv-1');
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
    expect(deleted).toEqual(['tv-1']);
    expect(beats).toEqual(['tv-2']);
    expect(svc.holds('tv-1')).toBe(false);
    expect(svc.holds('tv-2')).toBe(true);
  });

  it('cleanup at quit stops every heartbeat', async () => {
    const { svc, beats } = service();
    await svc.acquireCloudLock('tv-1');
    await svc.acquireCloudLock('tv-2');
    svc.cleanup();
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
    expect(beats).toEqual([]);
    expect(svc.holds('tv-1')).toBe(false);
  });
});
