// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accountEnded, lockForSignOut, watchAccountEnd } from '../sign-out-lock.js';

afterEach(() => vi.restoreAllMocks());

describe('accountEnded', () => {
  it.each([
    ['signed in, then signed out', 'a', null, true],
    ['signed in, then another account', 'a', 'b', true],
    ['signed out, then signed in', null, 'a', false],
    ['signed out throughout (local mode)', null, null, false],
    ['the same account refreshed', 'a', 'a', false],
  ])('%s', (_what, before, after, ended) => {
    expect(accountEnded(before, after)).toBe(ended);
  });
});

function fakeWindow(destroyed = false) {
  return { isDestroyed: () => destroyed, webContents: { send: vi.fn() } };
}

describe('lockForSignOut', () => {
  it('locks every vault and tells the window it locked', async () => {
    const win = fakeWindow();
    const lockEveryVault = vi.fn(async () => true);
    await lockForSignOut({ lockEveryVault, getMainWindow: () => win });
    expect(lockEveryVault).toHaveBeenCalledWith('other');
    expect(win.webContents.send).toHaveBeenCalledWith('vault-locked-by-system', { reason: 'signed-out' });
  });

  it('tells the window nothing when no vault was open', async () => {
    const win = fakeWindow();
    await lockForSignOut({ lockEveryVault: async () => false, getMainWindow: () => win });
    expect(win.webContents.send).not.toHaveBeenCalled();
  });

  it('needs no window, and skips a closed one', async () => {
    await expect(lockForSignOut({ lockEveryVault: async () => true, getMainWindow: () => null })).resolves.toBeUndefined();
    const closed = fakeWindow(true);
    await lockForSignOut({ lockEveryVault: async () => true, getMainWindow: () => closed });
    expect(closed.webContents.send).not.toHaveBeenCalled();
  });

  it('logs a failed lock without the error text and never throws', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const win = fakeWindow();
    await expect(
      lockForSignOut({ lockEveryVault: () => Promise.reject(new TypeError('secret detail')), getMainWindow: () => win }),
    ).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalledWith('[vault] locking the vaults at sign-out failed', { name: 'TypeError' });
    expect(win.webContents.send).not.toHaveBeenCalled();
  });

  it('logs a thrown non-error as Error', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await lockForSignOut({ lockEveryVault: () => Promise.reject('text'), getMainWindow: () => null });
    expect(errors).toHaveBeenCalledWith('[vault] locking the vaults at sign-out failed', { name: 'Error' });
  });
});

function fakeAuth(first: string | null) {
  let user: { id: string } | null = first === null ? null : { id: first };
  const listeners: (() => void)[] = [];
  return {
    getAuthState: () => ({ user }),
    onStateChange: (cb: () => void) => void listeners.push(cb),
    become(id: string | null) {
      user = id === null ? null : { id };
      for (const cb of listeners) cb();
    },
  };
}

describe('watchAccountEnd', () => {
  it('runs on sign-out and on another account, with the account that follows', () => {
    const auth = fakeAuth('a');
    const ended = vi.fn(async () => undefined);
    watchAccountEnd(auth, ended);
    auth.become('a');
    expect(ended).not.toHaveBeenCalled();
    auth.become(null);
    expect(ended).toHaveBeenLastCalledWith(null);
    auth.become(null);
    auth.become('b');
    expect(ended).toHaveBeenCalledTimes(1);
    auth.become('c');
    expect(ended).toHaveBeenLastCalledWith('c');
    expect(ended).toHaveBeenCalledTimes(2);
  });

  it('never runs while signed out (local mode)', () => {
    const auth = fakeAuth(null);
    const ended = vi.fn(async () => undefined);
    watchAccountEnd(auth, ended);
    auth.become(null);
    expect(ended).not.toHaveBeenCalled();
  });

  it('logs a failed run without the error text', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const auth = fakeAuth('a');
    watchAccountEnd(auth, () => Promise.reject(new RangeError('detail')));
    auth.become(null);
    await new Promise((r) => setTimeout(r, 0));
    expect(errors).toHaveBeenCalledWith('[vault] locking the vaults when the account ended failed', { name: 'RangeError' });
  });
});
