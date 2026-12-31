// @vitest-environment node
// A chat's sessions close 30 minutes after its agent is done when nobody touches them. Touching is
// the user's input, Take over, or the agent working again. A taken-over session stays open.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatSessionIdle, AGENT_DONE_CLOSE_MS } from '../chat-session-idle.js';
import { MANUAL, SessionRegistry, type SessionOpener, type SessionRecord } from '../session-record.js';
import { SessionDrivers } from '../session-drivers.js';

const MINUTE = 60_000;
const CHAT_A = { id: 'chat-a', name: 'Patch the web servers' };
const CHAT_B = { id: 'chat-b', name: 'Check the backups' };

function record(id: string, openedBy: SessionOpener): SessionRecord {
  return { session_id: id, name: id, connection_type: 'ssh', host: 'h', port: 22, status: 'connected', created_at: 1, origin: { vault: null, entryId: null, openedBy } };
}

const byChat = (chat: { id: string; name: string }): SessionOpener => ({ kind: 'chat', chat, agent: null });

let registry: InstanceType<typeof SessionRegistry>;
let drivers: SessionDrivers;
let closed: string[];
let idle: ChatSessionIdle;

beforeEach(() => {
  vi.useFakeTimers();
  registry = new SessionRegistry();
  drivers = new SessionDrivers(registry);
  closed = [];
  idle = new ChatSessionIdle({
    records: registry,
    drivers,
    close: (id) => {
      closed.push(id);
      registry.delete(id);
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

function openWhileWorking(id: string, chat = CHAT_A): void {
  idle.agentWorking(chat.id);
  registry.register(record(id, byChat(chat)));
}

describe("a chat's sessions after its agent is done", () => {
  it('close 30 minutes after the agent is done', () => {
    openWhileWorking('s-1');
    idle.agentDone(CHAT_A.id);
    vi.advanceTimersByTime(AGENT_DONE_CLOSE_MS - 1);
    expect(closed).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(closed).toEqual(['s-1']);
    expect(AGENT_DONE_CLOSE_MS).toBe(30 * MINUTE);
  });

  it('stay open while the agent works, however long', () => {
    openWhileWorking('s-1');
    vi.advanceTimersByTime(3 * AGENT_DONE_CLOSE_MS);
    expect(closed).toEqual([]);
  });

  it('wait again from the start when the agent works again and is done again', () => {
    openWhileWorking('s-1');
    idle.agentDone(CHAT_A.id);
    vi.advanceTimersByTime(20 * MINUTE);
    idle.agentWorking(CHAT_A.id);
    vi.advanceTimersByTime(20 * MINUTE);
    idle.agentDone(CHAT_A.id);
    vi.advanceTimersByTime(29 * MINUTE);
    expect(closed).toEqual([]);
    vi.advanceTimersByTime(MINUTE);
    expect(closed).toEqual(['s-1']);
  });

  it("wait again from the start after the user's input", () => {
    openWhileWorking('s-1');
    idle.agentDone(CHAT_A.id);
    vi.advanceTimersByTime(20 * MINUTE);
    idle.touched('s-1');
    vi.advanceTimersByTime(29 * MINUTE);
    expect(closed).toEqual([]);
    vi.advanceTimersByTime(MINUTE);
    expect(closed).toEqual(['s-1']);
  });

  it('stay open once the user takes one over, and wait from the start after Hand back', () => {
    openWhileWorking('s-1');
    idle.agentDone(CHAT_A.id);
    vi.advanceTimersByTime(20 * MINUTE);
    drivers.takeOver('s-1');
    vi.advanceTimersByTime(3 * AGENT_DONE_CLOSE_MS);
    expect(closed).toEqual([]);
    drivers.handBack('s-1');
    vi.advanceTimersByTime(29 * MINUTE);
    expect(closed).toEqual([]);
    vi.advanceTimersByTime(MINUTE);
    expect(closed).toEqual(['s-1']);
  });

  it("follow each chat's own agent", () => {
    openWhileWorking('s-a', CHAT_A);
    openWhileWorking('s-b', CHAT_B);
    idle.agentDone(CHAT_A.id);
    vi.advanceTimersByTime(AGENT_DONE_CLOSE_MS);
    expect(closed).toEqual(['s-a']);
  });

  it('leave manual sessions and external agents\' sessions alone', () => {
    registry.register(record('manual', MANUAL));
    registry.register(record('outside', { kind: 'external_agent', agent: null }));
    idle.agentDone(CHAT_A.id);
    vi.advanceTimersByTime(3 * AGENT_DONE_CLOSE_MS);
    expect(closed).toEqual([]);
  });

  it('do not close a new session that took the id of one that ended', () => {
    openWhileWorking('s-1');
    idle.agentDone(CHAT_A.id);
    vi.advanceTimersByTime(20 * MINUTE);
    registry.delete('s-1');
    idle.agentWorking(CHAT_A.id);
    registry.register(record('s-1', byChat(CHAT_A)));
    vi.advanceTimersByTime(3 * AGENT_DONE_CLOSE_MS);
    expect(closed).toEqual([]);
  });

  it('close a session the chat opened while no turn was known to run, 30 minutes on', () => {
    registry.register(record('s-1', byChat(CHAT_A)));
    vi.advanceTimersByTime(AGENT_DONE_CLOSE_MS);
    expect(closed).toEqual(['s-1']);
  });

  it('keep their wait when other sessions open, close or change hands', () => {
    openWhileWorking('s-1');
    idle.agentDone(CHAT_A.id);
    vi.advanceTimersByTime(20 * MINUTE);
    openWhileWorking('s-2', CHAT_B);
    registry.register(record('manual', MANUAL));
    registry.delete('manual');
    vi.advanceTimersByTime(10 * MINUTE);
    expect(closed).toEqual(['s-1']);
  });

  it('take a touch after another session opened as one restart, not two waits', () => {
    openWhileWorking('s-1');
    idle.agentDone(CHAT_A.id);
    vi.advanceTimersByTime(20 * MINUTE);
    openWhileWorking('s-2', CHAT_B);
    vi.advanceTimersByTime(5 * MINUTE);
    idle.touched('s-1');
    vi.advanceTimersByTime(29 * MINUTE);
    expect(closed).toEqual([]);
    vi.advanceTimersByTime(MINUTE);
    expect(closed).toEqual(['s-1']);
  });

  it('ignore a touch on a session that is not waiting', () => {
    openWhileWorking('s-1');
    expect(() => idle.touched('s-1')).not.toThrow();
    expect(() => idle.touched('missing')).not.toThrow();
    vi.advanceTimersByTime(3 * AGENT_DONE_CLOSE_MS);
    expect(closed).toEqual([]);
  });

  it('do not close a session that ended and came back under its id for another chat', () => {
    openWhileWorking('s-1');
    idle.agentDone(CHAT_A.id);
    vi.advanceTimersByTime(20 * MINUTE);
    idle.agentWorking(CHAT_B.id);
    registry.register(record('s-1', byChat(CHAT_B)));
    vi.advanceTimersByTime(3 * AGENT_DONE_CLOSE_MS);
    expect(closed).toEqual([]);
  });

  it('are tried again 30 minutes on when one did not close', () => {
    const tries: string[] = [];
    const stubborn = new SessionRegistry();
    new ChatSessionIdle({ records: stubborn, drivers: new SessionDrivers(stubborn), close: (id) => tries.push(id) });
    stubborn.register(record('s-1', byChat(CHAT_A)));
    vi.advanceTimersByTime(AGENT_DONE_CLOSE_MS);
    stubborn.register(record('s-2', byChat(CHAT_B)));
    stubborn.delete('s-2');
    vi.advanceTimersByTime(AGENT_DONE_CLOSE_MS);
    expect(tries).toEqual(['s-1', 's-1']);
  });

  it('stay open once it becomes a manual session', () => {
    openWhileWorking('s-1');
    idle.agentDone(CHAT_A.id);
    registry.register(record('s-1', MANUAL));
    vi.advanceTimersByTime(3 * AGENT_DONE_CLOSE_MS);
    expect(closed).toEqual([]);
  });
});

describe("a chat's own events", () => {
  const after = (...events: Array<Parameters<ChatSessionIdle['heard']>[1]>) => {
    registry.register(record('s-1', byChat(CHAT_A)));
    const told = events.map((event) => idle.heard(CHAT_A.id, event));
    vi.advanceTimersByTime(AGENT_DONE_CLOSE_MS);
    return { told, closed };
  };

  it('start and end its work', () => {
    expect(after({ type: 'user_message', text: 'Check the backups', id: 'm-1' })).toEqual({ told: [true], closed: [] });
    expect(after({ type: 'text_delta', text: 'On it' }, { type: 'turn_ended', outcome: 'done' })).toEqual({ told: [false, true], closed: ['s-1'] });
  });

  it.each([{ type: 'ended' }, { type: 'paused', reason: 'vault_locked', vault: { id: 'v-1', name: 'Work', kind: 'personal', path: null }, cause: 'locked', closed: [] }] as Array<Parameters<ChatSessionIdle['heard']>[1]>)('end its work too when it is $type', (event) => {
    idle.agentWorking(CHAT_A.id);
    expect(after(event)).toEqual({ told: [true], closed: ['s-1'] });
  });

  it('start no work with a message found read once its reply was over, so its sessions still close', () => {
    expect(after({ type: 'user_message', text: 'Skip web-02', midReply: true })).toEqual({ told: [false], closed: ['s-1'] });
  });
});
