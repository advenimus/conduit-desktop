// @vitest-environment node
// What a start makes of the agent settings in the file, case by case. The settings tests in
// ipc/__tests__ run the same through the app; these hold each condition alone.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { givesNothingNew, newRulesKey, oldRulesVerdict, openRulesKey, rulesNote, rulesTag, rulesVerdict, SAFE_AGENT_RULES, type AgentRules, type RulesKey } from '../agent-rules-seal.js';
import { fakeSecureStore, type FakeSecureStore } from '../secure-store/__tests__/fake-secure-store.js';

const KEY = Buffer.alloc(32, 9);
const TRUST = { vaultId: 'v1', kind: 'personal', path: '/vaults/work.conduit', grantedAt: 1, accountId: null, usedAt: null } as const;
const ASKS_FOR_CHANGES: AgentRules = { ...SAFE_AGENT_RULES, external_agent_mode: 'ask_for_changes' };

const found: RulesKey = { key: KEY, made: false, storeUsable: true };
const made: RulesKey = { key: KEY, made: true, storeUsable: true };
const noStore: RulesKey = { key: null, made: false, storeUsable: false };

const widened: ReadonlyArray<readonly [string, Partial<AgentRules>]> = [
  ['external agents are allowed', { allow_external_agents: true }],
  ['a vault is trusted', { trusted_vaults: [TRUST] }],
  ['external agents are in Full auto', { external_agent_mode: 'full_auto' }],
  ['new chats start in Full auto', { chat_approval_mode: 'full_auto' }],
  ['Full auto is allowed', { full_auto_allowed: true }],
];

describe('a change of the rules', () => {
  const OTHER_TRUST = { ...TRUST, vaultId: 'v2', path: '/vaults/clinic.conduit' } as const;

  it.each<[string, Partial<AgentRules>, Partial<AgentRules>]>([
    ['external agents turned on', {}, { allow_external_agents: true }],
    ['Full auto allowed', {}, { full_auto_allowed: true }],
    ['external agents from asking for all to asking for changes', { external_agent_mode: 'ask' }, { external_agent_mode: 'ask_for_changes' }],
    ['external agents from asking for changes to Full auto', { external_agent_mode: 'ask_for_changes' }, { external_agent_mode: 'full_auto' }],
    ['new chats from asking for changes to Full auto', { chat_approval_mode: 'ask_for_changes' }, { chat_approval_mode: 'full_auto' }],
    ['new chats to Full auto from no mode saved, which asks for changes', { chat_approval_mode: undefined }, { chat_approval_mode: 'full_auto' }],
    ['new chats from asking for all to no mode saved', { chat_approval_mode: 'ask' }, { chat_approval_mode: undefined }],
    ['a vault trusted', {}, { trusted_vaults: [TRUST] }],
    ['one trusted vault in place of another', { trusted_vaults: [TRUST] }, { trusted_vaults: [OTHER_TRUST] }],
  ])('gives something new one way, and nothing the other way: %s', (_what, less, more) => {
    const [narrow, wide] = [{ ...SAFE_AGENT_RULES, ...less }, { ...SAFE_AGENT_RULES, ...more }];
    expect(givesNothingNew(narrow, wide)).toBe(false);
    expect(givesNothingNew(wide, narrow)).toBe(narrow.trusted_vaults.length === 0);
    expect(givesNothingNew(wide, wide)).toBe(true);
  });
});

describe('rules changed outside the app', () => {
  it.each(widened)('are reset, and the user is told, when all the change says is that %s', (_what, change) => {
    expect(rulesVerdict({ ...SAFE_AGENT_RULES, ...change }, 'not the tag', found)).toEqual({ rules: SAFE_AGENT_RULES, reset: 'changed', write: true, keepFile: false });
  });

  it('are reset, and nothing is said, when they widen nothing', () => {
    expect(rulesVerdict(ASKS_FOR_CHANGES, 'not the tag', found)).toEqual({ rules: SAFE_AGENT_RULES, reset: null, write: true, keepFile: false });
  });

  it('are written again with a tag when they already read as the safe ones', () => {
    expect(rulesVerdict(SAFE_AGENT_RULES, 'not the tag', found)).toEqual({ rules: SAFE_AGENT_RULES, reset: null, write: true, keepFile: false });
  });

  it('are not adopted by a key that was there before, though they carry no tag', () => {
    expect(rulesVerdict(ASKS_FOR_CHANGES, undefined, found).rules).toEqual(SAFE_AGENT_RULES);
  });

  it('are not adopted by a key just made when they carry a tag from elsewhere', () => {
    expect(rulesVerdict(ASKS_FOR_CHANGES, 'not the tag', made).rules).toEqual(SAFE_AGENT_RULES);
  });
});

describe('rules that carry their tag', () => {
  it('are kept as they are, with nothing to write', () => {
    expect(rulesVerdict(ASKS_FOR_CHANGES, rulesTag(KEY, ASKS_FOR_CHANGES), found)).toEqual({ rules: ASKS_FOR_CHANGES, reset: null, write: false, keepFile: false });
  });

  it('are written again when Full auto was locked since they were tagged', () => {
    const allowed = { ...ASKS_FOR_CHANGES, full_auto_allowed: true };
    expect(rulesVerdict(ASKS_FOR_CHANGES, rulesTag(KEY, allowed), found)).toEqual({ rules: ASKS_FOR_CHANGES, reset: null, write: true, keepFile: false });
  });

  it('are tagged on the first start when a new install would do as much', () => {
    expect(rulesVerdict(ASKS_FOR_CHANGES, undefined, made)).toEqual({ rules: ASKS_FOR_CHANGES, reset: null, write: true, keepFile: false });
  });
});

describe('a start that gets no key', () => {
  it.each([
    ['a key store works', { key: null, made: false, storeUsable: true }, undefined, 'key_lost'],
    ['a key is saved', { ...noStore, keySaved: true }, undefined, 'key_waiting'],
    ['the rules were tagged', noStore, 'a tag', 'key_waiting'],
  ])('leaves the file alone when %s', (_what, opened, tag, reset) => {
    const stored = { ...SAFE_AGENT_RULES, allow_external_agents: true };
    expect(rulesVerdict(stored, tag, opened)).toEqual({ rules: SAFE_AGENT_RULES, reset, write: false, keepFile: true });
  });

  it.each([
    ['widen nothing and are the safe ones already', SAFE_AGENT_RULES, null, false],
    ['widen nothing but are not the safe ones', ASKS_FOR_CHANGES, null, true],
    ['widen', { ...SAFE_AGENT_RULES, allow_external_agents: true }, 'no_key_store', true],
  ] as const)('where none ever did, resets rules that %s', (_what, stored, reset, write) => {
    expect(rulesVerdict(stored, undefined, noStore)).toEqual({ rules: SAFE_AGENT_RULES, reset, write, keepFile: false });
  });
});

describe('the settings of a build with no lock on Full auto', () => {
  const never = async () => false;
  const saysAllowed = { ...SAFE_AGENT_RULES, full_auto_allowed: true };

  it('take no word from the file that Full auto is allowed, while the key does not open', async () => {
    const opened = { key: null, made: false, storeUsable: true };
    expect(await oldRulesVerdict(saysAllowed, 'a tag', opened, false, never)).toEqual({ rules: SAFE_AGENT_RULES, reset: null, write: true, keepFile: true });
  });

  it('wait for the key, and say so, when the key store gave none at this start', async () => {
    const widens = { ...SAFE_AGENT_RULES, allow_external_agents: true };
    expect(await oldRulesVerdict(widens, 'a tag', { ...noStore, keySaved: true }, false, never)).toEqual({ rules: SAFE_AGENT_RULES, reset: 'key_waiting', write: true, keepFile: true });
  });

  it('take no word from the file either when their tag is wrong', async () => {
    expect(await oldRulesVerdict(saysAllowed, 'a tag', found, false, never)).toEqual({ rules: SAFE_AGENT_RULES, reset: null, write: true, keepFile: false });
  });

  it('tell the user when rules with a wrong tag widened something', async () => {
    const verdict = await oldRulesVerdict({ ...SAFE_AGENT_RULES, allow_external_agents: true }, 'a tag', found, false, never);
    expect(verdict.reset).toBe('changed');
  });
});

describe('the rules key', () => {
  let dir: string;
  let store: FakeSecureStore;
  let usable: () => Promise<boolean>;
  const deps = () => ({ secureStore: store, storeUsable: () => usable(), keyFile: () => path.join(dir, 'keys', 'rules.key') });
  const failing = async (): Promise<boolean> => {
    throw new Error('no key store service');
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-rules-key-'));
    store = fakeSecureStore();
    usable = async () => true;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('is made once and opened after that', async () => {
    const first = await openRulesKey(deps());
    expect(first).toEqual({ key: expect.any(Buffer), made: true, storeUsable: true });
    expect(await openRulesKey(deps())).toEqual({ key: first.key, made: false, storeUsable: true });
  });

  it('says whether one is saved where no key store protects secrets', async () => {
    usable = async () => false;
    expect(await openRulesKey(deps())).toEqual({ key: null, made: false, storeUsable: false, keySaved: false });
  });

  it('is none when the key store cannot be asked', async () => {
    usable = failing;
    expect(await openRulesKey(deps())).toEqual({ key: null, made: false, storeUsable: false });
  });

  it('is none when it cannot be sealed, though the key store works', async () => {
    store.encryptFails = true;
    expect(await openRulesKey(deps())).toEqual({ key: null, made: false, storeUsable: true });
  });

  it.each([
    ['the key store protects nothing', async () => false],
    ['the key store cannot be asked', failing],
  ])('is not replaced when %s', async (_what, asked) => {
    await openRulesKey(deps());
    const saved = fs.readFileSync(deps().keyFile());
    usable = asked;
    expect(await newRulesKey(deps())).toBeNull();
    expect(fs.readFileSync(deps().keyFile())).toEqual(saved);
  });
});

describe('what the user is told', () => {
  it('speaks of older copies only when the key could not be replaced', () => {
    expect(rulesNote('changed').message).toMatch(/Turn on what you need in Settings\.$/);
    expect(rulesNote('changed', true).message).toContain('could not make a new key');
  });
});
