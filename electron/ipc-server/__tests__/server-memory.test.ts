// @vitest-environment node
// On the socket: the memory tools answer a Conduit chat's agent from the vaults the chat reaches, add
// a note to the chat for every change, and refuse every caller that is not a Conduit chat.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
const mainWindow = vi.hoisted(() => ({ sent: [] as string[] }));
vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ getMainWindow: () => ({ isDestroyed: () => false, webContents: { send: (channel: string) => void mainWindow.sent.push(channel) } }) }) },
}));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
const settings = vi.hoisted(() => ({ recent_vaults: [] as string[], use_memory: true, memory_home: null as { path: string; lineageId: string | null } | null }));
const teamReader = vi.hoisted(() => ({ answers: {} as Record<string, string>, person: 'Chris' as string | null }));
vi.mock('../../ipc/team-memory-reader.js', () => ({
  appTeamMemory: () => ({ agentMemory: (id: string) => teamReader.answers[id] ?? 'unknown', person: () => teamReader.person }),
}));
vi.mock('../../ipc/settings.js', () => ({
  readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true, ...settings }),
  writeSettings: (next: Partial<typeof settings>) => void Object.assign(settings, next),
}));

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
const { applyChatEvents, memoryOfferOf, newTranscript } = await import('../../services/chats/chat-events.js');
const { registerMemoryOfferHandlers } = await import('../../ipc/memory-offer.js');
const { appMemoryOfferDeps, handleMemoryRequest, memoryCallerRefusal } = await import('../handlers/memory.js');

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
    webManager: { beforeAgentRequest: async () => {} },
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
      isMemoryOff: (chatId: string) => memoryOffChats.has(chatId),
      note: (chatId: string, event: unknown) => void notes.push({ chatId, event }),
      memoryOffer: (chatId: string) => memoryOfferOf(applyChatEvents(newTranscript('claude'), notes.filter((n) => n.chatId === chatId).map((n) => n.event as never))),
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
  settings.memory_home = null;
  mainWindow.sent.length = 0;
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

describe('a chat with no memory home', () => {
  const channels = new Map<string, (event: unknown, raw: unknown) => unknown>();
  const answer = (channel: string, raw: Record<string, unknown>) => Promise.resolve(channels.get(channel)!({}, raw));
  const offered = () => state.notes.filter((n) => (n.event as { type: string }).type === 'memory_home_offered');
  const offerId = () => (offered()[0]!.event as { id: string }).id;
  const texts = (v: Vault) => v.listEntries().map((e) => v.openText(e.config.memory_text as string, e.id));
  let team: Vault;
  let fresh: Vault;

  beforeEach(() => {
    state.openVaults.close('lin-personal');
    settings.recent_vaults = [];
    team = vaultIn('Acme');
    state.openVaults.open({ id: 'tv-acme', kind: 'team', vault: team, name: 'Acme Ops', teamId: 't1' });
    fresh = vaultIn('My memories');
    channels.clear();
    registerMemoryOfferHandlers(() => appMemoryOfferDeps(state as unknown as Parameters<typeof appMemoryOfferDeps>[0]), { handle: (channel, fn) => void channels.set(channel, fn) });
  });

  afterEach(() => {
    team.lock();
    fresh.lock();
  });

  const makeHome = () => state.openVaults.open({ id: 'lin-fresh', kind: 'personal', vault: fresh });

  it('refuses a save about the user, telling the agent to say so once, and puts one card in the chat', async () => {
    const first = payloadOf(await call('MemorySave', { text: 'I like short answers', about: 'you' }));
    const second = payloadOf(await call('MemorySave', { text: 'I use tabs', about: 'you' }));

    for (const refused of [first, second]) {
      expect(refused).toMatchObject({ code: 'NO_MEMORY_HOME', message: expect.stringContaining("Tell the user once in this chat that you can't keep memories about them") });
      expect(refused.message).toContain('Conduit has asked the user');
    }
    expect(offered()).toHaveLength(1);
    expect(state.notes.some((n) => (n.event as { type: string }).type === 'memory_changed')).toBe(false);
    expect(team.listEntries()).toEqual([]);
  });

  it('puts a save about a team vault the user may not change in the same state: refused, one card', async () => {
    teamReader.answers = { 'tv-acme': 'read_only' };
    const refused = payloadOf(await call('MemorySave', { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }));
    expect(refused).toMatchObject({ code: 'NO_MEMORY_HOME' });
    expect(offered()).toHaveLength(1);
    expect(team.listEntries()).toEqual([]);
  });

  it('still saves a memory about a team vault the user may change, with no card', async () => {
    teamReader.answers = { 'tv-acme': 'allowed' };
    const saved = payloadOf(await call('MemorySave', { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }));
    expect(saved).toMatchObject({ vault: { id: 'tv-acme' }, status: 'waiting_for_review' });
    expect(offered()).toEqual([]);
  });

  it('stops the card for the rest of the chat after Not now, and the agent is not told a card waits', async () => {
    await call('MemorySave', { text: 'I like short answers', about: 'you' });
    await answer('memory_offer_decline', { chatId: CHAT.id, offerId: offerId() });

    const refused = payloadOf(await call('MemorySave', { text: 'I use tabs', about: 'you' }));

    expect(refused).toMatchObject({ code: 'NO_MEMORY_HOME', message: expect.not.stringContaining('Conduit has asked') });
    expect(offered()).toHaveLength(1);
    expect(state.notes.map((n) => (n.event as { type: string }).type)).toEqual(['memory_home_offered', 'memory_home_answered']);
  });

  it('makes the new personal vault the home and lands the held saves in it, never in the team vault', async () => {
    teamReader.answers = { 'tv-acme': 'read_only' };
    await call('MemorySave', { text: 'I like short answers', about: 'you' });
    await call('MemorySave', { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' });
    makeHome();

    await answer('memory_offer_created', { chatId: CHAT.id, offerId: offerId(), path: fresh.getFilePath() });

    expect(settings.memory_home).toEqual({ path: fresh.getFilePath(), lineageId: 'lin-fresh' });
    expect(texts(fresh)).toEqual(['I like short answers', 'About the team vault "Acme Ops": Restart servers only after 6 pm']);
    expect(team.listEntries()).toEqual([]);
    const types = state.notes.map((n) => (n.event as { type: string }).type);
    expect(types).toEqual(['memory_home_offered', 'memory_home_answered', 'memory_changed', 'memory_changed']);
    expect(state.notes[1]!.event).toMatchObject({ answer: 'created' });
    expect(state.notes[2]!.event).toMatchObject({ change: { action: 'saved', vault: { id: 'lin-fresh', name: 'My memories' } } });
    expect(state.audits).toEqual([]);

    const listed = payloadOf(await call('MemoryList', {}));
    expect(JSON.stringify(listed)).toContain('I like short answers');
    const next = payloadOf(await call('MemorySave', { text: 'I use tabs', about: 'you' }));
    expect(next).toMatchObject({ vault: { id: 'lin-fresh' }, status: 'saved' });
  });

  it('keeps the card open and changes nothing when the vault is not an open personal vault', async () => {
    await call('MemorySave', { text: 'I like short answers', about: 'you' });

    await expect(answer('memory_offer_created', { chatId: CHAT.id, offerId: offerId(), path: fresh.getFilePath() })).rejects.toThrow('That vault is not open.');
    await expect(answer('memory_offer_created', { chatId: CHAT.id, offerId: offerId(), path: team.getFilePath() })).rejects.toThrow('That vault is not open.');

    expect(settings.memory_home).toBeNull();
    expect(state.notes.map((n) => (n.event as { type: string }).type)).toEqual(['memory_home_offered']);
    expect(fresh.listEntries()).toEqual([]);
  });

  it('lands no held save once memory is off, for the chat or on this computer', async () => {
    await call('MemorySave', { text: 'I like short answers', about: 'you' });
    await call('MemorySave', { text: 'I use tabs', about: 'you' });
    makeHome();
    memoryOffChats.add(CHAT.id);

    await answer('memory_offer_created', { chatId: CHAT.id, offerId: offerId(), path: fresh.getFilePath() });

    expect(fresh.listEntries()).toEqual([]);
    expect(state.notes.slice(2).map((n) => n.event)).toEqual([
      { type: 'notice', text: 'A memory the agent tried to keep was not saved: Memory is off in this chat.' },
      { type: 'notice', text: 'A memory the agent tried to keep was not saved: Memory is off in this chat.' },
    ]);
  });

  it('lands no held save when the Use memory switch went off', async () => {
    await call('MemorySave', { text: 'I like short answers', about: 'you' });
    makeHome();
    settings.use_memory = false;

    await answer('memory_offer_created', { chatId: CHAT.id, offerId: offerId(), path: fresh.getFilePath() });

    expect(fresh.listEntries()).toEqual([]);
    expect(state.notes.at(-1)!.event).toMatchObject({ type: 'notice', text: expect.stringContaining('Memory is off') });
  });

  it('lands no held save for a chat that is no longer open here, so no reach widens to every vault', async () => {
    teamReader.answers = { 'tv-acme': 'read_only' };
    await call('MemorySave', { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' });
    makeHome();
    teamReader.answers = { 'tv-acme': 'allowed' };
    chatReaches.end(CHAT.id);

    await answer('memory_offer_created', { chatId: CHAT.id, offerId: offerId(), path: fresh.getFilePath() });

    expect(team.listEntries()).toEqual([]);
    expect(fresh.listEntries()).toEqual([]);
    expect(state.notes.at(-1)!.event).toMatchObject({ type: 'notice', text: expect.stringContaining('chat is closed') });
  });

  it('tells the chat when a held save could not land, after the card is answered', async () => {
    await call('MemorySave', { text: 'I like short answers', about: 'you' });
    makeHome();
    fresh.lock();

    await answer('memory_offer_created', { chatId: CHAT.id, offerId: offerId(), path: fresh.getFilePath() });

    expect(state.notes.map((n) => (n.event as { type: string }).type)).toEqual(['memory_home_offered', 'memory_home_answered', 'notice']);
    expect(state.notes[2]!.event).toMatchObject({ text: expect.stringMatching(/^A memory the agent tried to keep was not saved: .*locked/) });
    expect(fresh.isUnlocked()).toBe(false);
  });
});

describe('who may ask for memory', () => {
  const chat = { id: 'chat-1', name: 'A chat' };

  it('only a Conduit chat with a chat behind it; anything else gets the same refusal', () => {
    const only = { code: 'CONDUIT_CHATS_ONLY', message: 'Memory works in Conduit chats only.' };
    const answer = (r: ReturnType<typeof memoryCallerRefusal>) => (r === null ? null : r.payload);

    expect(answer(memoryCallerRefusal('MemorySave', 'outside', chat))).toEqual(only);
    expect(answer(memoryCallerRefusal('MemoryList', 'conduit', null))).toEqual(only);
    expect(answer(memoryCallerRefusal('MemorySave', 'outside', null))).toEqual(only);
    expect(memoryCallerRefusal('MemorySave', 'conduit', chat)).toBeNull();
  });

  it('refuses a chat with memory off, and asks about no chat when there is none', () => {
    const off = (id: string) => id === chat.id;

    expect(memoryCallerRefusal('MemorySave', 'conduit', chat, off)?.payload).toEqual({ code: 'MEMORY_OFF', message: 'Memory is off in this chat.' });
    expect(memoryCallerRefusal('MemorySave', 'conduit', { id: 'other', name: 'Other' }, off)).toBeNull();
    expect(memoryCallerRefusal('MemorySave', 'conduit', chat)).toBeNull();
  });

  it('has nothing to say about a request that is not about memory', () => {
    expect(memoryCallerRefusal('EntryList', 'outside', null)).toBeNull();
  });
});

describe("a Conduit chat's memory requests, in detail", () => {
  const messageOf = (r: { payload: unknown }) => payloadOf(r).message as string;

  it('tell the window an entry changed after a change, and say nothing when a save changed nothing', async () => {
    await call('MemorySave', { text: 'I like short answers', about: 'you' });
    expect(mainWindow.sent).toEqual(['vault:entry-changed']);
    expect(state.notes).toHaveLength(1);

    const again = payloadOf(await call('MemorySave', { text: 'I like short answers', about: 'you', replaces: [(payloadOf(await call('MemoryList', {})).memories as { id: string }[])[0].id] }));

    expect(again).toMatchObject({ status: 'saved' });
    expect(mainWindow.sent).toEqual(['vault:entry-changed']);
    expect(state.notes).toHaveLength(1);
  });

  it('read a text and an about that are not strings the way the tool says: refused, with what to send', async () => {
    const noText = payloadOf(await call('MemorySave', { about: 'you' }));
    const badAbout = payloadOf(await call('MemorySave', { text: 'I like short answers', about: 'nobody' }));

    expect(noText.code).toBe('INVALID_ARGUMENT');
    expect(badAbout).toMatchObject({ code: 'INVALID_ARGUMENT', message: 'about must be "you" (about the user) or "vault" (about the vault it is saved in).' });
    expect(personal.listEntries()).toEqual([]);
  });

  it('list only what holds the query, and refuse a query that is not text', async () => {
    await call('MemorySave', { text: 'I use zsh', about: 'you' });
    await call('MemorySave', { text: 'I like short answers', about: 'you' });

    const found = payloadOf(await call('MemoryList', { query: 'ZSH' })).memories as { text: string }[];

    expect(found.map((m) => m.text)).toEqual(['I use zsh']);
    expect(payloadOf(await call('MemoryList', { query: 42 }))).toEqual({ code: 'INVALID_REQUEST', message: 'query must be text. Nothing was done.' });
  });

  it('refuse ids that are not a list of text, for forget, replaces and a tidy\'s forget, and change nothing', async () => {
    const saved = payloadOf(await call('MemorySave', { text: 'I use zsh', about: 'you' }));
    const refusals = [
      await call('MemoryForget', { ids: [saved.id, 7, null] }),
      await call('MemoryForget', { ids: saved.id }),
      await call('MemorySave', { text: 'I use fish', about: 'you', replaces: [saved.id, 7] }),
      await call('MemoryTidy', { forget: [saved.id, {}] }),
    ].map(payloadOf);

    expect(refusals.map((r) => [r.code, r.message])).toEqual([
      ['INVALID_REQUEST', 'ids item 1 must be text. Nothing was done.'],
      ['INVALID_REQUEST', 'ids must be a list. Nothing was done.'],
      ['INVALID_REQUEST', 'replaces item 1 must be text. Nothing was done.'],
      ['INVALID_REQUEST', 'forget item 1 must be text. Nothing was done.'],
    ]);
    expect((payloadOf(await call('MemoryList', {})).memories as { text: string }[]).map((m) => m.text)).toEqual(['I use zsh']);
  });

  it('tidy with only a forget, and refuse a merge that is not a list of ids and a text', async () => {
    const a = payloadOf(await call('MemorySave', { text: 'I use zsh', about: 'you' })).id as string;
    const b = payloadOf(await call('MemorySave', { text: 'I use windows', about: 'you' })).id as string;
    const shape = 'merge is a list of { ids: [two or more memory ids], text: "the merged memory" }.';
    const bad = [
      'zsh',
      [{ ids: 'a', text: 'x' }],
      [{ ids: [a, 5], text: 'x' }],
      [{ ids: [a, b] }],
      [{ ids: [a, b], text: 5 }],
      [null],
    ];

    for (const merge of bad) {
      // Not a list of objects at all: refused before the request is read; the parts of each object: by the memory rules.
      const refusal = payloadOf(await call('MemoryTidy', { merge }));
      expect(refusal).toEqual(merge === 'zsh' ? { code: 'INVALID_REQUEST', message: 'merge must be a list. Nothing was done.' }
        : (merge as unknown[])[0] === null ? { code: 'INVALID_REQUEST', message: 'merge item 0 may not be null. Nothing was done.' }
          : { code: 'INVALID_ARGUMENT', message: shape });
    }
    const tidied = payloadOf(await call('MemoryTidy', { forget: [b] }));

    expect(tidied).toEqual({ merged: [], dropped: [{ id: b, vault: { id: 'lin-personal', name: 'Personal' } }] });
  });

  it('answer an unknown memory request and an unexpected failure with a code', async () => {
    expect(handleMemoryRequest({ type: 'MemoryBogus' }, state as unknown as Parameters<typeof handleMemoryRequest>[1], CHAT, null).payload).toEqual({ code: 'UNKNOWN_REQUEST', message: 'Unknown memory request MemoryBogus' });
    personal.createEntry = (() => {
      throw new Error('disk full');
    }) as typeof personal.createEntry;

    const failed = await call('MemorySave', { text: 'I use zsh', about: 'you' });

    expect(payloadOf(failed)).toMatchObject({ code: 'MEMORY_ERROR' });
    expect(messageOf(failed)).toContain('disk full');
    expect(state.notes).toEqual([]);
  });

  it('tell the chat a held save failed with the reason, or a plain line when there is none', () => {
    const deps = appMemoryOfferDeps(state as unknown as Parameters<typeof appMemoryOfferDeps>[0]);
    const save = { input: { text: 'I use zsh', about: 'you' as const }, editor: { kind: 'agent' as const, name: 'Claude' } };

    deps.failed(CHAT.id, save, new Error('The vault is locked.'));
    deps.failed(CHAT.id, save, 'broken');

    expect(state.notes.map((n) => (n.event as { text: string }).text)).toEqual([
      'A memory the agent tried to keep was not saved: The vault is locked.',
      'A memory the agent tried to keep was not saved: Conduit could not save it.',
    ]);
  });
});
