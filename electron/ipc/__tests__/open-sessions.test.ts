// @vitest-environment node
/** The renderer reads every live session and who opened it: Manual, or an external agent by the name it gives itself. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));

const { listOpenSessions, pushOpenSessions, OPEN_SESSIONS_CHANGED_EVENT } = await import('../open-sessions.js');
const { MANUAL, SessionRegistry, externalAgent } = await import('../../services/session-record.js');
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

    expect(listOpenSessions(registry)).toEqual([
      { sessionId: 's-1', name: 'nas-01', connectionType: 'ssh', vault: personal, entryId: 'e-1', openedBy: { kind: 'manual' } },
      { sessionId: 's-2', name: 'hd-dc01', connectionType: 'rdp', vault: team, entryId: 'e-2', openedBy: { kind: 'external_agent', name: 'Claude Code' } },
      { sessionId: 's-3', name: 'Local Shell', connectionType: 'local_shell', vault: null, entryId: null, openedBy: { kind: 'manual' } },
    ]);
  });

  it('gives an agent that sent no name no name, and never its process or connection id', () => {
    const registry = new SessionRegistry();
    registry.register(record('s-1', 'web', 'web', { vault: null, entryId: null, openedBy: externalAgent(null) }));
    registry.register(record('s-2', 'web', 'web', { vault: null, entryId: null, openedBy: externalAgent({ id: 'a', pid: 1, client: '  ' }) }));
    registry.register(record('s-3', 'web', 'web', { vault: null, entryId: null, openedBy: externalAgent({ id: 'agent-9', pid: 4242, client: 'my-helper' }) }));

    const listed = listOpenSessions(registry);
    expect(listed.map((s) => s.openedBy)).toEqual([
      { kind: 'external_agent', name: null },
      { kind: 'external_agent', name: null },
      { kind: 'external_agent', name: 'my-helper' },
    ]);
    expect(JSON.stringify(listed)).not.toContain('4242');
    expect(JSON.stringify(listed)).not.toContain('agent-9');
  });
});

describe('open sessions push', () => {
  it('sends the whole list after every session that opens or closes', () => {
    const registry = new SessionRegistry();
    const send = vi.fn();
    pushOpenSessions(registry, send);

    registry.register(record('s-1', 'nas-01', 'ssh', { vault: personal, entryId: 'e-1', openedBy: MANUAL }));
    expect(send).toHaveBeenLastCalledWith(OPEN_SESSIONS_CHANGED_EVENT, [expect.objectContaining({ sessionId: 's-1' })]);

    registry.delete('s-1');
    expect(send).toHaveBeenLastCalledWith(OPEN_SESSIONS_CHANGED_EVENT, []);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
