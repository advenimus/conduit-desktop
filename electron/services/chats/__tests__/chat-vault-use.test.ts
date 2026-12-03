// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { chatsUsingVaults, type ChatAtLock, type LockingVault } from '../chat-vault-use.js';
import { ALL_OPEN_VAULTS, type VaultReach } from '../vault-reach.js';

const WORK: LockingVault = { ref: { kind: 'personal', vaultId: 'lin-work' }, questionId: '/vaults/Work.conduit' };
const CLINIC: LockingVault = { ref: { kind: 'team', vaultId: 'tv-clinic' }, questionId: 'tv-clinic' };
const ONLY_CLINIC: VaultReach = { kind: 'chosen', vaults: [{ id: 'tv-clinic', name: 'Clinic' }] };

function chat(over: Partial<ChatAtLock> = {}): ChatAtLock {
  return { chatId: 'c1', working: true, reach: ALL_OPEN_VAULTS, acted: [], sessions: [], asking: [], ...over };
}

describe('which chats use a vault that is locking', () => {
  it('a running chat that acted in the vault uses it', () => {
    expect(chatsUsingVaults([chat({ acted: [WORK.ref] })], [WORK])).toEqual([{ chatId: 'c1', vault: WORK.ref, sessions: [] }]);
  });

  it('a chat that reaches every open vault but never used this one keeps running', () => {
    expect(chatsUsingVaults([chat({ acted: [CLINIC.ref] })], [WORK])).toEqual([]);
  });

  it('a chat that acted in the vault but is not working now does not use it', () => {
    expect(chatsUsingVaults([chat({ working: false, acted: [WORK.ref] })], [WORK])).toEqual([]);
  });

  it('a chat that acted in the vault and since lost it from its reach does not use it', () => {
    expect(chatsUsingVaults([chat({ reach: ONLY_CLINIC, acted: [WORK.ref] })], [WORK])).toEqual([]);
    expect(chatsUsingVaults([chat({ reach: null, acted: [WORK.ref] })], [WORK])).toEqual([]);
  });

  it('a chat waiting on a question about the vault uses it, matched by the question\'s own vault id', () => {
    expect(chatsUsingVaults([chat({ asking: ['/vaults/Work.conduit'] })], [WORK])).toEqual([{ chatId: 'c1', vault: WORK.ref, sessions: [] }]);
    expect(chatsUsingVaults([chat({ asking: ['lin-work'] })], [WORK])).toEqual([]);
  });

  it('a chat that owns an open session in the vault uses it, working or not, and names only those sessions', () => {
    const sessions = [
      { id: 's1', name: 'hd-dc01', vault: WORK.ref },
      { id: 's2', name: 'clinic-ts', vault: CLINIC.ref },
      { id: 's3', name: 'local shell', vault: null },
    ];
    expect(chatsUsingVaults([chat({ working: false, reach: ONLY_CLINIC, sessions })], [WORK])).toEqual([
      { chatId: 'c1', vault: WORK.ref, sessions: [{ id: 's1', name: 'hd-dc01' }] },
    ]);
  });

  it('a vault is matched by kind and id together', () => {
    const sameIdOtherKind = { kind: 'team' as const, vaultId: 'lin-work' };
    expect(chatsUsingVaults([chat({ acted: [sameIdOtherKind], sessions: [{ id: 's1', name: 'x', vault: sameIdOtherKind }] })], [WORK])).toEqual([]);
  });

  it('a chat using several locking vaults is named once, for the first of them', () => {
    const using = chatsUsingVaults([chat({ acted: [CLINIC.ref, WORK.ref] })], [WORK, CLINIC]);
    expect(using).toEqual([{ chatId: 'c1', vault: WORK.ref, sessions: [] }]);
  });

  it('only the chats that use the vault are named, in order', () => {
    const chats = [chat({ chatId: 'a', acted: [WORK.ref] }), chat({ chatId: 'b' }), chat({ chatId: 'c', asking: [WORK.questionId] })];
    expect(chatsUsingVaults(chats, [WORK]).map((c) => c.chatId)).toEqual(['a', 'c']);
  });
});
