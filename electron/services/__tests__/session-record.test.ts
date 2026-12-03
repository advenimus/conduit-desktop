// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MANUAL, SessionRegistry, commandSessionRecord, webSessionRecord, type SessionRecord } from '../session-record.js';

const origin = { vault: null, entryId: null, openedBy: MANUAL };
const shell: SessionRecord = {
  session_id: 'shell-1', name: 'Local Shell', connection_type: 'local_shell', host: null, port: null,
  status: 'connected', created_at: 1, origin,
};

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
