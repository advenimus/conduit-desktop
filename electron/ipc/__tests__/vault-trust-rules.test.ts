// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import {
  grantTrust,
  parseTrustRecords,
  removeTrust,
  withTrustPathMoved,
  type TrustDeps,
  type TrustRecord,
} from '../vault-trust-rules.js';

const PASSWORD = 'correct horse battery';
const WRONG_PASSWORD_MESSAGE = "That password didn't work.";
const NOT_OPEN_MESSAGE = 'Unlock this vault first, then trust it.';
const TEAM_NEEDS_ADMIN_MESSAGE = 'A team vault can be trusted only when a team admin allows it.';
const PASSWORD_REQUIRED_MESSAGE = "Type the vault's master password to trust it.";
const NOW = 1_800_000_000_000;

interface World {
  records: TrustRecord[];
  writes: TrustRecord[][];
  asked: string[];
  allowedTeamVaults: string[];
  open: Map<unknown, { kind: 'personal' | 'team'; path: string | null; unlocked: boolean; held: string | null }>;
}

let w: World;

function deps(): TrustDeps {
  return {
    read: () => w.records,
    write: (records) => {
      w.writes.push([...records]);
      w.records = [...records];
    },
    now: () => NOW,
    teamTrustAllowed: (vaultId) => {
      w.asked.push(vaultId);
      return w.allowedTeamVaults.includes(vaultId);
    },
    target: (vaultId) => {
      const v = w.open.get(vaultId);
      return v === undefined ? null : { vaultId, kind: v.kind, path: v.path, unlocked: v.unlocked, heldPassword: () => v.held };
    },
  };
}

beforeEach(() => {
  w = {
    records: [],
    writes: [],
    asked: [],
    allowedTeamVaults: [],
    open: new Map([['lin-1', { kind: 'personal', path: '/v/home.conduit', unlocked: true, held: PASSWORD }]]),
  };
});

describe('granting trust', () => {
  it('with the master password records the vault as trusted, with no secret in the record', () => {
    const granted = grantTrust(deps(), { vaultId: 'lin-1', password: PASSWORD });
    const expected = { vaultId: 'lin-1', kind: 'personal', path: '/v/home.conduit', grantedAt: NOW };
    expect(granted).toEqual(expected);
    expect(w.writes).toEqual([[expected]]);
    expect(JSON.stringify(w.writes)).not.toContain(PASSWORD);
  });

  it('again keeps one record for the vault, renewed, and leaves the other vaults trusted', () => {
    const other: TrustRecord = { vaultId: 'lin-2', kind: 'personal', path: '/v/work.conduit', grantedAt: 5 };
    w.records = [other, { vaultId: 'lin-1', kind: 'personal', path: '/v/old.conduit', grantedAt: 7 }];
    grantTrust(deps(), { vaultId: 'lin-1', password: PASSWORD });
    expect(w.records).toEqual([other, { vaultId: 'lin-1', kind: 'personal', path: '/v/home.conduit', grantedAt: NOW }]);
  });

  it('with a wrong password grants nothing and writes nothing', () => {
    expect(() => grantTrust(deps(), { vaultId: 'lin-1', password: 'not it' })).toThrow(WRONG_PASSWORD_MESSAGE);
    expect(() => grantTrust(deps(), { vaultId: 'lin-1', password: `${PASSWORD} ` })).toThrow(WRONG_PASSWORD_MESSAGE);
    expect(w.writes).toEqual([]);
  });

  it('needs the vault open and unlocked here, with its password held', () => {
    w.open.set('locked', { kind: 'personal', path: '/v/locked.conduit', unlocked: false, held: PASSWORD });
    w.open.set('unheld', { kind: 'personal', path: '/v/unheld.conduit', unlocked: true, held: null });
    // Only a vault id names a vault, even where the lookup would answer for something else.
    for (const id of ['', 42, null]) w.open.set(id, { kind: 'personal', path: '/v/odd.conduit', unlocked: true, held: PASSWORD });
    for (const vaultId of ['gone', 'locked', 'unheld', '', 42, null]) {
      expect(() => grantTrust(deps(), { vaultId, password: PASSWORD })).toThrow(NOT_OPEN_MESSAGE);
    }
    expect(w.writes).toEqual([]);
  });

  it('refuses a team vault while no team admin allows agent trust', () => {
    w.open.set('team-1', { kind: 'team', path: null, unlocked: true, held: null });
    w.open.set('team-2', { kind: 'team', path: null, unlocked: true, held: PASSWORD });
    for (const vaultId of ['team-1', 'team-2']) {
      expect(() => grantTrust(deps(), { vaultId, password: PASSWORD })).toThrow(TEAM_NEEDS_ADMIN_MESSAGE);
    }
    expect(w.asked).toEqual(['team-1', 'team-2']);
    expect(w.writes).toEqual([]);
  });

  it("trusts an open team vault its team admin allows with no password, since a team vault has none", () => {
    w.allowedTeamVaults = ['team-1', 'team-2'];
    w.open.set('team-1', { kind: 'team', path: null, unlocked: true, held: null });
    w.open.set('team-2', { kind: 'team', path: null, unlocked: true, held: null });
    expect(grantTrust(deps(), { vaultId: 'team-1', password: undefined })).toEqual({ vaultId: 'team-1', kind: 'team', path: null, grantedAt: NOW });
    grantTrust(deps(), { vaultId: 'team-2', password: 'typed anyway' });
    expect(w.records).toEqual([
      { vaultId: 'team-1', kind: 'team', path: null, grantedAt: NOW },
      { vaultId: 'team-2', kind: 'team', path: null, grantedAt: NOW },
    ]);
    expect(JSON.stringify(w.writes)).not.toContain('typed anyway');
  });

  it('refuses a team vault its admin allows while it is not open and unlocked here', () => {
    w.allowedTeamVaults = ['team-locked', 'team-gone'];
    w.open.set('team-locked', { kind: 'team', path: null, unlocked: false, held: null });
    for (const vaultId of ['team-locked', 'team-gone']) expect(() => grantTrust(deps(), { vaultId, password: undefined })).toThrow(NOT_OPEN_MESSAGE);
    expect(w.writes).toEqual([]);
  });

  it("a team admin's allow never lets a personal vault skip its password", () => {
    w.allowedTeamVaults = ['lin-1'];
    expect(() => grantTrust(deps(), { vaultId: 'lin-1', password: '' })).toThrow(PASSWORD_REQUIRED_MESSAGE);
    expect(() => grantTrust(deps(), { vaultId: 'lin-1', password: 'not it' })).toThrow(WRONG_PASSWORD_MESSAGE);
    expect(w.writes).toEqual([]);
  });

  it('needs a typed password', () => {
    for (const password of [undefined, null, 7, '']) {
      expect(() => grantTrust(deps(), { vaultId: 'lin-1', password })).toThrow(PASSWORD_REQUIRED_MESSAGE);
    }
    expect(w.writes).toEqual([]);
  });
});

describe('removing trust', () => {
  const home: TrustRecord = { vaultId: 'lin-1', kind: 'personal', path: '/v/home.conduit', grantedAt: 5 };
  const work: TrustRecord = { vaultId: 'lin-2', kind: 'personal', path: '/v/work.conduit', grantedAt: 6 };

  it('takes one call with no password, whether the vault is open or locked, and leaves the others', () => {
    w.records = [home, work];
    expect(removeTrust(deps(), 'lin-2')).toBe(true);
    expect(w.records).toEqual([home]);
    expect(removeTrust(deps(), 'lin-1')).toBe(true);
    expect(w.records).toEqual([]);
  });

  it('of a vault that is not trusted changes nothing', () => {
    w.records = [home];
    for (const vaultId of ['lin-9', '', null, 3]) expect(removeTrust(deps(), vaultId)).toBe(false);
    expect(w.writes).toEqual([]);
  });
});

describe('renaming a trusted vault file', () => {
  it('moves its record to the new file and leaves the rest as they were', () => {
    const home: TrustRecord = { vaultId: 'lin-1', kind: 'personal', path: '/v/home.conduit', grantedAt: 5 };
    const team: TrustRecord = { vaultId: 'team-1', kind: 'team', path: null, grantedAt: 6 };
    const work: TrustRecord = { vaultId: 'lin-2', kind: 'personal', path: '/v/work.conduit', grantedAt: 7 };
    expect(withTrustPathMoved([home, team, work], '/v/home.conduit', '/v/house.conduit')).toEqual([
      { ...home, path: '/v/house.conduit' },
      team,
      work,
    ]);
  });
});

describe('reading the stored trust records', () => {
  const home = { vaultId: 'lin-1', kind: 'personal', path: '/v/home.conduit', grantedAt: 5 };
  const team = { vaultId: 'team-1', kind: 'team', path: null, grantedAt: 6 };

  it('keeps well-formed records only, one per vault, and nothing but their four fields', () => {
    const raw = [
      home,
      { ...team, password: 'leak', key: 'x' },
      { vaultId: 'lin-1', kind: 'personal', path: '/v/again.conduit', grantedAt: 9 },
      { vaultId: '', kind: 'personal', path: '/v/a.conduit', grantedAt: 1 },
      { vaultId: 3, kind: 'personal', path: '/v/a.conduit', grantedAt: 1 },
      { vaultId: 'lin-3', kind: 'other', path: '/v/a.conduit', grantedAt: 1 },
      { vaultId: 'lin-4', kind: 'personal', path: 4, grantedAt: 1 },
      { vaultId: 'lin-5', kind: 'personal', path: '/v/a.conduit', grantedAt: 'soon' },
      { vaultId: 'lin-6', kind: 'personal', path: '/v/a.conduit', grantedAt: Number.NaN },
      { vaultId: 'team-2', kind: 'team', path: '/v/a.conduit', grantedAt: 1 },
      null,
      'lin-7',
      [],
    ];
    expect(parseTrustRecords(raw)).toEqual([home, team]);
  });

  it('reads a missing or damaged value as no trusted vaults', () => {
    for (const raw of [undefined, null, 'x', 3, { vaultId: 'lin-1' }]) expect(parseTrustRecords(raw)).toEqual([]);
  });

  it('keeps a personal record with no file', () => {
    const noFile = { vaultId: 'lin-8', kind: 'personal', path: null, grantedAt: 2 };
    expect(parseTrustRecords([noFile])).toEqual([noFile]);
  });
});
