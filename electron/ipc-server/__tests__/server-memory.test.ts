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
const settings = vi.hoisted(() => ({ recent_vaults: [] as string[], use_memory: true }));
const teamReader = vi.hoisted(() => ({ answers: {} as Record<string, string>, person: 'Chris' as string | null }));
vi.mock('../../ipc/team-memory-reader.js', () => ({
  appTeamMemory: () => ({ agentMemory: (id: string) => teamReader.answers[id] ?? 'unknown', person: () => teamReader.person }),
}));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto', ...settings }) }));

vi.mock('../../services/memory/app-memory-uses.js', async () => {
  const { inMemoryUses } = await import('../../services/memory/memory-uses.js');
  const uses = inMemoryUses();
  return { appMemoryUses: () => uses };
});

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
let provider: 'claude' | 'codex' = 'claude';

function vaultIn(name: string): Vault {
  const vault = new ConduitVault(path.join(dir, `${name}.conduit`));
  vault.initializeWithKey(crypto.randomBytes(32));
  return vault;
}

function fakeState() {
  const openVaults = new OpenVaultRegistry<Vault>();
  openVaults.open({ id: 'lin-personal', kind: 'personal', vault: personal });
  const notes: { chatId: string; event: unknown }[] = [];
  const audits: Record<string, unknown>[] = [];
  return {
    notes,
    audits,
    teamService: { recordAuditEvent: async (event: Record<string, unknown>) => void audits.push(event) },
    teamVaultManager: { teamIdOf: (id: string) => (id === 'tv-acme' ? 't1' : null) },
    openVaults,
    mcpConnections: new SessionRegistry(),
    approvalQueue: new ApprovalQueue(),
    sessionDrivers: { isTakenOver: () => false },
    chatHost: {
      providerOf: () => provider,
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
  settings.recent_vaults = [personal.getFilePath()];
  settings.use_memory = true;
  resetSessionClaimsForTest();
  provider = 'claude';
  teamReader.answers = {};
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

  it('keep a save meant for a team vault in the memory home and tell the agent the team did not get it', async () => {
    const team = vaultIn('Acme');
    state.openVaults.open({ id: 'tv-acme', kind: 'team', vault: team, name: 'Acme Ops', teamId: 't1' });

    const saved = payloadOf(await call('MemorySave', { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }));

    expect(saved).toMatchObject({ vault: { id: 'lin-personal', name: 'Personal' }, about: 'you', status: 'saved_to_home_instead', message: expect.stringContaining('Tell the user the team did not get it.') });
    expect(team.listEntries()).toEqual([]);
    expect(state.notes).toEqual([{ chatId: CHAT.id, event: expect.objectContaining({ change: expect.objectContaining({ action: 'saved', vault: { id: 'lin-personal', name: 'Personal' } }) }) }]);
    expect(state.audits).toEqual([]);
    team.lock();
  });

  it("save in a team vault when the user may, with the account's name, and log it to the team as an agent change without the text", async () => {
    const team = vaultIn('Acme');
    state.openVaults.open({ id: 'tv-acme', kind: 'team', vault: team, name: 'Acme Ops', teamId: 't1' });
    teamReader.answers = { 'tv-acme': 'allowed' };

    const saved = payloadOf(await call('MemorySave', { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }));
    await call('MemorySave', { text: 'I like short answers', about: 'you' });
    await call('MemoryForget', { ids: [saved.id] });

    expect(saved).toMatchObject({ vault: { id: 'tv-acme', name: 'Acme Ops' }, status: 'waiting_for_review' });
    expect(state.notes[0].event).toMatchObject({ type: 'memory_changed', change: { action: 'saved', memory_id: saved.id, waiting: true } });
    expect(state.notes[1].event).toMatchObject({ type: 'memory_changed', change: { action: 'saved', text: 'I like short answers' } });
    expect((state.notes[1].event as { change: Record<string, unknown> }).change).not.toHaveProperty('waiting');
    const agentChange = { via: 'agent', agent: 'Claude', agent_self_declared: false, approval: 'once' };
    expect(state.audits).toEqual([
      { teamId: 't1', teamVaultId: 'tv-acme', action: 'entry_create', targetType: 'entry', targetId: saved.id, targetName: 'Memory', details: { ...agentChange, tool: 'memory_save' } },
      { teamId: 't1', teamVaultId: 'tv-acme', action: 'entry_delete', targetType: 'entry', targetId: saved.id, targetName: 'Memory', details: { ...agentChange, tool: 'memory_forget' } },
    ]);
    expect(JSON.stringify(state.audits)).not.toMatch(/Restart|short answers|Chris/);
    team.lock();
  });

  it("log each part of a tidy in a team vault to the team, and nothing for a personal vault", async () => {
    const team = vaultIn('Acme');
    state.openVaults.open({ id: 'tv-acme', kind: 'team', vault: team, name: 'Acme Ops', teamId: 't1' });
    teamReader.answers = { 'tv-acme': 'allowed' };
    const first = payloadOf(await call('MemorySave', { text: 'Deploys on Tuesday', about: 'vault', vault: 'Acme Ops' }));
    const second = payloadOf(await call('MemorySave', { text: 'We deploy Tuesdays', about: 'vault', vault: 'Acme Ops' }));
    const mine = payloadOf(await call('MemorySave', { text: 'I like short answers', about: 'you' }));
    state.audits.splice(0);

    await call('MemoryTidy', { merge: [{ ids: [first.id, second.id], text: 'Deploys go out on Tuesdays' }], forget: [mine.id] });

    expect(state.audits.map((e) => [e.action, e.targetId, e.teamVaultId, (e.details as Record<string, unknown>).tool])).toEqual([
      ['entry_update', first.id, 'tv-acme', 'memory_tidy'],
      ['entry_delete', second.id, 'tv-acme', 'memory_tidy'],
    ]);
    expect(JSON.stringify(state.audits)).not.toMatch(/Tuesday|short answers/);
    team.lock();
  });

  it("refuse a forget of a team memory the agent may not change, and log nothing", async () => {
    const team = vaultIn('Acme');
    state.openVaults.open({ id: 'tv-acme', kind: 'team', vault: team, name: 'Acme Ops', teamId: 't1' });
    teamReader.answers = { 'tv-acme': 'allowed' };
    const saved = payloadOf(await call('MemorySave', { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }));
    teamReader.answers = { 'tv-acme': 'off' };
    state.audits.splice(0);

    const refused = payloadOf(await call('MemoryForget', { ids: [saved.id] }));

    expect(refused).toMatchObject({ code: 'TEAM_MEMORY_READ_ONLY', message: expect.stringContaining('"Acme Ops"') });
    expect(team.listEntries()).toHaveLength(1);
    expect(state.audits).toEqual([]);
    team.lock();
  });

  it("save, list and forget the same for a Codex chat's agent, which the memory names as its author", async () => {
    provider = 'codex';
    const saved = payloadOf(await call('MemorySave', { text: 'I like short answers', about: 'you' }));
    expect(readMemory(personal.getEntryMeta(saved.id as string).config)!.author).toEqual({ kind: 'agent', name: 'Codex' });
    expect(payloadOf(await call('MemoryList', {})).memories).toEqual([expect.objectContaining({ id: saved.id, saved_by: { kind: 'agent', name: 'Codex' } })]);
    await call('MemoryForget', { ids: [saved.id] });
    expect(state.notes.map((n) => [n.chatId, (n.event as { change: { action: string } }).change.action])).toEqual([[CHAT.id, 'saved'], [CHAT.id, 'forgotten']]);
  });

  it('are all refused while "Use memory" is off in Settings, and change nothing; they work again once it is on', async () => {
    const saved = payloadOf(await call('MemorySave', { text: 'I like short answers', about: 'you' }));
    state.notes.length = 0;
    settings.use_memory = false;

    const results = [
      await call('MemorySave', { text: 'I like tea', about: 'you' }),
      await call('MemoryForget', { ids: [saved.id] }),
      await call('MemoryList', {}),
      await call('MemoryTidy', { forget: [saved.id] }),
    ].map(payloadOf);

    expect(results).toEqual(Array(4).fill({ code: 'MEMORY_OFF', message: 'Memory is off in this chat.' }));
    expect(personal.listEntries()).toHaveLength(1);
    expect(state.notes).toEqual([]);
    settings.use_memory = true;
    expect(payloadOf(await call('MemoryList', {})).memories).toHaveLength(1);
  });

  it('mark loaded and stale in the list', async () => {
    const saved = payloadOf(await call('MemorySave', { text: 'I like short answers', about: 'you' }));
    expect(payloadOf(await call('MemoryList', {})).memories).toEqual([expect.objectContaining({ id: saved.id, loaded: true, stale: false })]);
  });

  it('tidy: merge repeats and drop a wrong memory with one note, and answer what changed', async () => {
    const a = payloadOf(await call('MemorySave', { text: 'I use zsh', about: 'you' })).id as string;
    const b = payloadOf(await call('MemorySave', { text: 'My shell is zsh', about: 'you' })).id as string;
    const wrong = payloadOf(await call('MemorySave', { text: 'I use Windows', about: 'you' })).id as string;
    state.notes.length = 0;

    const tidied = payloadOf(await call('MemoryTidy', { merge: [{ ids: [a, b], text: 'My shell is zsh' }], forget: [wrong] }));

    expect(tidied).toEqual({
      merged: [{ id: a, vault: { id: 'lin-personal', name: 'Personal' }, absorbed: [b] }],
      dropped: [{ id: wrong, vault: { id: 'lin-personal', name: 'Personal' } }],
    });
    expect(state.notes).toEqual([{ chatId: CHAT.id, event: { type: 'memory_changed', id: expect.any(String), change: expect.objectContaining({ action: 'tidied' }) } }]);
    expect(payloadOf(await call('MemoryList', {})).memories).toEqual([expect.objectContaining({ id: a, text: 'My shell is zsh' })]);
  });

  it('tidy: answer a refusal the agent can act on, and add no note', async () => {
    const a = payloadOf(await call('MemorySave', { text: 'I use zsh', about: 'you' })).id as string;
    state.notes.length = 0;
    expect(payloadOf(await call('MemoryTidy', { merge: [{ ids: [a], text: 'x' }] }))).toMatchObject({ code: 'INVALID_ARGUMENT', message: expect.stringContaining('at least two') });
    expect(payloadOf(await call('MemoryTidy', {}))).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(state.notes).toEqual([]);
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
      for (const type of ['MemorySave', 'MemoryForget', 'MemoryList', 'MemoryTidy']) {
        const response = payloadOf(await call(type, { text: 'I like short answers', about: 'you', ids: ['x'] }, from));
        expect(response).toEqual({ code: 'CONDUIT_CHATS_ONLY', message: 'Memory works in Conduit chats only.' });
      }
    }
    terminal.release();
    expect(state.approvalQueue.listPending()).toEqual([]);
    expect(personal.listEntries()).toEqual([]);
  });
});
