// @vitest-environment node
/** The renderer reads every live session and who opened it: Manual, or an external agent by the name it gives itself. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));

const { ipcMain } = await import('electron');
const { AppState } = await import('../../services/state.js');
const { listOpenSessions, pushOpenSessions, registerOpenSessionHandlers, sessionsOpenedByUser, takeOverSession, OPEN_SESSIONS_CHANGED_EVENT } = await import('../open-sessions.js');
const { MANUAL, SessionRegistry, externalAgent } = await import('../../services/session-record.js');
const { SessionDrivers } = await import('../../services/session-drivers.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { runInSession } = await import('../../services/request-caller.js');
const { setChatTitleSource } = await import('../../services/chats/chat-title-now.js');
import type { SessionOrigin, SessionRecord } from '../../services/session-record.js';

function record(id: string, name: string, type: string, origin: SessionOrigin): SessionRecord {
  return { session_id: id, name, connection_type: type, host: 'h', port: 22, status: 'connected', created_at: 1, origin };
}

const personal = { kind: 'personal' as const, vaultId: 'lineage-1' };
const team = { kind: 'team' as const, vaultId: 'tv-1' };

describe('open sessions list', () => {
  it('lists every live session in the order opened, with its vault, entry and opener', () => {
    const registry = new SessionRegistry();
    registry.register(record('s-1', 'nas-01', 'ssh', { vault: personal, entryId: 'e-1', openedBy: MANUAL }));
    registry.register(record('s-2', 'hd-dc01', 'rdp', {
      vault: team,
      entryId: 'e-2',
      openedBy: externalAgent({ id: 'agent-7', pid: 4242, client: 'claude-code' }),
    }));
    registry.register(record('s-3', 'Local Shell', 'local_shell', { vault: null, entryId: null, openedBy: MANUAL }));

    expect(listOpenSessions(registry, new SessionDrivers(registry))).toEqual([
      { sessionId: 's-1', name: 'nas-01', connectionType: 'ssh', vault: personal, entryId: 'e-1', openedBy: { kind: 'manual' }, takenOver: false },
      { sessionId: 's-2', name: 'hd-dc01', connectionType: 'rdp', vault: team, entryId: 'e-2', openedBy: { kind: 'external_agent', name: 'Claude Code' }, takenOver: false },
      { sessionId: 's-3', name: 'Local Shell', connectionType: 'local_shell', vault: null, entryId: null, openedBy: { kind: 'manual' }, takenOver: false },
    ]);
  });

  it('gives an agent that sent no name no name, and never its process or connection id', () => {
    const registry = new SessionRegistry();
    registry.register(record('s-1', 'web', 'web', { vault: null, entryId: null, openedBy: externalAgent(null) }));
    registry.register(record('s-2', 'web', 'web', { vault: null, entryId: null, openedBy: externalAgent({ id: 'a', pid: 1, client: '  ' }) }));
    registry.register(record('s-3', 'web', 'web', { vault: null, entryId: null, openedBy: externalAgent({ id: 'agent-9', pid: 4242, client: 'my-helper' }) }));

    const listed = listOpenSessions(registry, new SessionDrivers(registry));
    expect(listed.map((s) => s.openedBy)).toEqual([
      { kind: 'external_agent', name: null },
      { kind: 'external_agent', name: null },
      { kind: 'external_agent', name: 'my-helper' },
    ]);
    expect(JSON.stringify(listed)).not.toContain('4242');
    expect(JSON.stringify(listed)).not.toContain('agent-9');
  });

  it("names the chat that owns a chat's session, and never its agent's process", () => {
    const registry = new SessionRegistry();
    const chat = { id: 'chat-1', name: 'Patch the web servers' };
    registry.register(record('s-1', 'nas-01', 'ssh', { vault: personal, entryId: 'e-1', openedBy: { kind: 'chat', chat, agent: { id: 'agent-9', pid: 4242, client: 'claude-code' } } }));

    const listed = listOpenSessions(registry, new SessionDrivers(registry));
    expect(listed[0].openedBy).toEqual({ kind: 'chat', chatId: 'chat-1', name: 'Patch the web servers' });
    expect(JSON.stringify(listed)).not.toContain('4242');
    setChatTitleSource((id) => (id === 'chat-1' ? 'Web server patching' : null));
    try {
      expect(listOpenSessions(registry, new SessionDrivers(registry))[0].openedBy).toEqual({ kind: 'chat', chatId: 'chat-1', name: 'Web server patching' });
    } finally {
      setChatTitleSource(null);
    }
  });
});

describe('open sessions push', () => {
  it('sends the whole list after every session that opens or closes', () => {
    const registry = new SessionRegistry();
    const send = vi.fn();
    pushOpenSessions(registry, new SessionDrivers(registry), send);

    registry.register(record('s-1', 'nas-01', 'ssh', { vault: personal, entryId: 'e-1', openedBy: MANUAL }));
    expect(send).toHaveBeenLastCalledWith(OPEN_SESSIONS_CHANGED_EVENT, [expect.objectContaining({ sessionId: 's-1' })]);

    registry.delete('s-1');
    expect(send).toHaveBeenLastCalledWith(OPEN_SESSIONS_CHANGED_EVENT, []);
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('Take over in the list', () => {
  const agent = externalAgent({ id: 'agent-7', pid: 4242, client: 'claude-code' });

  it('marks a session the user took over, and sends the list after Take over and Hand back', () => {
    const registry = new SessionRegistry();
    const drivers = new SessionDrivers(registry);
    const send = vi.fn();
    pushOpenSessions(registry, drivers, send);
    registry.register(record('s-1', 'hd-dc01', 'rdp', { vault: team, entryId: 'e-2', openedBy: agent }));

    drivers.takeOver('s-1');
    expect(send).toHaveBeenLastCalledWith(OPEN_SESSIONS_CHANGED_EVENT, [expect.objectContaining({ sessionId: 's-1', takenOver: true })]);
    expect(listOpenSessions(registry, drivers)[0].takenOver).toBe(true);

    drivers.handBack('s-1');
    expect(send).toHaveBeenLastCalledWith(OPEN_SESSIONS_CHANGED_EVENT, [expect.objectContaining({ sessionId: 's-1', takenOver: false })]);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('takes down the questions that wait for that session, and none when it is not an agent\'s', async () => {
    const mcpConnections = new SessionRegistry();
    const state = { sessionDrivers: new SessionDrivers(mcpConnections), approvalQueue: new ApprovalQueue() };
    mcpConnections.register(record('s-1', 'nas-01', 'ssh', { vault: personal, entryId: 'e-1', openedBy: agent }));
    mcpConnections.register(record('mine', 'nas-02', 'ssh', { vault: personal, entryId: 'e-2', openedBy: MANUAL }));
    const ask = (sessionId: string) => runInSession(sessionId, () => state.approvalQueue.ask({
      kind: 'always_ask',
      vault: { id: 'lineage-1', name: 'Work' },
      agent_name: 'Claude Code',
      detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'always-ask', target: sessionId, summary: 'reboot' },
    }));
    const asked = ask('s-1');
    void ask('mine');

    expect(takeOverSession(state, 'mine')).toBe(false);
    expect(state.approvalQueue.listPending()).toHaveLength(2);
    expect(takeOverSession(state, 's-1')).toBe(true);
    expect(await asked).toEqual({ choice: 'deny', note: expect.stringContaining('took over this session') });
    expect(state.approvalQueue.listPending().map((q) => (q.detail as { target?: string }).target)).toEqual(['mine']);
  });
});

describe('what the window asks about open sessions', () => {
  it('lists them, takes one over, hands it back and closes it, and is told of each change while it is there', async () => {
    const mcpConnections = new SessionRegistry();
    const send = vi.fn();
    const closeSessions = vi.fn(async () => undefined);
    const state = {
      mcpConnections, closeSessions, sessionDrivers: new SessionDrivers(mcpConnections), approvalQueue: new ApprovalQueue(),
      getMainWindow: (): unknown => ({ isDestroyed: () => false, webContents: { send } }),
    };
    const instance = vi.spyOn(AppState, 'getInstance').mockReturnValue(state as never);
    vi.mocked(ipcMain.handle).mockClear();
    registerOpenSessionHandlers();
    instance.mockRestore();
    const handlers = new Map(vi.mocked(ipcMain.handle).mock.calls);
    const call = (channel: string, args?: unknown) => handlers.get(channel)!({} as never, args);

    mcpConnections.register(record('s-1', 'nas-01', 'ssh', { vault: personal, entryId: 'e-1', openedBy: externalAgent(null) }));
    const asked = runInSession('s-1', () => state.approvalQueue.ask({
      kind: 'always_ask',
      vault: { id: 'lineage-1', name: 'Work' },
      agent_name: 'Claude Code',
      detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'always-ask', target: 's-1', summary: 'reboot' },
    }));

    expect(call('session_take_over', { sessionId: 's-1' })).toBe(true);
    expect(await asked).toMatchObject({ choice: 'deny' });
    expect(call('open_sessions_list')).toEqual([expect.objectContaining({ sessionId: 's-1', takenOver: true })]);
    expect(send).toHaveBeenLastCalledWith(OPEN_SESSIONS_CHANGED_EVENT, call('open_sessions_list'));
    call('session_hand_back', { sessionId: 's-1' });
    expect(call('open_sessions_list')).toEqual([expect.objectContaining({ sessionId: 's-1', takenOver: false })]);
    send.mockClear();
    for (const gone of [null, { isDestroyed: () => true, webContents: { send } }]) {
      state.getMainWindow = () => gone;
      call('session_take_over', { sessionId: 's-1' });
      call('session_hand_back', { sessionId: 's-1' });
    }
    expect(send).not.toHaveBeenCalled();
    await call('open_session_close', { sessionId: 'gone' });
    expect(closeSessions).not.toHaveBeenCalled();
    await call('open_session_close', { sessionId: 's-1' });
    expect(closeSessions).toHaveBeenCalledWith(['s-1']);
  });
});

describe('the sessions Close My Sessions closes', () => {
  it('holds only the sessions the user opened, never a chat\'s or an outside agent\'s', () => {
    const registry = new SessionRegistry();
    registry.register(record('mine-1', 'nas-01', 'ssh', { vault: personal, entryId: 'e-1', openedBy: MANUAL }));
    registry.register(record('chat-1', 'hd-dc01', 'rdp', { vault: personal, entryId: 'e-2', openedBy: { kind: 'chat', chat: { id: 'c-1', name: 'Patch' }, agent: null } }));
    registry.register(record('agent-1', 'web', 'web', { vault: null, entryId: null, openedBy: externalAgent(null) }));
    registry.register(record('mine-2', 'Local Shell', 'local_shell', { vault: null, entryId: null, openedBy: MANUAL }));
    expect(sessionsOpenedByUser(registry)).toEqual(['mine-1', 'mine-2']);
  });

  it('is empty when the user opened none', () => {
    const registry = new SessionRegistry();
    registry.register(record('agent-1', 'web', 'web', { vault: null, entryId: null, openedBy: externalAgent(null) }));
    expect(sessionsOpenedByUser(registry)).toEqual([]);
  });
});
