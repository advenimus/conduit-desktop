// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decryptFromCloud, packVaultForCloud } from '../cloud-crypto.js';
import { decryptFromLocalBackup, encryptForLocalBackup } from '../local-backup-crypto.js';
import { withPasswordKey } from '../password-key.js';
import { newRecoveryBackup, openRecoveryBackup } from '../recovery-backup.js';

/** The job's result, and whether other work of the app ran before it was done. */
async function whileOthersRun<T>(job: () => T | Promise<T>): Promise<{ result: T; othersRan: boolean }> {
  let othersRan = false;
  setImmediate(() => {
    othersRan = true;
  });
  const result = await job();
  return { result, othersRan };
}

describe('making a key from a password leaves the app free', () => {
  it('for a local backup and its restore', async () => {
    const made = await whileOthersRun(() => encryptForLocalBackup(Buffer.from('vault file'), 'pw'));
    expect(made.othersRan).toBe(true);
    const opened = await whileOthersRun(() => decryptFromLocalBackup(made.result, 'pw'));
    expect(opened).toEqual({ result: Buffer.from('vault file'), othersRan: true });
  });

  it('for a cloud backup and its restore', async () => {
    const made = await whileOthersRun(() => packVaultForCloud(Buffer.from('vault file'), 'pw'));
    expect(made.othersRan).toBe(true);
    const opened = await whileOthersRun(() => decryptFromCloud(made.result, 'pw'));
    expect(opened).toEqual({ result: Buffer.from('vault file'), othersRan: true });
  });

  it('for a recovery backup and opening it', async () => {
    const made = await whileOthersRun(() => newRecoveryBackup(Buffer.from('identity key')));
    expect(made.othersRan).toBe(true);
    const opened = await whileOthersRun(() => openRecoveryBackup(made.result.row, made.result.passphrase));
    expect(opened).toEqual({ result: Buffer.from('identity key'), othersRan: true });
  });
});

describe('the key itself', () => {
  const salt = Buffer.from('salt');
  const wiped = Buffer.alloc(32);

  it('is wiped once it was used', async () => {
    let held: Buffer | null = null;
    const first = await withPasswordKey('pw', salt, (key) => {
      held = key;
      return Buffer.from(key);
    });
    expect(first.equals(wiped)).toBe(false);
    expect(held).toEqual(wiped);
  });

  it('is not for async work, which would go on with a wiped key', async () => {
    // @ts-expect-error an async use is refused by the type
    const used = withPasswordKey('pw', salt, async (key) => {
      await Promise.resolve();
      return Buffer.from(key);
    });
    expect(await used).toEqual(wiped);
  });

  it('is wiped when using it fails', async () => {
    let held: Buffer | null = null;
    const failing = withPasswordKey('pw', salt, (key) => {
      held = key;
      throw new Error('damaged');
    });
    await expect(failing).rejects.toThrow('damaged');
    expect(held).toEqual(wiped);
  });
});
