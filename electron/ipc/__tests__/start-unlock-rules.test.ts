// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { StartUnlock, type StartUnlockDeps } from '../start-unlock-rules.js';
import type { TrustRecord } from '../vault-trust-rules.js';
import { BiometricCancelledError } from '../../services/vault/biometric-gate.js';

const HOME = '/v/Home.conduit';
const WORK = '/v/Work.conduit';
const OLD = '/v/Old servers.conduit';

interface Vault {
  lineage: string;
  password: string;
  open: boolean;
}

interface World {
  records: TrustRecord[];
  files: Map<string, Vault>;
  /** Touch ID entries, by vault id: the stored master password. */
  entries: Map<string, string>;
  prompts: string[][];
  opens: { path: string; how: string }[];
  locks: string[];
  cancelTouchId: boolean;
  /** The prompt fails for another reason than a cancel. */
  touchIdFailure: Error | null;
  openFails: Map<string, Error>;
  /** Swaps the file at a path just before it opens. */
  swapOnOpen: Map<string, Vault>;
}

let w: World;

function personal(vaultId: string, path: string | null): TrustRecord {
  return { vaultId, kind: 'personal', path, grantedAt: 1, accountId: null, usedAt: null };
}

function vaultById(id: string): Vault | undefined {
  return [...w.files.values()].find((v) => v.lineage === id);
}

function deps(): StartUnlockDeps {
  return {
    biometricName: 'Touch ID',
    records: () => w.records,
    fileExists: (p) => w.files.has(p),
    lineageAt: async (p) => w.files.get(p)?.lineage ?? null,
    isOpen: (id) => vaultById(id)?.open === true,
    hasTouchId: (id) => w.entries.has(id),
    readTouchIdPasswords: async (ids) => {
      w.prompts.push([...ids]);
      if (w.cancelTouchId) throw new BiometricCancelledError();
      if (w.touchIdFailure) throw w.touchIdFailure;
      return new Map(ids.flatMap((id) => (w.entries.has(id) ? [[id, w.entries.get(id)!] as const] : [])));
    },
    open: async ({ path, password, how }) => {
      const swapped = w.swapOnOpen.get(path);
      if (swapped) w.files.set(path, swapped);
      w.opens.push({ path, how });
      const v = w.files.get(path);
      const fail = w.openFails.get(path);
      if (fail) throw fail;
      if (!v || v.password !== password) throw new Error('Invalid master password');
      v.open = true;
      return v.lineage;
    },
    lock: async (id) => {
      w.locks.push(id);
      const v = vaultById(id);
      if (v) v.open = false;
    },
  };
}

beforeEach(() => {
  w = {
    records: [personal('lin-home', HOME), personal('lin-work', WORK), personal('lin-old', OLD)],
    files: new Map([
      [HOME, { lineage: 'lin-home', password: 'home-pw', open: false }],
      [WORK, { lineage: 'lin-work', password: 'work-pw', open: false }],
      [OLD, { lineage: 'lin-old', password: 'old-pw', open: false }],
    ]),
    entries: new Map([
      ['lin-home', 'home-pw'],
      ['lin-work', 'work-pw'],
    ]),
    prompts: [],
    opens: [],
    locks: [],
    cancelTouchId: false,
    touchIdFailure: null,
    openFails: new Map(),
    swapOnOpen: new Map(),
  };
});

describe('the start unlock prompt lists the trusted vaults', () => {
  it('lists every trusted vault found at its file, with how each one unlocks', async () => {
    const start = new StartUnlock(deps());
    expect(await start.begin()).toEqual([
      { vaultId: 'lin-home', name: 'Home', path: HOME, touchId: true, open: false },
      { vaultId: 'lin-work', name: 'Work', path: WORK, touchId: true, open: false },
      { vaultId: 'lin-old', name: 'Old servers', path: OLD, touchId: false, open: false },
    ]);
  });

  it('leaves out a record whose file is gone, holds another vault, or names no file', async () => {
    w.files.delete(WORK);
    w.files.set(OLD, { lineage: 'lin-stranger', password: 'old-pw', open: false });
    w.records.push(personal('lin-nofile', null), { vaultId: 'team-1', kind: 'team', path: null, grantedAt: 1, accountId: null, usedAt: null });
    const listed = await new StartUnlock(deps()).begin();
    expect(listed?.map((v) => v.vaultId)).toEqual(['lin-home']);
  });

  it('a file that is gone is left out even when its vault is still known by that path', async () => {
    w.files.delete(WORK);
    const d = deps();
    const start = new StartUnlock({ ...d, lineageAt: async (p) => (p === WORK ? 'lin-work' : d.lineageAt(p)) });
    expect((await start.begin())?.map((v) => v.vaultId)).toEqual(['lin-home', 'lin-old']);
  });

  it('only a personal vault is listed', async () => {
    w.records = [{ vaultId: 'lin-home', kind: 'team', path: HOME, grantedAt: 1, accountId: null, usedAt: null }];
    expect(await new StartUnlock(deps()).begin()).toBeNull();
  });

  it('a file whose vault cannot be read is left out', async () => {
    const d = deps();
    const start = new StartUnlock({ ...d, lineageAt: async (p) => (p === WORK ? Promise.reject(new Error('unreadable')) : d.lineageAt(p)) });
    expect((await start.begin())?.map((v) => v.vaultId)).toEqual(['lin-home', 'lin-old']);
  });

  it('asks once per app start', async () => {
    const start = new StartUnlock(deps());
    expect(await start.begin()).not.toBeNull();
    expect(await start.begin()).toBeNull();
  });

  it('with nothing trusted there is no prompt', async () => {
    w.records = [];
    expect(await new StartUnlock(deps()).begin()).toBeNull();
  });
});

async function asking(): Promise<StartUnlock> {
  const start = new StartUnlock(deps());
  await start.begin();
  return start;
}

describe('one Touch ID opens every listed vault that has it', () => {
  it('asks Touch ID once and opens each of those vaults from its own entry; the rest stay locked', async () => {
    const start = await asking();
    const results = await start.withTouchId();
    expect(w.prompts).toEqual([['lin-home', 'lin-work']]);
    expect(w.opens).toEqual([
      { path: HOME, how: 'touch-id' },
      { path: WORK, how: 'touch-id' },
    ]);
    expect(results).toEqual([
      { vaultId: 'lin-home', opened: true, error: null },
      { vaultId: 'lin-work', opened: true, error: null },
    ]);
    expect(start.vaults().map((v) => [v.vaultId, v.open])).toEqual([
      ['lin-home', true],
      ['lin-work', true],
      ['lin-old', false],
    ]);
  });

  it('leaves out a vault already open', async () => {
    w.files.get(HOME)!.open = true;
    const start = await asking();
    await start.withTouchId();
    expect(w.prompts).toEqual([['lin-work']]);
    expect(w.opens.map((o) => o.path)).toEqual([WORK]);
  });

  it('a cancelled Touch ID opens nothing and can be tried again', async () => {
    const start = await asking();
    w.cancelTouchId = true;
    await expect(start.withTouchId()).rejects.toThrow('Authentication was cancelled');
    expect(w.opens).toEqual([]);
    w.cancelTouchId = false;
    expect((await start.withTouchId()).map((r) => r.opened)).toEqual([true, true]);
  });

  it('a prompt that fails for another reason asks each of those vaults for its password, saying why', async () => {
    const start = await asking();
    w.touchIdFailure = new Error('Set up Windows Hello in Windows Settings first.');
    expect(await start.withTouchId()).toEqual([
      { vaultId: 'lin-home', opened: false, error: 'Set up Windows Hello in Windows Settings first.' },
      { vaultId: 'lin-work', opened: false, error: 'Set up Windows Hello in Windows Settings first.' },
    ]);
    expect(w.opens).toEqual([]);
    expect(await start.withPassword('lin-home', 'home-pw')).toEqual({ vaultId: 'lin-home', opened: true, error: null });
  });

  it('a failed prompt with no reason still asks for the passwords', async () => {
    const start = await asking();
    w.touchIdFailure = new Error('');
    expect((await start.withTouchId()).map((r) => r.error)).toEqual([
      'Touch ID could not open this vault. Type its master password.',
      'Touch ID could not open this vault. Type its master password.',
    ]);
  });

  it('a failed prompt that throws something other than an error still asks for the passwords', async () => {
    const start = new StartUnlock({ ...deps(), readTouchIdPasswords: () => Promise.reject('helper gone') });
    await start.begin();
    expect((await start.withTouchId()).map((r) => [r.opened, r.error])).toEqual([
      [false, 'Touch ID could not open this vault. Type its master password.'],
      [false, 'Touch ID could not open this vault. Type its master password.'],
    ]);
  });

  it('with no locked vault set up for Touch ID it asks nothing', async () => {
    w.entries.delete('lin-home');
    w.files.get(WORK)!.open = true;
    const start = await asking();
    await expect(start.withTouchId()).rejects.toThrow('No vault on the list unlocks with Touch ID.');
    expect(w.prompts).toEqual([]);
  });

  it('one vault that fails to open does not stop the others, and says why', async () => {
    w.openFails.set(HOME, new Error('This vault is open on another device.'));
    const start = await asking();
    expect(await start.withTouchId()).toEqual([
      { vaultId: 'lin-home', opened: false, error: 'This vault is open on another device.' },
      { vaultId: 'lin-work', opened: true, error: null },
    ]);
  });

  it('a vault whose entry could not be read asks for its password instead', async () => {
    const start = new StartUnlock({ ...deps(), readTouchIdPasswords: async () => new Map([['lin-work', 'work-pw']]) });
    await start.begin();
    expect(await start.withTouchId()).toEqual([
      { vaultId: 'lin-home', opened: false, error: 'Touch ID could not open this vault. Type its master password.' },
      { vaultId: 'lin-work', opened: true, error: null },
    ]);
    expect(w.opens.map((o) => o.path)).toEqual([WORK]);
  });
});

describe('on Windows one Windows Hello prompt opens every listed vault set up for it', () => {
  const hello = (): StartUnlockDeps => ({ ...deps(), biometricName: 'Windows Hello' });

  it('opens each vault with its own entry after one prompt; the rest ask for their password', async () => {
    const start = new StartUnlock(hello());
    await start.begin();
    expect((await start.withTouchId()).map((r) => [r.vaultId, r.opened])).toEqual([
      ['lin-home', true],
      ['lin-work', true],
    ]);
    expect(w.prompts).toEqual([['lin-home', 'lin-work']]);
    expect(await start.withPassword('lin-old', 'old-pw')).toEqual({ vaultId: 'lin-old', opened: true, error: null });
    expect(w.opens).toEqual([
      { path: HOME, how: 'touch-id' },
      { path: WORK, how: 'touch-id' },
      { path: OLD, how: 'password' },
    ]);
  });

  it('names Windows Hello when no vault is set up for it', async () => {
    w.entries.clear();
    const start = new StartUnlock(hello());
    await start.begin();
    await expect(start.withTouchId()).rejects.toThrow('No vault on the list unlocks with Windows Hello.');
    expect(w.prompts).toEqual([]);
  });

  it('names Windows Hello when a vault entry could not be read', async () => {
    const start = new StartUnlock({ ...hello(), readTouchIdPasswords: async () => new Map([['lin-work', 'work-pw']]) });
    await start.begin();
    expect((await start.withTouchId())[0]).toEqual({ vaultId: 'lin-home', opened: false, error: 'Windows Hello could not open this vault. Type its master password.' });
  });
});

describe('only the trusted vault itself opens', () => {
  let STRANGER: Vault;
  beforeEach(() => {
    STRANGER = { lineage: 'lin-stranger', password: 'home-pw', open: false };
  });

  it('a file that changed since the prompt opened is not opened', async () => {
    const start = await asking();
    w.files.set(HOME, STRANGER);
    const [home] = await start.withTouchId();
    expect(home).toEqual({ vaultId: 'lin-home', opened: false, error: 'This vault file changed. Open it from the vault list.' });
    expect(w.opens.map((o) => o.path)).toEqual([WORK]);
  });

  it('another vault that opened in its place is locked again', async () => {
    w.swapOnOpen.set(HOME, STRANGER);
    const start = await asking();
    const [home] = await start.withTouchId();
    expect(home).toEqual({ vaultId: 'lin-home', opened: false, error: 'This vault file changed. Open it from the vault list.' });
    expect(w.locks).toEqual(['lin-stranger']);
    expect(STRANGER.open).toBe(false);
  });
});

describe('the rest ask for their password', () => {
  it('opens a listed vault with its master password', async () => {
    const start = await asking();
    expect(await start.withPassword('lin-old', 'old-pw')).toEqual({ vaultId: 'lin-old', opened: true, error: null });
    expect(w.opens).toEqual([{ path: OLD, how: 'password' }]);
  });

  it('a wrong password opens nothing and says so', async () => {
    const start = await asking();
    expect(await start.withPassword('lin-old', 'nope')).toEqual({ vaultId: 'lin-old', opened: false, error: 'Invalid master password' });
    expect(start.vaults().find((v) => v.vaultId === 'lin-old')?.open).toBe(false);
  });

  it('opens only a vault on the list, and only while it is locked', async () => {
    const start = await asking();
    await expect(start.withPassword('lin-other', 'x')).rejects.toThrow('That vault is not on the list of trusted vaults to unlock.');
    await expect(start.withPassword(42, 'x')).rejects.toThrow('That vault is not on the list of trusted vaults to unlock.');
    await start.withPassword('lin-old', 'old-pw');
    expect(await start.withPassword('lin-old', 'old-pw')).toEqual({ vaultId: 'lin-old', opened: true, error: null });
    expect(w.opens).toHaveLength(1);
  });

  it('needs a password', async () => {
    const start = await asking();
    await expect(start.withPassword('lin-old', '')).rejects.toThrow('Type the master password.');
    await expect(start.withPassword('lin-old', undefined)).rejects.toThrow('Type the master password.');
    expect(w.opens).toEqual([]);
  });
});

describe('skipping leaves the vaults locked for this run', () => {
  const ENDED = 'Conduit is not asking to unlock trusted vaults now.';

  it('after skipping nothing opens through the prompt, and it does not come back', async () => {
    const start = await asking();
    start.end();
    await expect(start.withTouchId()).rejects.toThrow(ENDED);
    await expect(start.withPassword('lin-old', 'old-pw')).rejects.toThrow(ENDED);
    expect(await start.begin()).toBeNull();
    expect(start.vaults()).toEqual([]);
    expect(w.prompts).toEqual([]);
    expect(w.opens).toEqual([]);
  });

  it('nothing opens before the prompt is shown', async () => {
    const start = new StartUnlock(deps());
    expect(start.vaults()).toEqual([]);
    await expect(start.withTouchId()).rejects.toThrow(ENDED);
    await expect(start.withPassword('lin-old', 'old-pw')).rejects.toThrow(ENDED);
    expect(w.opens).toEqual([]);
  });

  it('skipping before the prompt is shown means it is not shown this run', async () => {
    const start = new StartUnlock(deps());
    start.end();
    expect(await start.begin()).toBeNull();
  });
});
