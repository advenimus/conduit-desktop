// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { silenceConsole } from './sync-fakes.js';
import {
  encodeStartupVaults,
  parseStartupVaults,
  planStartupVaults,
  type StartupPlanInput,
  savedUnlockLineages,
  withStartupAdded,
  withStartupRemoved,
} from '../startup-plan.js';
import { vaultDisplayName } from '../startup-vault-core.js';

const WORK = { kind: 'personal' as const, path: '/v/Work.conduit', lineageId: 'L1' };
const HOME = { kind: 'personal' as const, path: '/v/Home.conduit', lineageId: 'L2' };
const TEAM = { kind: 'team' as const, teamVaultId: 't1' };

beforeEach(() => silenceConsole());

describe('the startup vaults setting', () => {
  it('reads the one-vault forms saved before several vaults could open at start', () => {
    expect(parseStartupVaults(null)).toBeNull();
    expect(parseStartupVaults(undefined)).toBeNull();
    expect(parseStartupVaults({ kind: 'hub' })).toEqual([]);
    expect(parseStartupVaults(WORK)).toEqual([WORK]);
    expect(parseStartupVaults(TEAM)).toEqual([TEAM]);
  });

  it('reads a list in order, once per vault, and drops the items it cannot read', () => {
    expect(parseStartupVaults([WORK, TEAM, HOME])).toEqual([WORK, TEAM, HOME]);
    expect(parseStartupVaults([WORK, { ...WORK }, TEAM, { ...TEAM }])).toEqual([WORK, TEAM]);
    expect(parseStartupVaults([WORK, { ...HOME, path: WORK.path }])).toEqual([WORK]);
    expect(parseStartupVaults([HOME, { ...WORK, lineageId: 'L2' }])).toEqual([HOME]);
    expect(parseStartupVaults([{ kind: 'hub' }, { kind: 'personal', path: 'rel.conduit' }, 'x', WORK])).toEqual([WORK]);
    expect(parseStartupVaults([])).toEqual([]);
    const otherTeam = { kind: 'team' as const, teamVaultId: 't2' };
    const unsaved = { kind: 'personal' as const, path: '/v/A.conduit', lineageId: null };
    const alsoUnsaved = { kind: 'personal' as const, path: '/v/B.conduit', lineageId: null };
    expect(parseStartupVaults([TEAM, WORK, otherTeam, unsaved, alsoUnsaved])).toEqual([TEAM, WORK, otherTeam, unsaved, alsoUnsaved]);
  });

  it('writes the one-vault forms for none or one vault, so a setting from before reads back the same', () => {
    expect(encodeStartupVaults(null)).toBeNull();
    expect(encodeStartupVaults([])).toEqual({ kind: 'hub' });
    expect(encodeStartupVaults([WORK])).toEqual(WORK);
    expect(encodeStartupVaults([WORK, TEAM])).toEqual([WORK, TEAM]);
    for (const list of [null, [], [WORK], [TEAM], [WORK, TEAM, HOME]]) expect(parseStartupVaults(encodeStartupVaults(list))).toEqual(list);
  });
});

describe('changing the startup vaults', () => {
  it('adds a vault at the end, once, and turns the Vault Hub or the last team vault rule into a list', () => {
    expect(withStartupAdded(null, WORK)).toEqual([WORK]);
    expect(withStartupAdded([], WORK)).toEqual([WORK]);
    expect(withStartupAdded([WORK], TEAM)).toEqual([WORK, TEAM]);
    expect(withStartupAdded([WORK, TEAM], { ...WORK, lineageId: 'L9' })).toEqual([{ ...WORK, lineageId: 'L9' }, TEAM]);
  });

  it('removes one vault and keeps the others in order', () => {
    expect(withStartupRemoved([WORK, TEAM, HOME], TEAM)).toEqual([WORK, HOME]);
    expect(withStartupRemoved([WORK, HOME], { kind: 'personal', path: HOME.path, lineageId: null })).toEqual([WORK]);
    expect(withStartupRemoved([WORK], HOME)).toEqual([WORK]);
    expect(withStartupRemoved(null, WORK)).toBeNull();
  });

  it('lists the lineages whose saved unlock may stay', () => {
    expect(savedUnlockLineages([HOME])).toEqual(['L2']);
    expect(savedUnlockLineages([WORK, TEAM, { kind: 'personal', path: '/v/New.conduit', lineageId: null }, HOME])).toEqual(['L1', 'L2']);
    expect(savedUnlockLineages(null)).toEqual([]);
  });
});

type Facts = { fileExists?: boolean; lineageMatches?: boolean; entryExists?: boolean; alreadyOpen?: boolean };

function plan(over: Partial<StartupPlanInput> & { facts?: Record<string, Facts>; openTeams?: string[] } = {}) {
  const { facts = {}, openTeams = [], ...rest } = over;
  return planStartupVaults({
    skipRequested: false,
    startup: [WORK],
    lastVaultType: null,
    launchHasUrl: false,
    storeUsable: true,
    rearmed: null,
    personalFacts: (item) => ({ fileExists: true, lineageMatches: true, entryExists: true, alreadyOpen: false, ...facts[item.path] }),
    teamOpen: (id) => openTeams.includes(id),
    ...rest,
  });
}

describe('the start plan with one vault keeps the plan of a single startup vault', () => {
  it('opens a vault with a saved unlock automatically, and asks for one without', () => {
    expect(plan()).toEqual({ plan: { kind: 'personal', path: WORK.path, name: 'Work', auto: true, vaultId: 'L1' }, autoVaultIds: ['L1'] });
    expect(plan({ facts: { [WORK.path]: { entryExists: false } } })).toEqual({
      plan: { kind: 'personal', path: WORK.path, name: 'Work', auto: false, vaultId: 'L1' },
      autoVaultIds: [],
    });
  });

  it('a team vault, the Vault Hub, the last team vault rule and a missing file', () => {
    expect(plan({ startup: [TEAM] }).plan).toEqual({ kind: 'team', teamVaultId: 't1' });
    expect(plan({ startup: [] }).plan).toEqual({ kind: 'hub' });
    expect(plan({ startup: null })).toEqual({ plan: { kind: 'automatic' }, autoVaultIds: [] });
    expect(plan({ facts: { [WORK.path]: { fileExists: false } } })).toEqual({
      plan: { kind: 'hub', missing: { fileName: 'Work.conduit', path: WORK.path } },
      autoVaultIds: [],
    });
  });

  it('the escape hatch names the one vault it skipped', () => {
    expect(plan({ skipRequested: true })).toEqual({ plan: { kind: 'hub', skipped: { name: 'Work' } }, autoVaultIds: [] });
    expect(plan({ skipRequested: true, startup: [TEAM] }).plan).toEqual({ kind: 'hub', skipped: { name: null } });
    expect(plan({ skipRequested: true, startup: null, lastVaultType: 'team' }).plan).toEqual({ kind: 'hub', skipped: { name: null } });
    expect(plan({ skipRequested: true, startup: null, lastVaultType: 'personal' }).plan).toEqual({ kind: 'hub' });
    expect(plan({ skipRequested: true, startup: [] }).plan).toEqual({ kind: 'hub' });
  });
});

const NOTES = { kind: 'personal' as const, path: '/v/Notes.conduit', lineageId: 'L3' };
const step = (item: typeof WORK, auto: boolean) => ({ kind: 'personal', path: item.path, name: vaultDisplayName(item.path), auto, vaultId: item.lineageId });

describe('the start plan with several vaults', () => {
  it('opens each vault set to open at start, every saved unlock first, then team vaults, then each vault that asks for its password', () => {
    const facts = { [HOME.path]: { entryExists: false } };
    expect(plan({ startup: [HOME, TEAM, WORK, NOTES], facts })).toEqual({
      plan: { kind: 'several', steps: [step(WORK, true), step(NOTES, true), TEAM, step(HOME, false)], missing: [] },
      autoVaultIds: ['L1', 'L3'],
    });
  });

  it('a vault without a usable saved unlock asks for its own password; the others still unlock by themselves', () => {
    for (const facts of [{ entryExists: false }, { lineageMatches: false }]) {
      expect(plan({ startup: [WORK, HOME], facts: { [WORK.path]: facts } })).toEqual({
        plan: { kind: 'several', steps: [step(HOME, true), step(WORK, false)], missing: [] },
        autoVaultIds: ['L2'],
      });
    }
    const noLineage = { ...WORK, lineageId: null };
    expect(plan({ startup: [noLineage, HOME] }).plan).toEqual({ kind: 'several', steps: [step(HOME, true), step(noLineage as never, false)], missing: [] });
  });

  it('nothing unlocks by itself when the start carries a link or the secret store is not usable', () => {
    for (const over of [{ launchHasUrl: true }, { storeUsable: false }]) {
      expect(plan({ startup: [WORK, HOME], ...over })).toEqual({ plan: { kind: 'several', steps: [step(WORK, false), step(HOME, false)], missing: [] }, autoVaultIds: [] });
    }
  });

  it('a missing file is listed and the other vaults still open', () => {
    expect(plan({ startup: [WORK, HOME], facts: { [WORK.path]: { fileExists: false } } }).plan).toEqual({
      kind: 'several',
      steps: [step(HOME, true)],
      missing: [{ fileName: 'Work.conduit', path: WORK.path }],
    });
    expect(plan({ startup: [WORK, HOME], facts: { [WORK.path]: { fileExists: false }, [HOME.path]: { fileExists: false } } }).plan).toMatchObject({ kind: 'several', steps: [] });
  });

  it('a vault already open is left alone', () => {
    expect(plan({ startup: [WORK, HOME, TEAM], facts: { [HOME.path]: { alreadyOpen: true } }, openTeams: ['t1'] })).toEqual({
      plan: { kind: 'personal', path: WORK.path, name: 'Work', auto: true, vaultId: 'L1' },
      autoVaultIds: ['L1'],
    });
    expect(plan({ startup: [WORK, TEAM], facts: { [WORK.path]: { alreadyOpen: true } }, openTeams: ['t1'] })).toEqual({ plan: { kind: 'hub' }, autoVaultIds: [] });
  });

  it('the escape hatch skips them all', () => {
    expect(plan({ startup: [WORK, HOME, TEAM], skipRequested: true })).toEqual({ plan: { kind: 'hub', skipped: { name: null } }, autoVaultIds: [] });
  });

  it('after a close, only the vaults that opened by themselves and were not locked since are planned again', () => {
    expect(plan({ startup: [WORK, TEAM, HOME, NOTES], rearmed: new Set(['L2', 'L3']), facts: { [NOTES.path]: { entryExists: false } } })).toEqual({
      plan: { kind: 'several', steps: [step(HOME, true), step(NOTES, false)], missing: [] },
      autoVaultIds: ['L2'],
    });
    expect(plan({ startup: [WORK, TEAM, { ...HOME, lineageId: null }], rearmed: new Set(['L1']) }).plan).toEqual({ kind: 'personal', path: WORK.path, name: 'Work', auto: true, vaultId: 'L1' });
    expect(plan({ startup: [WORK, TEAM], rearmed: new Set() }).plan).toEqual({ kind: 'hub' });
  });
});
