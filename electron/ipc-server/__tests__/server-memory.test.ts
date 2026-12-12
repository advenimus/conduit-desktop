// @vitest-environment node
// On the socket: the memory tools answer a Conduit chat's agent from the vaults the chat reaches, add
// a note to the chat for every change, and refuse every caller that is not a Conduit chat.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto' }) }));

const { handleRequest } = await import('../server.js');
const { ConduitVault } = await import('../../services/vault/vault.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { SessionRegistry } = await import('../../services/session-record.js');
const { agentSessionTokens } = await import('../../services/agent-session-tokens.js');
const { toolCallPasses } = await import('../../services/chats/tool-call-passes.js');
const { chatReaches } = await import('../../services/chats/chat-reach.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { readMemory } = await import('../../services/memory/memory-model.js');

type Vault = InstanceType<typeof ConduitVault>;

const AGENT = { id: 'chat-agent', pid: 101, client: 'claude-code' };
const CHAT = { id: 'chat-memory-1', name: 'Remember things' };

let dir: string;
let personal: Vault;
let state: ReturnType<typeof fakeState>;
let token: string;
let book: ReturnType<typeof toolCallPasses.register>;
let stopAllowing: () => void;
const memoryOffChats = new Set<string>();

function vaultIn(name: string): Vault {
  const vault = new ConduitVault(path.join(dir, `${name}.conduit`));
  vault.initializeWithKey(crypto.randomBytes(32));
  return vault;
}

function fakeState() {
  const openVaults = new OpenVaultRegistry<Vault>();
  openVaults.open({ id: 'lin-personal', kind: 'personal', vault: personal });
  const notes: { chatId: string; event: unknown }[] = [];
  return {
    notes,
    openVaults,
    mcpConnections: new SessionRegistry(),
    approvalQueue: new ApprovalQueue(),
    sessionDrivers: { isTakenOver: () => false },
    chatHost: {
      providerOf: () => 'claude' as const,
      isMemoryOff: (chatId: string) => memoryOffChats.has(chatId),
      note: (chatId: string, event: unknown) => void notes.push({ chatId, event }),
    },
  };
}

type State = Parameters<typeof handleRequest>[1];
/** `from` null: a caller with no session token, an external agent. */
const call = (type: string, payload: Record<string, unknown>, from: string | null = token) =>
  handleRequest({ type, payload, agent: AGENT, ...(from !== null ? { token: from } : {}) }, state as unknown as State);
const payloadOf = (r: { payload: unknown }) => r.payload as Record<string, unknown>;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-server-memory-'));
  personal = vaultIn('Personal');
  resetSessionClaimsForTest();
  state = fakeState();
  token = agentSessionTokens.issue();
  book = toolCallPasses.register(token, () => CHAT);
  chatReaches.begin(CHAT.id, { kind: 'all' });
  const timer = setInterval(() => {
    for (const q of state.approvalQueue.listPending()) state.approvalQueue.answer(q.request_id, { choice: 'once' });
  }, 1);
  stopAllowing = () => clearInterval(timer);
});

afterEach(() => {
  memoryOffChats.clear();
  stopAllowing();
  state.approvalQueue.denyAll(null);
  book.release();
  agentSessionTokens.revoke(token);
  chatReaches.end(CHAT.id);
  personal.lock();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("a Conduit chat's memory requests", () => {
  it('save in the open personal vault, as the chat\'s agent, and tell the chat with a note', async () => {
    const saved = payloadOf(await call('MemorySave', { text: 'I like short answers', about: 'you' }));
    expect(saved).toMatchObject({ vault: { id: 'lin-personal' }, about: 'you', status: 'saved' });
    expect(readMemory(personal.getEntryMeta(saved.id as string).config)!.author).toEqual({ kind: 'agent', name: 'Claude' });
    expect(state.notes).toEqual([{
      chatId: CHAT.id,
      event: { type: 'memory_changed', id: expect.any(String), change: expect.objectContaining({ action: 'saved', memory_id: saved.id, text: 'I like short answers', vault: { id: 'lin-personal', name: 'Personal' } }) },
    }]);
  });

  it('list what the chat may load, and forget with a note', async () => {
    const saved = payloadOf(await call('MemorySave', { text: 'I like short answers', about: 'you' }));
    expect(payloadOf(await call('MemoryList', {})).memories).toEqual([expect.objectContaining({ id: saved.id, text: 'I like short answers' })]);

    const forgot = payloadOf(await call('MemoryForget', { ids: [saved.id] }));
    expect(forgot).toEqual({ forgotten: [{ id: saved.id, vault: { id: 'lin-personal', name: 'Personal' } }] });
    expect(state.notes[1].event).toMatchObject({ type: 'memory_changed', change: { action: 'forgotten', memory_id: saved.id } });
    expect(payloadOf(await call('MemoryList', {})).memories).toEqual([]);
  });

  it('answer a refusal the agent can act on', async () => {
    const refused = payloadOf(await call('MemorySave', { text: 'one\ntwo', about: 'you' }));
    expect(refused).toMatchObject({ code: 'INVALID_ARGUMENT', message: expect.stringContaining('one line') });
    expect(state.notes).toEqual([]);
  });
});

describe('a memory request from anything but a Conduit chat', () => {
  it('is refused with "Memory works in Conduit chats only.", before anything is asked or saved', async () => {
    stopAllowing();
    const terminal = agentSessionTokens.forTerminalChat('Claude Code in a terminal');
    for (const from of [null, terminal.env.CONDUIT_AGENT_TOKEN]) {
      for (const type of ['MemorySave', 'MemoryForget', 'MemoryList']) {
        const response = payloadOf(await call(type, { text: 'I like short answers', about: 'you', ids: ['x'] }, from));
        expect(response).toEqual({ code: 'CONDUIT_CHATS_ONLY', message: 'Memory works in Conduit chats only.' });
      }
    }
    terminal.release();
    expect(state.approvalQueue.listPending()).toEqual([]);
    expect(personal.listEntries()).toEqual([]);
  });
});

describe('a memory request from a chat with memory off', () => {
  it('is refused with "Memory is off in this chat.", before anything is asked or saved', async () => {
    stopAllowing();
    memoryOffChats.add(CHAT.id);
    for (const type of ['MemorySave', 'MemoryForget', 'MemoryList']) {
      const response = payloadOf(await call(type, { text: 'I like short answers', about: 'you', ids: ['x'] }));
      expect(response).toEqual({ code: 'MEMORY_OFF', message: 'Memory is off in this chat.' });
    }
    expect(state.approvalQueue.listPending()).toEqual([]);
    expect(state.notes).toEqual([]);
    expect(personal.listEntries()).toEqual([]);
  });

  it('leaves the next chat with memory on', async () => {
    memoryOffChats.add('some-other-chat');
    const saved = payloadOf(await call('MemorySave', { text: 'I like short answers', about: 'you' }));
    expect(saved).toMatchObject({ status: 'saved' });
  });
});
