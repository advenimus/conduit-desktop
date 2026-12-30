// @vitest-environment node
// Archiving or deleting a chat ends its sessions: they close, or the user keeps them as manual
// sessions. A session the user took over becomes a manual session and stays open either way.
import { describe, expect, it } from 'vitest';
import { endChatSessions } from '../chat-sessions-end.js';
import { MANUAL, SessionRegistry, type SessionOpener, type SessionRecord } from '../session-record.js';
import { SessionDrivers } from '../session-drivers.js';

const CHAT_A = { id: 'chat-a', name: 'Patch the web servers' };
const CHAT_B = { id: 'chat-b', name: 'Check the backups' };

function record(id: string, openedBy: SessionOpener): SessionRecord {
  return { session_id: id, name: id, connection_type: 'ssh', host: 'h', port: 22, status: 'connected', created_at: 1, origin: { vault: null, entryId: null, openedBy } };
}

function setup() {
  const registry = new SessionRegistry();
  const drivers = new SessionDrivers(registry);
  registry.register(record('a-1', { kind: 'chat', chat: CHAT_A, agent: null }));
  registry.register(record('a-2', { kind: 'chat', chat: CHAT_A, agent: null }));
  registry.register(record('b-1', { kind: 'chat', chat: CHAT_B, agent: null }));
  registry.register(record('manual', MANUAL));
  registry.register(record('outside', { kind: 'external_agent', agent: null }));
  return { registry, drivers };
}

const openers = (registry: InstanceType<typeof SessionRegistry>) =>
  Object.fromEntries([...registry.values()].map((r) => [r.session_id, r.origin.openedBy.kind]));

describe("ending a chat's sessions", () => {
  it("names only that chat's sessions to close", () => {
    const { registry, drivers } = setup();
    expect(endChatSessions(registry, drivers, CHAT_A.id, true)).toEqual(['a-1', 'a-2']);
    expect(openers(registry)).toEqual({ 'a-1': 'chat', 'a-2': 'chat', 'b-1': 'chat', manual: 'manual', outside: 'external_agent' });
  });

  it('keeps them open as manual sessions when the user says so', () => {
    const { registry, drivers } = setup();
    expect(endChatSessions(registry, drivers, CHAT_A.id, false)).toEqual([]);
    expect(openers(registry)).toEqual({ 'a-1': 'manual', 'a-2': 'manual', 'b-1': 'chat', manual: 'manual', outside: 'external_agent' });
  });

  it('keeps a taken-over session open as a manual session the user drives', () => {
    const { registry, drivers } = setup();
    drivers.takeOver('a-2');
    expect(endChatSessions(registry, drivers, CHAT_A.id, true)).toEqual(['a-1']);
    expect(registry.get('a-2')?.origin.openedBy).toEqual(MANUAL);
    expect(drivers.driverOf('a-2')).toBe('user');
    expect(drivers.isTakenOver('a-2')).toBe(false);
  });
});
