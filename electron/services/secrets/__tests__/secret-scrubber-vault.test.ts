// @vitest-environment node
// The scrubber over real vault files: it reads the entries again only when they changed, and the
// very next text after any change hides the new value.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryLogger } from '../../sync/__tests__/host-fakes.js';
import { makeDevice, newVaultSeed, open } from '../../sync/__tests__/replica-fixtures.js';
import { createVaultWorkingCopyHost } from '../../sync/host-electron-vault.js';
import { createNodeTimers } from '../../sync/host-node.js';
import { encrypt } from '../../vault/crypto.js';
import { ConduitVault, VaultLockedError } from '../../vault/vault.js';
import { SecretScrubber } from '../secret-scrubber.js';

const HIDDEN = '[credential: Router]';
const newValue = (): string => randomBytes(12).toString('hex');

let dir: string;
let vault: ConduitVault;
let scrubber: SecretScrubber;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-scrubber-'));
  vault = new ConduitVault(path.join(dir, 'v.conduit'));
  vault.initializeWithKey(randomBytes(32));
  scrubber = new SecretScrubber();
});

afterEach(() => {
  vi.useRealTimers();
  vault.lock();
  fs.rmSync(dir, { recursive: true, force: true });
});

const addRouter = (password: string): string => vault.createEntry({ name: 'Router', entry_type: 'credential', password }).id;

/** Another program changes the entry's password in the vault's file, and closes the file. */
function writtenByAnother(id: string, key: Buffer): string {
  const other = new ConduitVault(vault.getFilePath());
  other.unlockWithKey(key);
  const password = newValue();
  other.updateEntry(id, { password });
  other.lock();
  return password;
}

describe('reading the vault for the secret check', () => {
  it('reads the entries once for two texts in a row', () => {
    const value = newValue();
    addRouter(value);
    const list = vi.spyOn(vault, 'listEntries');
    expect(scrubber.scrub(vault, `first ${value}`)).toBe(`first ${HIDDEN}`);
    expect(scrubber.scrub(vault, `second ${value}`)).toBe(`second ${HIDDEN}`);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('keeps what it read before a transaction that changed nothing', () => {
    addRouter(newValue());
    scrubber.scrub(vault, 'before');
    const list = vi.spyOn(vault, 'listEntries');
    vault.getDatabase().runInTransaction(() => scrubber.scrub(vault, 'inside'));
    expect(list).toHaveBeenCalledTimes(1);
    scrubber.scrub(vault, 'after');
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('still hides the value after a transaction that changed nothing', () => {
    const value = newValue();
    addRouter(value);
    scrubber.scrub(vault, 'before');
    vault.getDatabase().runInTransaction(() => scrubber.scrub(vault, 'inside'));
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
  });
});

describe('the very next text after the vault changed', () => {
  /** Checks a text first, so the values are kept from before the change. */
  const checkFirst = (): void => {
    scrubber.scrub(vault, 'before the change');
  };

  it('hides an added value', () => {
    addRouter(newValue());
    checkFirst();
    const added = newValue();
    vault.createEntry({ name: 'Switch', entry_type: 'ssh', password: added });
    expect(scrubber.scrub(vault, added)).toBe('[password: Switch]');
  });

  it('hides a changed value', () => {
    const id = addRouter(newValue());
    checkFirst();
    const changed = newValue();
    vault.updateEntry(id, { password: changed });
    expect(scrubber.scrub(vault, changed)).toBe(HIDDEN);
  });

  it('leaves a deleted value as it is', () => {
    const value = newValue();
    const id = addRouter(value);
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
    vault.deleteEntry(id);
    expect(scrubber.scrub(vault, value)).toBe(value);
  });

  it('hides the second of two values set in the same millisecond', () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-21T10:00:00.000Z') });
    const id = addRouter(newValue());
    vault.updateEntry(id, { password: newValue() });
    checkFirst();
    const second = newValue();
    vault.updateEntry(id, { password: second });
    expect(scrubber.scrub(vault, second)).toBe(HIDDEN);
  });

  it('hides a value written through a second connection to the same file', () => {
    const id = addRouter(newValue());
    checkFirst();
    const theirs = writtenByAnother(id, vault.getEncryptionKey());
    expect(scrubber.scrub(vault, theirs)).toBe(HIDDEN);
  });

  it('hides a value another program added while the entries were being read', () => {
    addRouter(newValue());
    const theirs = newValue();
    const listEntries = vault.listEntries.bind(vault);
    vi.spyOn(vault, 'listEntries').mockImplementationOnce(() => {
      const listed = listEntries();
      const other = new ConduitVault(vault.getFilePath());
      other.unlockWithKey(vault.getEncryptionKey());
      other.createEntry({ name: 'Router', entry_type: 'credential', password: theirs });
      other.lock();
      return listed;
    });
    checkFirst();
    expect(scrubber.scrub(vault, theirs)).toBe(HIDDEN);
  });

  // SQLite counts from the start again on each connection, so both openings below look alike to it.
  it('hides a value the file held when it was reloaded', () => {
    const id = addRouter(newValue());
    vault.reloadFromDisk();
    checkFirst();
    const theirs = writtenByAnother(id, vault.getEncryptionKey());
    vault.reloadFromDisk();
    expect(scrubber.scrub(vault, theirs)).toBe(HIDDEN);
  });

  it('hides a value the file held when the vault was unlocked again', () => {
    const key = Buffer.from(vault.getEncryptionKey());
    const id = addRouter(newValue());
    vault.lock();
    vault.unlockWithKey(key);
    checkFirst();
    vault.lock();
    const theirs = writtenByAnother(id, key);
    vault.unlockWithKey(key);
    expect(scrubber.scrub(vault, theirs)).toBe(HIDDEN);
  });

  it('hides a value that only the key set after the check can read', () => {
    vault.lock();
    const key = randomBytes(32);
    vault.openWorkingCopy({ path: path.join(dir, 'w.conduit'), key, journalMode: 'wal', create: true });
    const value = newValue();
    addRouter(value);
    vault.setSyncKey(randomBytes(32));
    checkFirst();
    const list = vi.spyOn(vault, 'listEntries');
    vault.setSyncKey(key);
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('hides a value whose delete was rolled back after a check inside the transaction', () => {
    const value = newValue();
    const id = addRouter(value);
    checkFirst();
    const undone = (): void => vault.getDatabase().runInTransaction(() => {
      vault.getDatabase().deleteEntry(id);
      expect(scrubber.scrub(vault, value)).toBe(value);
      throw new Error('rolled back');
    });
    expect(undone).toThrow('rolled back');
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
  });

  it('sees a change made between two checks inside one transaction', () => {
    const value = newValue();
    const id = addRouter(value);
    const db = vault.getDatabase();
    db.runInTransaction(() => {
      expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
      db.updateEntry({ ...db.getEntry(id)!, name: 'Renamed' });
      expect(scrubber.scrub(vault, value)).toBe('[credential: Renamed]');
    });
  });

  it('hides a value that sync wrote into the working copy', async () => {
    vault.lock();
    const workingCopy = createVaultWorkingCopyHost({
      openingVault: () => vault,
      refreshRenderer: () => undefined,
      timers: createNodeTimers(),
      logger: new MemoryLogger(),
    });
    const device = makeDevice(dir, { host: { workingCopy } });
    const { lineageId, key, seed } = newVaultSeed(device);
    const { replica } = await open(device, lineageId, key, seed, null);
    const synced = newValue();
    const id = addRouter(synced);
    const incoming = replica.state();
    vault.updateEntry(id, { password: newValue() });
    checkFirst();
    replica.commit(incoming);
    expect(scrubber.scrub(vault, synced)).toBe(HIDDEN);
    replica.close();
  });
});

describe('an entry that cannot be read', () => {
  const failing = (): never => {
    throw new Error('disk I/O error');
  };

  it('is read again for the very next text, which hides its value and the others', () => {
    const [first, second] = [newValue(), newValue()];
    addRouter(first);
    addRouter(second);
    vi.spyOn(vault, 'getEntry').mockImplementationOnce(failing);
    const missed = scrubber.scrub(vault, `${first} ${second}`);
    expect([`${first} ${HIDDEN}`, `${HIDDEN} ${second}`]).toContain(missed);
    expect(scrubber.scrub(vault, `${first} ${second}`)).toBe(`${HIDDEN} ${HIDDEN}`);
  });

  it('does not make the other entries be read again', () => {
    const value = newValue();
    const readable = addRouter(value);
    const broken = vault.createEntry({ name: 'Broken', entry_type: 'credential', password: newValue() }).id;
    const getEntry = vault.getEntry.bind(vault);
    const read = vi.spyOn(vault, 'getEntry').mockImplementation((id) => (id === broken ? failing() : getEntry(id)));
    const list = vi.spyOn(vault, 'listEntries');
    for (const text of ['first', 'second', 'third']) expect(scrubber.scrub(vault, `${text} ${value}`)).toBe(`${text} ${HIDDEN}`);
    expect(read.mock.calls.filter(([id]) => id === readable)).toHaveLength(1);
    expect(read.mock.calls.filter(([id]) => id === broken)).toHaveLength(3);
    expect(list).toHaveBeenCalledTimes(1);
  });
});

describe('an entry the vault can no longer read', () => {
  /** Another program gives the vault's file a new key, as a master password change does. */
  function rekeyedByAnother(): Buffer {
    const other = new ConduitVault(vault.getFilePath());
    other.unlockWithKey(vault.getEncryptionKey());
    const key = randomBytes(32);
    other.rekey(key);
    other.lock();
    return key;
  }

  /** From now on reading these entries fails, or every entry when none is named. */
  function unreadable(...ids: string[]): { mockRestore(): void } {
    const getEntry = vault.getEntry.bind(vault);
    return vi.spyOn(vault, 'getEntry').mockImplementation((id) => {
      if (ids.length === 0 || ids.includes(id)) throw new Error('disk I/O error');
      return getEntry(id);
    });
  }

  const touch = (): void => void vault.createEntry({ name: 'Other', entry_type: 'ssh', password: newValue() });

  it.each([['and the file is reloaded', true], ['and the file stays open', false]])(
    'stays hidden after the master password was changed elsewhere %s',
    (_, reloads) => {
      vault.lock();
      vault = new ConduitVault(path.join(dir, 'password.conduit'));
      vault.initialize('first password');
      const value = newValue();
      addRouter(value);
      expect(scrubber.scrub(vault, value)).toBe(HIDDEN);

      const other = new ConduitVault(vault.getFilePath());
      other.unlock('first password');
      other.changePassword('first password', 'second password');
      other.lock();
      if (reloads) vault.reloadFromDisk();

      expect(vault.isUnlocked()).toBe(true);
      expect(scrubber.scrub(vault, `the screen shows ${value}`)).toBe(`the screen shows ${HIDDEN}`);
      expect(scrubber.scrub(vault, `and again ${value}`)).toBe(`and again ${HIDDEN}`);
    },
  );

  it('stays hidden while the others are read anew', () => {
    const [broken, old, changed] = [newValue(), newValue(), newValue()];
    const brokenId = addRouter(broken);
    const readableId = addRouter(old);
    scrubber.scrub(vault, 'before');
    unreadable(brokenId);
    vault.getDatabase().updateEntry({ ...vault.getDatabase().getEntry(readableId)!, password_encrypted: encrypt(Buffer.from(changed), vault.getEncryptionKey()) });
    expect(scrubber.scrub(vault, `${broken} ${old} ${changed}`)).toBe(`${HIDDEN} ${old} ${HIDDEN}`);
  });

  it('stays hidden through several changes to the vault', () => {
    const value = newValue();
    const id = addRouter(value);
    scrubber.scrub(vault, 'before');
    unreadable(id);
    for (const step of ['first', 'second', 'third']) {
      touch();
      expect(scrubber.scrub(vault, value), step).toBe(HIDDEN);
    }
  });

  it('gives its old value up for the new one once it can be read', () => {
    const [old, changed] = [newValue(), newValue()];
    const id = addRouter(old);
    scrubber.scrub(vault, 'before');
    vault.updateEntry(id, { password: changed });
    const broken = unreadable();
    expect(scrubber.scrub(vault, old)).toBe(HIDDEN);
    broken.mockRestore();
    expect(scrubber.scrub(vault, `${old} ${changed}`)).toBe(`${old} ${HIDDEN}`);
  });

  it('is forgotten once it is deleted', () => {
    const [kept, deleted] = [newValue(), newValue()];
    addRouter(kept);
    const id = addRouter(deleted);
    scrubber.scrub(vault, 'before');
    unreadable();
    vault.getDatabase().deleteEntry(id);
    expect(scrubber.scrub(vault, `${kept} ${deleted}`)).toBe(`${HIDDEN} ${deleted}`);
  });

  it('stays hidden inside an open transaction, and after it was rolled back', () => {
    const value = newValue();
    const id = addRouter(value);
    scrubber.scrub(vault, 'before');
    const broken = unreadable();
    const undone = (): void => vault.getDatabase().runInTransaction(() => {
      expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
      vault.getDatabase().deleteEntry(id);
      expect(scrubber.scrub(vault, value)).toBe(value);
      throw new Error('rolled back');
    });
    expect(undone).toThrow('rolled back');
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
    broken.mockRestore();
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
  });

  it('stays hidden when its value was only ever read inside a transaction', () => {
    const [old, changed] = [newValue(), newValue()];
    const id = addRouter(old);
    scrubber.scrub(vault, 'before');
    vault.getDatabase().runInTransaction(() => {
      vault.getDatabase().updateEntry({ ...vault.getDatabase().getEntry(id)!, password_encrypted: encrypt(Buffer.from(changed), vault.getEncryptionKey()) });
      expect(scrubber.scrub(vault, changed)).toBe(HIDDEN);
    });
    unreadable();
    expect(scrubber.scrub(vault, changed)).toBe(HIDDEN);
  });

  it('stays hidden when its entry got its first value and was read inside a transaction', () => {
    const value = newValue();
    const id = vault.createEntry({ name: 'Router', entry_type: 'credential' }).id;
    scrubber.scrub(vault, 'before');
    vault.getDatabase().runInTransaction(() => {
      vault.getDatabase().updateEntry({ ...vault.getDatabase().getEntry(id)!, password_encrypted: encrypt(Buffer.from(value), vault.getEncryptionKey()) });
      expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
    });
    unreadable();
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
  });

  it('is forgotten once the vault is locked, or the values are cleared', () => {
    const value = newValue();
    addRouter(value);
    const key = Buffer.from(vault.getEncryptionKey());
    const forget: Record<string, () => void> = {
      locked: () => {
        vault.lock();
        expect(scrubber.scrub(vault, value)).toBe(value);
        vault.unlockWithKey(key);
      },
      cleared: () => scrubber.clear(),
    };
    for (const [how, forgets] of Object.entries(forget)) {
      expect(scrubber.scrub(vault, value), how).toBe(HIDDEN);
      const broken = unreadable();
      forgets();
      expect(scrubber.scrub(vault, value), how).toBe(value);
      broken.mockRestore();
    }
  });

  it('is hidden again by the new key', () => {
    const value = newValue();
    addRouter(value);
    scrubber.scrub(vault, 'before');
    const key = rekeyedByAnother();
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
    vault.lock();
    scrubber.clear();
    vault.unlockWithKey(key);
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
  });
});

describe('the log of entries that cannot be read', () => {
  const warned = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('names each one once, by its id and the kind of error, with nothing of its name, value or error message', () => {
    const value = newValue();
    const id = addRouter(value);
    const warn = warned();
    vi.spyOn(vault, 'getEntry').mockImplementation(() => {
      throw new TypeError(`bad value ${value}`);
    });
    for (let i = 0; i < 3; i++) scrubber.scrub(vault, 'a text');
    vault.getDatabase().setMeta('touched', 'yes');
    scrubber.scrub(vault, 'a text');
    expect(warn.mock.calls).toEqual([[expect.any(String), { id, error: 'TypeError' }]]);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(new RegExp(`${value}|Router|bad value`));
  });

  it('names one again that could be read in between', () => {
    const id = addRouter(newValue());
    const warn = warned();
    for (let i = 0; i < 2; i++) {
      const broken = vi.spyOn(vault, 'getEntry').mockImplementation(() => {
        throw new Error('disk I/O error');
      });
      scrubber.scrub(vault, 'a text');
      broken.mockRestore();
      scrubber.scrub(vault, 'a text');
      vault.getDatabase().setMeta('touched', String(i));
    }
    expect(warn.mock.calls.map(([, about]) => about)).toEqual([{ id, error: 'Error' }, { id, error: 'Error' }]);
  });

  it('says so when the held key does not open one, and only once for scrubbers made anew at each check', () => {
    const id = addRouter(newValue());
    const db = vault.getDatabase();
    db.updateEntry({ ...db.getEntry(id)!, password_encrypted: encrypt(Buffer.from(newValue()), randomBytes(32)) });
    const warn = warned();
    for (let i = 0; i < 3; i++) new SecretScrubber().scrub(vault, 'a text');
    expect(warn.mock.calls.map(([, about]) => about)).toEqual([{ id, error: 'CannotOpenError' }]);
  });
});

describe('an entry the held key does not open', () => {
  /** Two entries, the first sealed with another key; returns their ids. */
  function oneSealedWith(key: Buffer, value: string): [string, string] {
    const id = addRouter(newValue());
    const db = vault.getDatabase();
    db.updateEntry({ ...db.getEntry(id)!, password_encrypted: encrypt(Buffer.from(value), key) });
    return [id, addRouter(newValue())];
  }

  const readsOf = (read: { mock: { calls: string[][] } }, id: string): number => read.mock.calls.filter(([asked]) => asked === id).length;

  it('is read once, and again only after the vault changed', () => {
    const [sealed, readable] = oneSealedWith(randomBytes(32), newValue());
    const read = vi.spyOn(vault, 'getEntry');
    for (let i = 0; i < 5; i++) scrubber.scrub(vault, 'a text');
    expect([readsOf(read, sealed), readsOf(read, readable)]).toEqual([1, 1]);
    vault.createEntry({ name: 'Other', entry_type: 'ssh', password: newValue() });
    for (let i = 0; i < 5; i++) scrubber.scrub(vault, 'a text');
    expect([readsOf(read, sealed), readsOf(read, readable)]).toEqual([2, 2]);
  });

  it('does not keep an entry that failed for another reason from being tried again', () => {
    const [sealed] = oneSealedWith(randomBytes(32), newValue());
    const value = newValue();
    const busy = addRouter(value);
    const getEntry = vault.getEntry.bind(vault);
    let fails = 2;
    const read = vi.spyOn(vault, 'getEntry').mockImplementation((id) => {
      if (id === busy && fails-- > 0) throw new Error('disk I/O error');
      return getEntry(id);
    });
    expect(scrubber.scrub(vault, value)).toBe(value);
    expect(scrubber.scrub(vault, value)).toBe(value);
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
    expect([readsOf(read, sealed), readsOf(read, busy)]).toEqual([1, 3]);
  });

  it('is tried again at each text inside a transaction', () => {
    const [sealed] = oneSealedWith(randomBytes(32), newValue());
    const read = vi.spyOn(vault, 'getEntry');
    vault.getDatabase().runInTransaction(() => {
      for (let i = 0; i < 3; i++) scrubber.scrub(vault, 'a text');
    });
    expect(readsOf(read, sealed)).toBe(3);
  });

  describe('is hidden at the very next text once the vault holds its key', () => {
    const key = randomBytes(32);
    const value = newValue();
    const seenFailing = (): void => {
      oneSealedWith(key, value);
      expect(scrubber.scrub(vault, value)).toBe(value);
      expect(scrubber.scrub(vault, value)).toBe(value);
    };

    it('by a key from sync', () => {
      seenFailing();
      vault.setSyncKey(key);
      expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
    });

    it('by a lock and an unlock with no text between them', () => {
      seenFailing();
      const db = vault.getDatabase();
      db.setMeta('verification', encrypt(Buffer.from('conduit-vault-ok'), key).toString('base64'));
      vault.lock();
      vault.unlockWithKey(key);
      expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
    });

    it('by opening its working copy', () => {
      seenFailing();
      const file = vault.getFilePath();
      vault.lock();
      vault.openWorkingCopy({ path: file, key, journalMode: 'wal', create: false });
      expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
    });

    it('by a password unlock after the password was changed elsewhere', () => {
      vault.lock();
      vault = new ConduitVault(path.join(dir, 'password.conduit'));
      vault.initialize('first password');
      const other = new ConduitVault(vault.getFilePath());
      other.unlock('first password');
      other.changePassword('first password', 'second password');
      const theirs = newValue();
      other.createEntry({ name: 'Router', entry_type: 'credential', password: theirs });
      other.lock();
      expect(scrubber.scrub(vault, theirs)).toBe(theirs);
      expect(scrubber.scrub(vault, theirs)).toBe(theirs);
      vault.lock();
      vault.unlock('second password');
      expect(scrubber.scrub(vault, theirs)).toBe(HIDDEN);
    });
  });

  it('is hidden at the very next text once another program sealed it with the held key', () => {
    const value = newValue();
    const [id] = oneSealedWith(randomBytes(32), value);
    expect(scrubber.scrub(vault, value)).toBe(value);
    const other = new ConduitVault(vault.getFilePath());
    other.unlockWithKey(vault.getEncryptionKey());
    const row = other.getDatabase().getEntry(id)!;
    other.getDatabase().updateEntry({ ...row, password_encrypted: encrypt(Buffer.from(value), vault.getEncryptionKey()) });
    other.lock();
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
  });
});

describe('a vault that may not be read', () => {
  it('lets no text out while its entries cannot be listed, and hides them all after', () => {
    const value = newValue();
    addRouter(value);
    scrubber.scrub(vault, 'before');
    vault.createEntry({ name: 'Other', entry_type: 'ssh', password: newValue() });
    vi.spyOn(vault, 'listEntries').mockImplementationOnce(() => {
      throw new Error('disk I/O error');
    });
    expect(() => scrubber.scrub(vault, value)).toThrow('disk I/O error');
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
  });

  it('stops the check once another device took the vault over, whatever was read before', () => {
    const value = newValue();
    addRouter(value);
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
    vault.blockAccess('open_elsewhere');
    expect(() => scrubber.scrub(vault, value)).toThrow(VaultLockedError);
    vault.blockAccess(null);
    expect(scrubber.scrub(vault, value)).toBe(HIDDEN);
  });
});

describe('many changes in a random order', () => {
  const STEPS = 300;

  /** The same numbers on every run, so a failure can be repeated. */
  function seeded(seed: number): (below: number) => number {
    let state = seed;
    return (below) => {
      state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
      return (state >>> 8) % below;
    };
  }

  it('hides the same as a scrubber that never read the vault before', () => {
    const pick = seeded(20261221);
    const key = Buffer.from(vault.getEncryptionKey());
    const everUsed: string[] = [];
    const used = (value: string): string => {
      everUsed.push(value);
      return value;
    };
    const anyId = (): string | undefined => {
      const ids = vault.listEntries().map((e) => e.id);
      return ids[pick(ids.length || 1)];
    };
    const text = (): string => everUsed.join('\n');
    const same = (step: string): void => expect(scrubber.scrub(vault, text()), step).toBe(new SecretScrubber().scrub(vault, text()));
    const onOne = (change: (id: string) => void) => (): void => {
      const id = anyId();
      if (id !== undefined) change(id);
    };
    const undo = (id: string): void => {
      vault.getDatabase().runInTransaction(() => {
        vault.getDatabase().deleteEntry(id);
        same('inside a transaction');
        throw new Error('undo');
      });
    };
    const changes: Record<string, () => void> = {
      add: () => void addRouter(used(newValue())),
      'add another': () => void vault.createEntry({ name: `Host ${everUsed.length}`, entry_type: 'ssh', password: used(newValue()) }),
      change: onOne((id) => vault.updateEntry(id, { password: used(newValue()) })),
      rename: onOne((id) => vault.updateEntry(id, { name: `Renamed ${everUsed.length}` })),
      delete: onOne((id) => vault.deleteEntry(id)),
      'written by another program': onOne((id) => void used(writtenByAnother(id, key))),
      reload: () => vault.reloadFromDisk(),
      'lock and unlock': () => {
        vault.lock();
        vault.unlockWithKey(key);
      },
      'roll back': onOne((id) => expect(() => undo(id)).toThrow('undo')),
      nothing: () => undefined,
    };
    const names = Object.keys(changes);
    for (let i = 0; i < STEPS; i++) {
      const name = names[pick(names.length)];
      changes[name]();
      same(`step ${i}: ${name}`);
    }
    expect(everUsed.length).toBeGreaterThan(50);
  }, 30_000);
});
