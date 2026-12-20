// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signOutReleasingVault } from '../sign-out-flow.js';

afterEach(() => vi.restoreAllMocks());

describe('signOutReleasingVault', () => {
  it('locks every open vault before releasing and signing out, while the session still works', async () => {
    const order: string[] = [];
    await signOutReleasingVault({
      lockEveryVault: async () => void order.push('lock'),
      releaseVault: async () => void order.push('release'),
      signOut: async () => void order.push('sign-out'),
    });
    expect(order).toEqual(['lock', 'release', 'sign-out']);
  });

  it('releases the vault lease before Supabase signs out', async () => {
    const order: string[] = [];
    await signOutReleasingVault({
      lockEveryVault: async () => undefined,
      releaseVault: async () => {
        order.push('release');
      },
      signOut: async () => {
        order.push('sign-out');
      },
    });
    expect(order).toEqual(['release', 'sign-out']);
  });

  it('waits for a slow release before signing out', async () => {
    let finishRelease: () => void = () => undefined;
    const signOut = vi.fn(async () => undefined);
    const done = signOutReleasingVault({
      lockEveryVault: async () => undefined,
      releaseVault: () => new Promise<void>((resolve) => (finishRelease = resolve)),
      signOut,
    });
    await Promise.resolve();
    expect(signOut).not.toHaveBeenCalled();
    finishRelease();
    await done;
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('still signs out when the release fails', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const signOut = vi.fn(async () => undefined);
    await signOutReleasingVault({ lockEveryVault: async () => undefined, releaseVault: () => Promise.reject(new TypeError('offline')), signOut });
    await signOutReleasingVault({ lockEveryVault: async () => undefined, releaseVault: () => Promise.reject('offline'), signOut });
    expect(signOut).toHaveBeenCalledTimes(2);
    const message = '[vault-session] release before sign-out failed; the lease expires on its own';
    expect(errors.mock.calls).toEqual([[message, { name: 'TypeError' }], [message, { name: 'Error' }]]);
    errors.mockRestore();
  });

  it('forgets saved automatic unlocks after signing out', async () => {
    const order: string[] = [];
    await signOutReleasingVault({
      lockEveryVault: async () => undefined,
      releaseVault: async () => undefined,
      signOut: async () => {
        order.push('sign-out');
      },
      forgetSavedUnlocks: () => {
        order.push('forget');
      },
    });
    expect(order).toEqual(['sign-out', 'forget']);
  });

  it('a failed forget is logged and never blocks sign-out', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(
      signOutReleasingVault({
        lockEveryVault: async () => undefined,
        releaseVault: async () => undefined,
        signOut: async () => undefined,
        forgetSavedUnlocks: () => {
          throw new RangeError('fs');
        },
      }),
    ).resolves.toBeUndefined();
    await signOutReleasingVault({
      lockEveryVault: async () => undefined,
      releaseVault: async () => undefined,
      signOut: async () => undefined,
      forgetSavedUnlocks: () => {
        throw 'fs';
      },
    });
    const message = '[auto-unlock] forgetting saved unlocks at sign-out failed';
    expect(errors.mock.calls).toEqual([[message, { name: 'RangeError' }], [message, { name: 'Error' }]]);
    errors.mockRestore();
  });

  it('passes a sign-out failure on to the caller', async () => {
    await expect(
      signOutReleasingVault({ lockEveryVault: async () => undefined, releaseVault: async () => undefined, signOut: () => Promise.reject(new Error('no network')) }),
    ).rejects.toThrow('no network');
  });

  it('needs no saved-unlock step and logs nothing without one', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await signOutReleasingVault({ lockEveryVault: async () => undefined, releaseVault: async () => undefined, signOut: async () => undefined });
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('ends trust of every vault after forgetting saved unlocks', async () => {
    const order: string[] = [];
    await signOutReleasingVault({
      lockEveryVault: async () => undefined,
      releaseVault: async () => undefined,
      signOut: async () => void order.push('sign-out'),
      forgetSavedUnlocks: () => void order.push('forget'),
      endTrust: async () => void order.push('end trust'),
    });
    expect(order).toEqual(['sign-out', 'forget', 'end trust']);
  });

  it('ends trust even when signing out fails, and still passes the failure on', async () => {
    const order: string[] = [];
    await expect(
      signOutReleasingVault({
        lockEveryVault: async () => undefined,
        releaseVault: async () => undefined,
        signOut: () => Promise.reject(new Error('no network')),
        endTrust: async () => void order.push('end trust'),
      }),
    ).rejects.toThrow('no network');
    expect(order).toEqual(['end trust']);
  });

  it('a failed trust ending is logged and never blocks sign-out', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(
      signOutReleasingVault({
        lockEveryVault: async () => undefined,
        releaseVault: async () => undefined,
        signOut: async () => undefined,
        endTrust: () => Promise.reject(new RangeError('fs')),
      }),
    ).resolves.toBeUndefined();
    await signOutReleasingVault({
      lockEveryVault: async () => undefined,
      releaseVault: async () => undefined,
      signOut: async () => undefined,
      endTrust: () => Promise.reject('fs'),
    });
    const message = '[trust] ending trust at sign-out failed';
    expect(errors.mock.calls).toEqual([[message, { name: 'RangeError' }], [message, { name: 'Error' }]]);
    errors.mockRestore();
  });
});
