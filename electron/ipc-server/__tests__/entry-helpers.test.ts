// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));

const { resolveEntryId } = await import('../entry-helpers.js');
const { SessionRegistry } = await import('../../services/session-record.js');

const ENTRIES = [
  { id: 'e-ssh', name: 'Web server', entry_type: 'ssh', host: '10.0.0.5', port: 22 },
  { id: 'e-ssh-2', name: 'Web server (deploy user)', entry_type: 'ssh', host: '10.0.0.5', port: 22 },
];

function stateWith(entryId: string | null) {
  const mcpConnections = new SessionRegistry();
  mcpConnections.register({
    session_id: 'ssh-1', name: 'x', connection_type: 'ssh', host: '10.0.0.5', port: 22, status: 'connected', created_at: 1,
    origin: { vault: { kind: 'personal', vaultId: 'lin-mine' }, entryId, openedBy: { kind: 'manual' } },
  });
  return { mcpConnections, getActiveVault: () => ({ isUnlocked: () => true, listEntries: () => ENTRIES }) } as never;
}

describe('resolveEntryId', () => {
  it('turns a session id into the entry the session was opened from', () => {
    expect(resolveEntryId('ssh-1', stateWith('e-ssh-2'))).toBe('e-ssh-2');
  });

  it('leaves a session with no entry unresolved instead of guessing from host and port', () => {
    expect(resolveEntryId('ssh-1', stateWith(null))).toBe('ssh-1');
  });

  it('passes an entry id through', () => {
    expect(resolveEntryId('e-ssh', stateWith('e-ssh-2'))).toBe('e-ssh');
  });
});
