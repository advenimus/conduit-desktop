// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import {
  grantTrust,
  parseTrustRecords,
  removeTrust,
  endTrust,
  noteTrustUse,
  reviewTrust,
  trustEndCause,
  type ReviewContext,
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
const ACCOUNT = 'user-a';

interface World {
  records: TrustRecord[];
  writes: TrustRecord[][];
  asked: string[];
  account: string | null;
  allowedTeamVaults: string[];
  open: Map<unknown, { kind: 'personal' | 'team'; path: string | null; unlocked: boolean; held: string | null }>;
}

let w: World;

function deps(): TrustDeps {
  return {
    // Fresh copies on each read, as the settings file gives them.
    read: () => w.records.map((r) => ({ ...r })),
    write: (records) => {
      w.writes.push([...records]);
      w.records = [...records];
    },
    now: () => NOW,
    accountId: () => w.account,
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
    account: ACCOUNT,
    allowedTeamVaults: [],
    open: new Map([['lin-1', { kind: 'personal', path: '/v/home.conduit', unlocked: true, held: PASSWORD }]]),
  };
});

describe('granting trust', () => {
  it('with the master password records the vault as trusted by the signed-in account, unused yet, with no secret in the record', () => {
    const granted = grantTrust(deps(), { vaultId: 'lin-1', password: PASSWORD });
    const expected = { vaultId: 'lin-1', kind: 'personal', path: '/v/home.conduit', grantedAt: NOW, accountId: ACCOUNT, usedAt: null };
    expect(granted).toEqual(expected);
    expect(w.writes).toEqual([[expected]]);
    expect(JSON.stringify(w.writes)).not.toContain(PASSWORD);
  });

  it('in local mode records no account', () => {
    w.account = null;
    expect(grantTrust(deps(), { vaultId: 'lin-1', password: PASSWORD }).accountId).toBeNull();
  });

  it('again keeps one record for the vault, renewed, and leaves the other vaults trusted', () => {
    const other: TrustRecord = { vaultId: 'lin-2', kind: 'personal', path: '/v/work.conduit', grantedAt: 5, accountId: ACCOUNT, usedAt: null };
    w.records = [other, { vaultId: 'lin-1', kind: 'personal', path: '/v/old.conduit', grantedAt: 7, accountId: ACCOUNT, usedAt: null }];
    grantTrust(deps(), { vaultId: 'lin-1', password: PASSWORD });
    expect(w.records).toEqual([other, { vaultId: 'lin-1', kind: 'personal', path: '/v/home.conduit', grantedAt: NOW, accountId: ACCOUNT, usedAt: null }]);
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
    expect(grantTrust(deps(), { vaultId: 'team-1', password: undefined })).toEqual({ vaultId: 'team-1', kind: 'team', path: null, grantedAt: NOW, accountId: ACCOUNT, usedAt: null });
    grantTrust(deps(), { vaultId: 'team-2', password: 'typed anyway' });
    expect(w.records).toEqual([
      { vaultId: 'team-1', kind: 'team', path: null, grantedAt: NOW, accountId: ACCOUNT, usedAt: null },
      { vaultId: 'team-2', kind: 'team', path: null, grantedAt: NOW, accountId: ACCOUNT, usedAt: null },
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
  const home: TrustRecord = { vaultId: 'lin-1', kind: 'personal', path: '/v/home.conduit', grantedAt: 5, accountId: ACCOUNT, usedAt: null };
  const work: TrustRecord = { vaultId: 'lin-2', kind: 'personal', path: '/v/work.conduit', grantedAt: 6, accountId: ACCOUNT, usedAt: null };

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
    const home: TrustRecord = { vaultId: 'lin-1', kind: 'personal', path: '/v/home.conduit', grantedAt: 5, accountId: ACCOUNT, usedAt: null };
    const team: TrustRecord = { vaultId: 'team-1', kind: 'team', path: null, grantedAt: 6, accountId: ACCOUNT, usedAt: null };
    const work: TrustRecord = { vaultId: 'lin-2', kind: 'personal', path: '/v/work.conduit', grantedAt: 7, accountId: ACCOUNT, usedAt: null };
    expect(withTrustPathMoved([home, team, work], '/v/home.conduit', '/v/house.conduit')).toEqual([
      { ...home, path: '/v/house.conduit' },
      team,
      work,
    ]);
  });
});

describe('reading the stored trust records', () => {
  const home = { vaultId: 'lin-1', kind: 'personal', path: '/v/home.conduit', grantedAt: 5, accountId: ACCOUNT, usedAt: null };
  const team = { vaultId: 'team-1', kind: 'team', path: null, grantedAt: 6, accountId: ACCOUNT, usedAt: null };

  it('keeps well-formed records only, one per vault, and nothing but their six fields', () => {
    const raw = [
      home,
      { ...team, password: 'leak', key: 'x' },
      { vaultId: 'lin-1', kind: 'personal', path: '/v/again.conduit', grantedAt: 9, accountId: ACCOUNT, usedAt: null },
      { vaultId: '', kind: 'personal', path: '/v/a.conduit', grantedAt: 1, accountId: ACCOUNT, usedAt: null },
      { vaultId: 3, kind: 'personal', path: '/v/a.conduit', grantedAt: 1, accountId: ACCOUNT, usedAt: null },
      { vaultId: 'lin-3', kind: 'other', path: '/v/a.conduit', grantedAt: 1, accountId: ACCOUNT, usedAt: null },
      { vaultId: 'lin-4', kind: 'personal', path: 4, grantedAt: 1, accountId: ACCOUNT, usedAt: null },
      { vaultId: 'lin-5', kind: 'personal', path: '/v/a.conduit', grantedAt: 'soon', accountId: ACCOUNT, usedAt: null },
      { vaultId: 'lin-6', kind: 'personal', path: '/v/a.conduit', grantedAt: Number.NaN, accountId: ACCOUNT, usedAt: null },
      { vaultId: 'lin-9', kind: 'personal', path: '/v/a.conduit', grantedAt: 1, usedAt: null },
      { vaultId: 'lin-10', kind: 'personal', path: '/v/a.conduit', grantedAt: 1, accountId: 7, usedAt: null },
      { vaultId: 'lin-11', kind: 'personal', path: '/v/a.conduit', grantedAt: 1, accountId: ACCOUNT },
      { vaultId: 'lin-12', kind: 'personal', path: '/v/a.conduit', grantedAt: 1, accountId: ACCOUNT, usedAt: 'today' },
      { vaultId: 'lin-13', kind: 'personal', path: '/v/a.conduit', grantedAt: 1, accountId: ACCOUNT, usedAt: Number.POSITIVE_INFINITY },
      { vaultId: 'team-3', kind: 'team', path: null, grantedAt: 1, accountId: ACCOUNT },
      { vaultId: 'team-2', kind: 'team', path: '/v/a.conduit', grantedAt: 1, accountId: ACCOUNT, usedAt: null },
      null,
      'lin-7',
      [],
    ];
    expect(parseTrustRecords(raw)).toEqual([home, team]);
  });

  it('reads a missing or damaged value as no trusted vaults', () => {
    for (const raw of [undefined, null, 'x', 3, { vaultId: 'lin-1' }]) expect(parseTrustRecords(raw)).toEqual([]);
  });

  it('keeps a record granted in local mode, and one with a recorded use', () => {
    const local = { vaultId: 'lin-14', kind: 'personal', path: '/v/l.conduit', grantedAt: 2, accountId: null, usedAt: 3 };
    const usedTeam = { vaultId: 'team-4', kind: 'team', path: null, grantedAt: 2, accountId: ACCOUNT, usedAt: 4 };
    expect(parseTrustRecords([local, usedTeam])).toEqual([local, usedTeam]);
  });

  it('keeps a personal record with no file', () => {
    const noFile = { vaultId: 'lin-8', kind: 'personal', path: null, grantedAt: 2, accountId: ACCOUNT, usedAt: null };
    expect(parseTrustRecords([noFile])).toEqual([noFile]);
  });
});

describe('when trust ends by itself', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const GRANTED = NOW;
  const home: TrustRecord = { vaultId: 'lin-1', kind: 'personal', path: '/v/home.conduit', grantedAt: GRANTED, accountId: ACCOUNT, usedAt: null };
  const team: TrustRecord = { vaultId: 'team-1', kind: 'team', path: null, grantedAt: GRANTED, accountId: ACCOUNT, usedAt: null };
  const ctx = (over: Partial<ReviewContext> = {}): ReviewContext => ({ now: GRANTED, accountId: ACCOUNT, ...over });

  it('30 days with no agent use ends it; 29 days do not', () => {
    expect(trustEndCause(home, ctx({ now: GRANTED + 29 * DAY }))).toBeNull();
    expect(trustEndCause(home, ctx({ now: GRANTED + 30 * DAY - 1 }))).toBeNull();
    expect(trustEndCause(home, ctx({ now: GRANTED + 30 * DAY }))).toBe('unused');
    expect(trustEndCause(home, ctx({ now: GRANTED + 400 * DAY }))).toBe('unused');
  });

  it('counts the 30 days from the last agent use', () => {
    const used = { ...home, usedAt: GRANTED + 20 * DAY };
    expect(trustEndCause(used, ctx({ now: GRANTED + 49 * DAY }))).toBeNull();
    expect(trustEndCause(used, ctx({ now: GRANTED + 50 * DAY }))).toBe('unused');
  });

  it('counts from the grant when trust was granted again after the last use', () => {
    const regranted = { ...home, grantedAt: GRANTED + 10 * DAY, usedAt: GRANTED };
    expect(trustEndCause(regranted, ctx({ now: GRANTED + 39 * DAY }))).toBeNull();
    expect(trustEndCause(regranted, ctx({ now: GRANTED + 40 * DAY }))).toBe('unused');
  });

  it('ends it when the clock reads more than a day before the last use: the time is unclear', () => {
    expect(trustEndCause(home, ctx({ now: GRANTED - DAY }))).toBeNull();
    expect(trustEndCause(home, ctx({ now: GRANTED - DAY - 1 }))).toBe('unused');
    const used = { ...home, usedAt: GRANTED + 5 * DAY };
    expect(trustEndCause(used, ctx({ now: GRANTED + 4 * DAY }))).toBeNull();
    expect(trustEndCause(used, ctx({ now: GRANTED + 4 * DAY - 1 }))).toBe('unused');
  });

  it('signing out, or another account signing in, ends it', () => {
    expect(trustEndCause(home, ctx({ accountId: null }))).toBe('sign-out');
    expect(trustEndCause(home, ctx({ accountId: 'user-b' }))).toBe('sign-out');
    expect(trustEndCause(home, ctx({ accountId: ACCOUNT }))).toBeNull();
  });

  it('trust granted in local mode lasts while no account signs in', () => {
    const local = { ...home, accountId: null };
    expect(trustEndCause(local, ctx({ accountId: null }))).toBeNull();
    expect(trustEndCause(local, ctx({ accountId: ACCOUNT }))).toBe('sign-out');
  });

  it('checks no account while the sign-in is still starting', () => {
    expect(trustEndCause(home, ctx({ accountId: undefined }))).toBeNull();
    expect(trustEndCause({ ...home, accountId: null }, ctx({ accountId: undefined }))).toBeNull();
  });

  it('never ends team trust by itself: a team setting that is unknown or not read yet ends nothing', () => {
    expect(trustEndCause(team, ctx())).toBeNull();
    expect(trustEndCause(team, ctx({ now: GRANTED + 29 * DAY }))).toBeNull();
  });

  it('names the sign-out before no use', () => {
    const old = GRANTED + 31 * DAY;
    expect(trustEndCause(team, ctx({ now: old, accountId: null }))).toBe('sign-out');
    expect(trustEndCause(team, ctx({ now: old }))).toBe('unused');
  });
});

describe('ending trust', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const HOUR = 60 * 60 * 1000;
  const home: TrustRecord = { vaultId: 'lin-1', kind: 'personal', path: '/v/home.conduit', grantedAt: NOW, accountId: ACCOUNT, usedAt: null };
  const work: TrustRecord = { vaultId: 'lin-2', kind: 'personal', path: '/v/work.conduit', grantedAt: NOW - 25 * DAY, accountId: ACCOUNT, usedAt: null };
  const team: TrustRecord = { vaultId: 'team-1', kind: 'team', path: null, grantedAt: NOW, accountId: ACCOUNT, usedAt: null };
  const ctx = (over: Partial<ReviewContext> = {}): ReviewContext => ({ now: NOW, accountId: ACCOUNT, ...over });

  it('by a rule removes the matching records in one write and says which', () => {
    w.records = [home, work, team];
    expect(endTrust(deps(), (r) => r.kind === 'personal')).toEqual([home, work]);
    expect(w.records).toEqual([team]);
    expect(w.writes).toHaveLength(1);
  });

  it('that matches nothing writes nothing', () => {
    w.records = [home];
    expect(endTrust(deps(), (r) => r.vaultId === 'lin-9')).toEqual([]);
    expect(w.writes).toEqual([]);
  });

  it('on review ends every record a rule ends, with its cause, and keeps the rest', () => {
    w.records = [home, work, team];
    const ended = reviewTrust(deps(), ctx({ now: NOW + 5 * DAY }));
    expect(ended).toEqual([{ record: work, cause: 'unused' }]);
    expect(w.records).toEqual([home, team]);
    expect(w.writes).toHaveLength(1);
  });

  it('on review with every record still trusted writes nothing', () => {
    w.records = [home, work];
    expect(reviewTrust(deps(), ctx({ now: NOW + 4 * DAY }))).toEqual([]);
    expect(w.writes).toEqual([]);
  });
});

describe('recording agent use', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const HOUR = 60 * 60 * 1000;
  const home: TrustRecord = { vaultId: 'lin-1', kind: 'personal', path: '/v/home.conduit', grantedAt: NOW, accountId: ACCOUNT, usedAt: null };
  const work: TrustRecord = { vaultId: 'lin-2', kind: 'personal', path: '/v/work.conduit', grantedAt: NOW, accountId: ACCOUNT, usedAt: null };

  it('stamps each named trusted vault with the time, in one write', () => {
    w.records = [home, work];
    expect(noteTrustUse(deps(), ['lin-1', 'lin-2', 'lin-9'], NOW + 2 * DAY)).toBe(true);
    expect(w.records).toEqual([{ ...home, usedAt: NOW + 2 * DAY }, { ...work, usedAt: NOW + 2 * DAY }]);
    expect(w.writes).toHaveLength(1);
  });

  it('writes at most once an hour for a vault', () => {
    w.records = [{ ...home, usedAt: NOW }];
    expect(noteTrustUse(deps(), ['lin-1'], NOW + HOUR - 1)).toBe(false);
    expect(noteTrustUse(deps(), ['lin-1'], NOW - 5)).toBe(false);
    expect(w.writes).toEqual([]);
    expect(noteTrustUse(deps(), ['lin-1'], NOW + HOUR)).toBe(true);
    expect(w.records).toEqual([{ ...home, usedAt: NOW + HOUR }]);
  });

  it('counts the hour from the grant before the first use', () => {
    w.records = [home];
    expect(noteTrustUse(deps(), ['lin-1'], NOW + HOUR - 1)).toBe(false);
    expect(noteTrustUse(deps(), ['lin-1'], NOW + HOUR)).toBe(true);
  });

  it('never brings back trust that 30 days without use already ended', () => {
    w.records = [home];
    expect(noteTrustUse(deps(), ['lin-1'], NOW + 30 * DAY)).toBe(false);
    expect(w.records).toEqual([home]);
    expect(noteTrustUse(deps(), ['lin-1'], NOW + 30 * DAY - 1)).toBe(true);
  });

  it('of no trusted vault writes nothing', () => {
    w.records = [home];
    expect(noteTrustUse(deps(), [], NOW + DAY)).toBe(false);
    expect(noteTrustUse(deps(), ['lin-9'], NOW + DAY)).toBe(false);
    expect(w.writes).toEqual([]);
  });
});
