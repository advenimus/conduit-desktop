// @vitest-environment node
// What a vault lock does to the chats open here: before the lock, the warning names the chats that use
// the vault; on the lock those chats pause, each told which of its sessions in that vault close. A
// chat that never used the vault keeps running. When another device takes the vault, the chats that
// use it pause and their sessions stay up.
import { describe, expect, it } from 'vitest';
import { chatsUsing, pauseChatsUsing, type VaultLockPauseDeps } from '../vault-lock-pause.js';
import { ChatVaultActs } from '../chat-vault-acts.js';
import { ALL_OPEN_VAULTS, type VaultReach } from '../vault-reach.js';
import type { VaultLockPause } from '../chat-host.js';
import { MANUAL, type SessionRecord, type SessionVault } from '../../session-record.js';

const WORK: SessionVault = { kind: 'personal', vaultId: 'lin-work' };
const CLINIC: SessionVault = { kind: 'team', vaultId: 'tv-clinic' };
const VAULTS: Record<string, { name: string; questionId: string; path: string | null }> = {
  'lin-work': { name: 'Work', questionId: '/vaults/Work.conduit', path: '/vaults/Work.conduit' },
  'tv-clinic': { name: 'Clinic', questionId: 'tv-clinic', path: null },
};

function session(id: string, vault: SessionVault | null, chatId: string | null): SessionRecord {
  const openedBy = chatId === null ? MANUAL : { kind: 'chat' as const, chat: { id: chatId, name: chatId }, agent: null };
  return { session_id: id, name: id, connection_type: 'ssh', host: 'h', port: 22, status: 'connected', created_at: 0, origin: { vault, entryId: null, openedBy } } as SessionRecord;
}

function setUp() {
  const working = new Set(['patch', 'audit', 'other']);
  const paused: Array<[string, VaultLockPause]> = [];
  const acts = new ChatVaultActs();
  const reaches: Record<string, VaultReach> = { patch: ALL_OPEN_VAULTS, audit: ALL_OPEN_VAULTS, other: ALL_OPEN_VAULTS, idle: ALL_OPEN_VAULTS };
  const sessions = [session('hd-dc01', WORK, 'patch'), session('hd-backup', WORK, 'patch'), session('clinic-ts', CLINIC, 'other'), session('mine', WORK, null)];
  // An external agent's question names no chat.
  const waiting = [
    { chat: null, vault: { id: '/vaults/Work.conduit', name: 'Work' } },
    { chat: { id: 'audit', name: 'audit' }, vault: { id: '/vaults/Work.conduit', name: 'Work' } },
  ];
  const open = ['patch', 'audit', 'other', 'idle'];
  const deps: VaultLockPauseDeps = {
    host: {
      openChats: () => [...open],
      isWorking: (id) => working.has(id),
      pause: (id, why) => {
        paused.push([id, why]);
        open.splice(open.indexOf(id), 1);
        return true;
      },
    },
    reachOf: (id) => reaches[id] ?? null,
    actedIn: (id) => acts.of(id),
    sessions: () => sessions,
    waiting: () => waiting,
    vaultOf: (ref) => VAULTS[ref.vaultId] ?? null,
  };
  acts.note('other', CLINIC);
  acts.note('idle', WORK);
  return { deps, paused, acts, working };
}

describe('the warning before locking a vault', () => {
  it('names only the chats that use the vault, with their sessions in it', () => {
    const { deps } = setUp();
    expect(chatsUsing(deps, [WORK])).toEqual([
      { chatId: 'patch', vault: WORK, sessions: [{ id: 'hd-dc01', name: 'hd-dc01' }, { id: 'hd-backup', name: 'hd-backup' }] },
      { chatId: 'audit', vault: WORK, sessions: [] },
    ]);
  });

  it('names no chat when none uses the vault', () => {
    const { deps } = setUp();
    expect(chatsUsing(deps, [{ kind: 'team', vaultId: 'tv-unused' }])).toEqual([]);
  });

  it('a working chat that acted in the vault uses it', () => {
    const { deps, acts } = setUp();
    acts.note('other', WORK);
    expect(chatsUsing(deps, [WORK]).map((c) => c.chatId)).toEqual(['patch', 'audit', 'other']);
  });
});

describe('locking a vault that chats use', () => {
  it('pauses only the chats that use it, each told which of its sessions in it close', () => {
    const { deps, paused } = setUp();
    expect(pauseChatsUsing(deps, [WORK], 'locked')).toEqual(['patch', 'audit']);
    const vault = { id: 'lin-work', name: 'Work', kind: 'personal', path: '/vaults/Work.conduit' };
    expect(paused).toEqual([
      ['patch', { vault, cause: 'locked', closed: [{ id: 'hd-dc01', name: 'hd-dc01' }, { id: 'hd-backup', name: 'hd-backup' }] }],
      ['audit', { vault, cause: 'locked', closed: [] }],
    ]);
  });

  it('a team vault is named by its id and has no file', () => {
    const { deps, paused } = setUp();
    pauseChatsUsing(deps, [CLINIC], 'locked');
    expect(paused).toEqual([['other', { vault: { id: 'tv-clinic', name: 'Clinic', kind: 'team', path: null }, cause: 'locked', closed: [{ id: 'clinic-ts', name: 'clinic-ts' }] }]]);
  });

  it('another device taking the vault pauses the chats that use it and says their sessions stay up', () => {
    const { deps, paused } = setUp();
    pauseChatsUsing(deps, [WORK], 'open_elsewhere');
    expect(paused.map(([id, why]) => [id, why.cause, why.closed])).toEqual([
      ['patch', 'open_elsewhere', []],
      ['audit', 'open_elsewhere', []],
    ]);
  });

  it('a lock of several vaults names each chat with the vault it uses', () => {
    const { deps, paused } = setUp();
    pauseChatsUsing(deps, [WORK, CLINIC], 'locked');
    expect(paused.map(([id, why]) => [id, why.vault.name])).toEqual([
      ['patch', 'Work'],
      ['audit', 'Work'],
      ['other', 'Clinic'],
    ]);
  });

  it('does not name a chat that closed before it could pause', () => {
    const { deps } = setUp();
    expect(pauseChatsUsing({ ...deps, host: { ...deps.host, pause: () => false } }, [WORK], 'locked')).toEqual([]);
  });

  it('pauses nothing for a vault that is no longer open', () => {
    const { deps, paused } = setUp();
    expect(pauseChatsUsing({ ...deps, vaultOf: () => null }, [WORK], 'locked')).toEqual([]);
    expect(paused).toEqual([]);
  });
});
