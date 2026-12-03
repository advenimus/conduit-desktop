// @vitest-environment node
/** While the user drives a session they took over, agents may read it but not act in it. */
import { describe, expect, it } from 'vitest';
import { sessionTakenOverMessage, takenOverRefusal } from '../taken-over.js';

const SESSIONS: Record<string, { name: string; connection_type: string }> = {
  'ssh-1': { name: 'nas-01', connection_type: 'ssh' },
  'rdp-1': { name: 'hd-dc01', connection_type: 'rdp' },
  'web-1': { name: 'Web router', connection_type: 'web' },
};

function lookup(takenOver: string[]) {
  return {
    sessionDrivers: { isTakenOver: (id: string) => takenOver.includes(id) },
    mcpConnections: { get: (id: string) => SESSIONS[id] },
  };
}

describe('takenOverRefusal', () => {
  it('refuses an acting request on a taken-over session, naming it', () => {
    expect(takenOverRefusal({ type: 'RdpClick', payload: { connection_id: 'rdp-1', x: 1, y: 2 } }, lookup(['rdp-1']))).toEqual({
      type: 'Error',
      payload: {
        code: 'SESSION_TAKEN_OVER',
        reason: 'user',
        message: 'The user took over this session (hd-dc01) and is driving it by hand. Do not act in it until they hand it back. ' +
          'Do not open a second login to the same machine. Tell the user you are waiting for it, or go on with other work. ' +
          'Reading it (screenshots) is still allowed.',
      },
    });
  });

  it('lets reads, other sessions and requests of no session run', () => {
    const state = lookup(['rdp-1']);
    expect(takenOverRefusal({ type: 'RdpScreenshot', payload: { connection_id: 'rdp-1' } }, state)).toBeNull();
    expect(takenOverRefusal({ type: 'TerminalWrite', payload: { session_id: 'ssh-1' } }, state)).toBeNull();
    expect(takenOverRefusal({ type: 'ConnectionList', payload: {} }, state)).toBeNull();
    expect(takenOverRefusal({ type: 'ConnectionClose' }, state)).toBeNull();
  });

  it('refuses closing a taken-over session', () => {
    expect(takenOverRefusal({ type: 'ConnectionClose', payload: { id: 'ssh-1' } }, lookup(['ssh-1']))?.payload.code).toBe('SESSION_TAKEN_OVER');
  });
});

describe('sessionTakenOverMessage', () => {
  it('points a terminal at terminal_read_pane and says nothing of a second login', () => {
    expect(sessionTakenOverMessage('nas-01', 'ssh')).toBe(
      'The user took over this session (nas-01) and is driving it by hand. Do not act in it until they hand it back. ' +
      'Tell the user you are waiting for it, or go on with other work. Reading it (terminal_read_pane) is still allowed.',
    );
    expect(sessionTakenOverMessage(null, 'local_shell')).toContain('took over this session and is driving');
    expect(sessionTakenOverMessage(null, 'local_shell')).toContain('(terminal_read_pane)');
  });

  it('warns of a second login only for remote desktops', () => {
    expect(sessionTakenOverMessage('x', 'vnc')).toContain('Do not open a second login to the same machine.');
    expect(sessionTakenOverMessage('Web router', 'web')).not.toContain('second login');
    expect(sessionTakenOverMessage('Web router', 'web')).toContain('Reading it (screenshots)');
    expect(sessionTakenOverMessage('x', null)).not.toContain('second login');
  });
});

describe('a taken-over session the record no longer names', () => {
  it('is still refused, as this session', () => {
    const refused = takenOverRefusal({ type: 'TerminalWrite', payload: { session_id: 'gone' } }, lookup(['gone']));
    expect(refused?.payload.message).toContain('The user took over this session and is driving it by hand.');
    expect(refused?.payload.message).toContain('Reading it (screenshots)');
  });
});
