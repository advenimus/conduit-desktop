// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { messagesThrough } from './open-saved-fake.js';
import { ChatQueue } from '../../services/chats/chat-queue.js';
import { FakeIpc } from './sync-fakes.js';
import type { VaultReach } from '../../services/chats/vault-reach.js';
import { isSavedEvent, type ChatEvent, type ChatEventEnvelope } from '../../services/chats/chat-events.js';
import type { ProviderChat } from '../../services/chats/chat-host.js';
import type { ChatIpcDeps } from '../chats.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}) }));

const { registerChatHandlers } = await import('../chats.js');
const { createSavedChats } = await import('../../services/chats/saved-chats.js');
const { fakeSecureStore } = await import('../../services/secure-store/__tests__/fake-secure-store.js');
const { createChatSearch } = await import('../../services/chats/chat-search.js');
const { ChatHost, CHAT_IDLE_STOP_MS } = await import('../../services/chats/chat-host.js');
const { ChatReaches } = await import('../../services/chats/chat-reach.js');

const SAVED = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const OPEN: Record<string, string> = { 'lin-work': 'Work', 'tv-clinic': 'Clinic' };

function setup() {
  const reaches = new Map<string, VaultReach>();
  const host = {
    start: vi.fn((_provider: string, _options: unknown) => 'chat-1'),
    send: vi.fn(async () => {}),
    interrupt: vi.fn(async () => {}),
    close: vi.fn(),
    setModel: vi.fn(async () => {}),
    setEffort: vi.fn(async () => {}),
    setApprovalMode: vi.fn(async () => {}),
    setReach: vi.fn(async (chatId: string, reach: VaultReach) => {
      reaches.set(chatId, reach);
    }),
    isOpen: vi.fn(() => true),
    isContinuing: vi.fn(() => false),
    begun: vi.fn(() => true),
    isRunning: vi.fn(() => false),
    rewindPlan: vi.fn(async () => null),
    rewind: vi.fn(async () => {}),
    submit: vi.fn(async (_chatId: string, _text: string) => ({ outcome: 'sent' as const })),
    sendNow: vi.fn(async () => ({ outcome: 'sent' as const })),
    resumeWith: vi.fn(async (_chatId: string, _provider: string, _point: unknown, _saved: readonly unknown[], _words: unknown) => ({ outcome: 'sent' as const })),
    queue: new ChatQueue(),
    switchBack: vi.fn(async () => {}),
    resume: vi.fn(async (_chatId: string, _provider: string, _point: unknown, _saved?: readonly unknown[]) => {}),
  };
  const chatHost = { ...host, ...messagesThrough(host) };
  const { ipc, saved } = registered(chatHost, (chatId) => reaches.get(chatId) ?? null);
  return { host, ipc, saved, reaches };
}

function registered(host: ChatIpcDeps['host'], reachOf: (chatId: string) => VaultReach | null) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chats-reach-')), 'saved');
  const saved = createSavedChats({ secureStore: fakeSecureStore(), storeUsable: async () => true, dir: () => dir, now: () => 1 });
  const ipc = new FakeIpc();
  registerChatHandlers(
    {
      host,
      saved,
      viewerId: () => 'user-1',
      search: createChatSearch(saved),
      autoDeleteDays: () => 0,
      scrub: () => null,
      removeWorkFolder: vi.fn(),
      now: () => 1,
      fullAutoAllowed: () => true,
      lastApprovalMode: () => undefined,
      rememberApprovalMode: vi.fn(),
      reach: { openVaultName: (id) => OPEN[id] ?? null, of: reachOf },
    },
    ipc,
  );
  return { ipc, saved };
}

describe("a chat's vault reach over IPC", () => {
  it('starts a chat on every open vault unless the user chose vaults', async () => {
    const { host, ipc } = setup();
    await ipc.invoke('chat_start', { provider: 'claude' });
    await ipc.invoke('chat_start', { provider: 'claude', reach: 'all' });
    await ipc.invoke('chat_start', { provider: 'claude', reach: ['tv-clinic'] });
    expect(host.start.mock.calls.map((c) => (c[1] as { reach?: unknown }).reach)).toEqual([
      undefined,
      { kind: 'all' },
      { kind: 'chosen', vaults: [{ id: 'tv-clinic', name: 'Clinic' }] },
    ]);
  });

  it('refuses a start with a reach it cannot read or a vault that is not open', async () => {
    const { host, ipc } = setup();
    await expect(ipc.invoke('chat_start', { provider: 'claude', reach: ['lin-home'] })).rejects.toThrow('That vault is not open.');
    await expect(ipc.invoke('chat_start', { provider: 'claude', reach: [] })).rejects.toThrow('Choose at least one vault, or All open vaults.');
    await expect(ipc.invoke('chat_start', { provider: 'claude', reach: 'some' })).rejects.toThrow('Say which vaults the chat can reach.');
    expect(host.start).not.toHaveBeenCalled();
  });

  it("changes an open chat's reach, keeping a chosen vault that is not open now by the name it had", async () => {
    const { host, ipc, reaches } = setup();
    reaches.set('chat-1', { kind: 'chosen', vaults: [{ id: 'tv-old', name: 'Old servers' }] });
    await ipc.invoke('chat_set_reach', { chatId: 'chat-1', reach: ['tv-old', 'lin-work'] });
    expect(host.setReach).toHaveBeenLastCalledWith('chat-1', {
      kind: 'chosen',
      vaults: [{ id: 'tv-old', name: 'Old servers' }, { id: 'lin-work', name: 'Work' }],
    });
    await ipc.invoke('chat_set_reach', { chatId: 'chat-1', reach: 'all' });
    expect(host.setReach).toHaveBeenLastCalledWith('chat-1', { kind: 'all' });
    await expect(ipc.invoke('chat_set_reach', { chatId: 'chat-1', reach: ['tv-old'] })).rejects.toThrow('That vault is not open.');
    await expect(ipc.invoke('chat_set_reach', { reach: 'all' })).rejects.toThrow('No chat was named.');
  });

  it('continues a saved chat with its saved events, from which the host rebuilds its reach', async () => {
    const { host, ipc, saved } = setup();
    saved.begin({ chatId: SAVED, provider: 'claude', ownerId: 'user-1', createdAt: 1 });
    const limited: VaultReach = { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }] };
    await saved.append(SAVED, { type: 'vault_reach', reach: limited });
    await saved.append(SAVED, { type: 'user_message', text: 'hi' });
    await saved.append(SAVED, { type: 'conversation', id: 'c-1', model: null });
    await ipc.invoke('chat_continue', { chatId: SAVED });
    expect(host.resume.mock.calls[0][3]).toContainEqual({ type: 'vault_reach', reach: limited });
  });

  it("keeps a chosen vault that is not open when the chat changed is quiet, as the phone's change does too", async () => {
    vi.useFakeTimers();
    try {
      const published: ChatEventEnvelope[] = [];
      const reaches = new ChatReaches();
      const provider = (_chatId: string, emit: (e: ChatEvent) => void): ProviderChat => ({
        running: false,
        async send(text) {
          emit({ type: 'conversation', id: 'c-1', model: null });
          emit({ type: 'user_message', text });
          emit({ type: 'turn_ended', outcome: 'done' });
        },
        async interrupt() {},
        close() {},
        suspend() {},
      });
      const host = new ChatHost(
        { claude: provider },
        (envelope) => published.push(envelope),
        () => 'chat-q',
        () => {},
        { claude: async (chatId, emit) => provider(chatId, emit) },
        {
          now: () => 1,
          closeSessions: async () => {},
          reaches,
          reopen: async (chatId) => ({ point: { conversationId: 'c-1', model: null }, saved: published.filter((p) => p.chatId === chatId).map((p) => p.event).filter(isSavedEvent) }),
        },
      );
      const { ipc } = registered(host, (chatId) => reaches.of(chatId));
      const chatId = host.start('claude', { reach: { kind: 'chosen', vaults: [{ id: 'tv-old', name: 'Old servers' }, { id: 'lin-work', name: 'Work' }] } });
      await host.send(chatId, host.typed('Check the backups'));
      await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
      await ipc.invoke('chat_set_reach', { chatId, reach: ['tv-old', 'lin-work', 'tv-clinic'] });
      expect(reaches.of(chatId)).toEqual({
        kind: 'chosen',
        vaults: [{ id: 'tv-old', name: 'Old servers' }, { id: 'lin-work', name: 'Work' }, { id: 'tv-clinic', name: 'Clinic' }],
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
