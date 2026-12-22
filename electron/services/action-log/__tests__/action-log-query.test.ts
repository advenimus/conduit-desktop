// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { NO_VAULT, PAGE_MAX, pageOfActivity, parseActivityFilter } from '../action-log-query.js';
import { buildActionRecord, type ActionFacts, type ActionRecord, type RecordVault } from '../action-record.js';

const WORK: RecordVault = { id: '/v/work.conduit', name: 'work', kind: 'personal' };
const TEAM: RecordVault = { id: 'tv-1', name: 'Clinic', kind: 'team' };

function record(id: string, at: number, over: { vault?: RecordVault | null; agent?: string | null; user?: string | null } = {}): ActionRecord {
  return buildActionRecord({
    id, at, durationMs: 1, userId: over.user === undefined ? 'user-1' : over.user, caller: 'outside',
    agentName: over.agent === undefined ? 'Claude Code' : over.agent, requestType: 'EntryList', toolClass: 'look',
    vault: over.vault === undefined ? WORK : over.vault, asset: null, summary: null, approvals: [], outcome: { type: 'Success', payload: null },
  });
}

const viewer = { userId: 'user-1', openVaultIds: new Set([WORK.id, TEAM.id]) };
const all = { vaultId: null, agent: null, provider: null, outcome: null, asked: false, kind: null, chatId: null, search: '', offset: 0, limit: 50 };
const ids = (page: { items: readonly ActionRecord[] }) => page.items.map((r) => r.id);

describe('a page of agent activity', () => {
  it('lists newest first with the total', () => {
    const page = pageOfActivity([record('a', 1), record('b', 3), record('c', 2)], all, viewer);
    expect(ids(page)).toEqual(['b', 'c', 'a']);
    expect(page.total).toBe(3);
  });

  it('keeps actions of the same moment in the order they came', () => {
    const records = [record('a', 5), record('b', 7), record('c', 5), record('d', 7), record('e', 6)];
    expect(ids(pageOfActivity(records, all, viewer))).toEqual(['b', 'd', 'e', 'a', 'c']);
  });

  it('pages a long log', () => {
    const records = Array.from({ length: 7 }, (_, i) => record(`r${i}`, i));
    expect(ids(pageOfActivity(records, { ...all, offset: 2, limit: 3 }, viewer))).toEqual(['r4', 'r3', 'r2']);
    expect(pageOfActivity(records, { ...all, offset: 6, limit: 3 }, viewer)).toMatchObject({ total: 7, items: [{ id: 'r0' }] });
  });

  it('filters by vault, including actions with no vault open', () => {
    const records = [record('w', 1), record('t', 2, { vault: TEAM }), record('n', 3, { vault: null })];
    expect(ids(pageOfActivity(records, { ...all, vaultId: TEAM.id }, viewer))).toEqual(['t']);
    expect(ids(pageOfActivity(records, { ...all, vaultId: NO_VAULT }, viewer))).toEqual(['n']);
    expect(NO_VAULT).toBe('');
  });

  it('filters by agent name, an unnamed one included', () => {
    const records = [record('c', 1), record('x', 2, { agent: 'Codex' }), record('u', 3, { agent: null })];
    expect(ids(pageOfActivity(records, { ...all, agent: 'Codex' }, viewer))).toEqual(['x']);
    expect(ids(pageOfActivity(records, { ...all, agent: '' }, viewer))).toEqual(['u']);
  });

  it('offers the vaults and agents seen, for the filters', () => {
    const records = [record('a', 1), record('b', 2, { vault: TEAM, agent: 'Codex' }), record('c', 3, { vault: null, agent: null })];
    const page = pageOfActivity(records, { ...all, vaultId: TEAM.id }, viewer);
    expect(page.vaults).toEqual([{ id: TEAM.id, name: 'Clinic' }, { id: WORK.id, name: 'work' }]);
    expect(page.agents).toEqual(['', 'Claude Code', 'Codex']);
  });

  it('lists the vaults by name', () => {
    const zed = { id: 'z', name: 'Zed', kind: 'personal' as const };
    const page = pageOfActivity([record('a', 1, { vault: TEAM }), record('b', 2, { vault: zed }), record('c', 3)], all, { ...viewer, openVaultIds: new Set(['z', TEAM.id, WORK.id]) });
    expect(page.vaults.map((v) => v.name)).toEqual(['Clinic', 'work', 'Zed']);
  });

  it('names a vault by its newest record', () => {
    const renamed = { ...WORK, name: 'work (new)' };
    expect(pageOfActivity([record('a', 1), record('b', 2, { vault: renamed })], all, viewer).vaults).toEqual([{ id: WORK.id, name: 'work (new)' }]);
  });

  it('hides a locked vault\'s activity and says how much is hidden', () => {
    const records = [record('w', 1), record('t', 2, { vault: TEAM })];
    const page = pageOfActivity(records, all, { userId: 'user-1', openVaultIds: new Set([WORK.id]) });
    expect(ids(page)).toEqual(['w']);
    expect(page.hiddenLocked).toBe(1);
    expect(page.vaults).toEqual([{ id: WORK.id, name: 'work' }]);
    expect(pageOfActivity(records, { ...all, vaultId: TEAM.id }, { userId: 'user-1', openVaultIds: new Set() }).items).toEqual([]);
  });

  it('shows only the signed-in account\'s activity, and local mode\'s only to local mode', () => {
    const records = [record('mine', 1), record('theirs', 2, { user: 'user-2' }), record('local', 3, { user: null })];
    expect(ids(pageOfActivity(records, all, viewer))).toEqual(['mine']);
    expect(ids(pageOfActivity(records, all, { ...viewer, userId: null }))).toEqual(['local']);
    expect(pageOfActivity(records, all, viewer).hiddenLocked).toBe(0);
  });
});

describe('the filters of the Agent activity view', () => {
  const chatRecord = (id: string, at: number, chat: { id: string; name: string; provider: 'claude' | 'codex' }, over: Partial<ActionFacts> = {}) =>
    buildActionRecord({
      id, at, durationMs: 1, userId: 'user-1', caller: 'conduit', agentName: 'Claude', requestType: 'TerminalExecute', toolClass: 'act',
      vault: WORK, asset: { id: 'e1', name: 'web-01', session_id: null }, summary: 'df -h', approvals: [], outcome: { type: 'Success', payload: null },
      chat, ...over,
    });
  const FIX = { id: 'c1', name: 'Fix the disk', provider: 'claude' as const };
  const NIGHT = { id: 'c2', name: 'Nightly check', provider: 'codex' as const };
  const asked = { kind: 'answer' as const, choice: 'once' as const, asked: { kind: 'normal' as const, about: 'tool_call' as const, mode: 'ask' as const } };
  const records = [
    chatRecord('a', 1, FIX),
    chatRecord('b', 2, NIGHT, { requestType: 'MemorySave', summary: null }),
    chatRecord('c', 3, FIX, { approvals: [asked] }),
    chatRecord('d', 4, FIX, { outcome: { type: 'Error', payload: { code: 'APPROVAL_DENIED' } }, approvals: [{ kind: 'answer', choice: 'deny' }] }),
    chatRecord('e', 5, NIGHT, { requestType: 'CredentialGet', summary: null, outcome: { type: 'Error', payload: { code: 'VAULT_LOCKED' } } }),
  ];
  const scheduled = { ...viewer, chats: new Map([['c2', { title: 'Nightly check (run)', scheduled: true }]]) };

  it('filters by provider', () => {
    expect(ids(pageOfActivity(records, { ...all, provider: 'codex' }, viewer))).toEqual(['e', 'b']);
  });

  it('filters by outcome, and by whether the user was asked', () => {
    expect(ids(pageOfActivity(records, { ...all, outcome: 'allowed' }, viewer))).toEqual(['c', 'b', 'a']);
    expect(ids(pageOfActivity(records, { ...all, outcome: 'denied' }, viewer))).toEqual(['d']);
    expect(ids(pageOfActivity(records, { ...all, outcome: 'blocked' }, viewer))).toEqual(['e']);
    expect(ids(pageOfActivity(records, { ...all, asked: true }, viewer))).toEqual(['d', 'c']);
  });

  it('filters by kind, a scheduled chat counting as a schedule action', () => {
    expect(ids(pageOfActivity(records, { ...all, kind: 'memory' }, viewer))).toEqual(['b']);
    expect(ids(pageOfActivity(records, { ...all, kind: 'secret' }, viewer))).toEqual(['e']);
    expect(ids(pageOfActivity(records, { ...all, kind: 'schedule' }, scheduled))).toEqual(['e', 'b']);
  });

  it('filters by chat', () => {
    expect(ids(pageOfActivity(records, { ...all, chatId: 'c2' }, viewer))).toEqual(['e', 'b']);
  });

  it('searches every word in the action, the asset, the vault, the agent and the chat', () => {
    expect(ids(pageOfActivity(records, { ...all, search: 'df web-01' }, viewer))).toEqual(['d', 'c', 'a']);
    expect(ids(pageOfActivity(records, { ...all, search: 'NIGHTLY' }, viewer))).toEqual(['e', 'b']);
    expect(ids(pageOfActivity(records, { ...all, search: 'nothing-like-this' }, viewer))).toEqual([]);
  });

  it('gives each item its kinds, its outcome, whether it asked, and its chat as it is now', () => {
    const [e] = pageOfActivity(records, { ...all, limit: 1 }, scheduled).items;
    expect(e).toMatchObject({ id: 'e', kinds: ['secret', 'schedule'], outcome: 'blocked', was_asked: false, chat_title: 'Nightly check (run)' });
  });

  it('offers the providers seen', () => {
    expect(pageOfActivity(records, all, viewer).providers).toEqual(['claude', 'codex']);
  });
});

describe('reading a filter from the screen', () => {
  it('takes the view filters it knows', () => {
    expect(parseActivityFilter({ provider: 'codex', outcome: 'denied', asked: true, kind: 'memory', chat_id: 'c1', search: '  Disk  ' })).toMatchObject({
      provider: 'codex', outcome: 'denied', asked: true, kind: 'memory', chatId: 'c1', search: 'disk',
    });
    expect(parseActivityFilter({ provider: 'gemini', outcome: 'maybe', asked: 'yes', kind: 'odd', chat_id: 4, search: 7 })).toMatchObject({
      provider: null, outcome: null, asked: false, kind: null, chatId: null, search: '',
    });
    expect(parseActivityFilter({ search: 'x'.repeat(500) }).search).toHaveLength(200);
  });

  it('takes what it knows and clamps the page', () => {
    expect(parseActivityFilter({ vault_id: 'tv-1', agent: 'Codex', offset: 10, limit: 20 })).toMatchObject({ vaultId: 'tv-1', agent: 'Codex', offset: 10, limit: 20 });
    expect(parseActivityFilter({ limit: 10_000 }).limit).toBe(PAGE_MAX);
    expect(parseActivityFilter({ limit: 0 }).limit).toBe(1);
    expect(parseActivityFilter({ agent: '' }).agent).toBe('');
  });

  it('falls back to the whole first page for anything else', () => {
    for (const raw of [undefined, null, 'x', { vault_id: 3, agent: false, offset: -4, limit: 'all' }, { offset: 1.5, limit: Number.NaN }]) {
      expect(parseActivityFilter(raw)).toEqual(all);
    }
  });
});
