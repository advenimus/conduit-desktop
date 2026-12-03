// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MANUAL, SessionRegistry, commandSessionRecord, webSessionRecord, type SessionRecord } from '../session-record.js';
import { SessionEnds, followSessionEnds } from '../session-ends.js';

const origin = { vault: null, entryId: null, openedBy: MANUAL };
const shell: SessionRecord = {
  session_id: 'shell-1', name: 'Local Shell', connection_type: 'local_shell', host: null, port: null,
  status: 'connected', created_at: 1, origin,
};

describe('SessionRegistry change listeners', () => {
  it('hears every session that opens or closes, and nothing when nothing changed', () => {
    const registry = new SessionRegistry();
    let heard = 0;
    registry.onChange(() => { heard += 1; });

    registry.register(shell);
    expect(heard).toBe(1);
    registry.delete('shell-1');
    expect(heard).toBe(2);
    registry.delete('shell-1');
    expect(heard).toBe(2);
    registry.register(shell);
    registry.clear();
    expect(heard).toBe(4);
    registry.clear();
    expect(heard).toBe(4);
  });
});

describe('the session record follows sessions that end', () => {
  it('forgets a session any manager reports ended, and keeps the rest', () => {
    const terminals = new SessionEnds();
    const pages = new SessionEnds();
    const registry = new SessionRegistry();
    followSessionEnds(registry, [{ onSessionEnded: (l) => terminals.on(l) }, { onSessionEnded: (l) => pages.on(l) }]);
    registry.register(shell);
    registry.register(webSessionRecord('web-1', 'https://example.com', origin));
    registry.register(commandSessionRecord('cmd-1', 'Restart', origin));

    terminals.report('shell-1', {});
    pages.report('web-1', {});

    expect([...registry.values()].map((r) => r.session_id)).toEqual(['cmd-1']);
  });
});

describe('SessionRegistry job count', () => {
  it('counts terminal, RDP and VNC sessions as jobs but not web pages or command runs, which are counted as sessions elsewhere', () => {
    const registry = new SessionRegistry();
    registry.register(shell);
    registry.register(webSessionRecord('web-1', 'https://example.com', origin));
    registry.register(commandSessionRecord('cmd-1', 'Restart', origin));

    expect(registry.size).toBe(3);
    expect(registry.jobCount()).toBe(1);
  });
});
