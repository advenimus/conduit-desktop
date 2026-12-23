// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MANUAL, SessionRegistry, sessionKey, agentOpener, commandSessionRecord, openedByAgent, owningChat, webSessionRecord, type SessionRecord } from '../session-record.js';
import { runInChat } from '../request-caller.js';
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

describe('a web session record', () => {
  it('is named after the host when nothing else names it, and by the entry when it was opened from one', () => {
    expect(webSessionRecord('web-1', 'https://127.0.0.1:8443/status', origin).name).toBe('Web 127.0.0.1');
    expect(webSessionRecord('web-1', 'https://127.0.0.1:8443/status', origin, Date.now(), 'Intranet Status').name).toBe('Intranet Status');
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

describe('who opened a session', () => {
  const agent = { id: 'agent-1', pid: null, client: 'claude-code' };
  const chat = { id: 'chat-1', name: 'Patch the web servers' };

  it('is the chat whose request is being served, else an external agent', () => {
    expect(agentOpener(agent)).toEqual({ kind: 'external_agent', agent });
    expect(runInChat(chat, () => agentOpener(agent))).toEqual({ kind: 'chat', chat, agent });
  });

  it("names the owning chat of a chat's session only", () => {
    expect(owningChat({ origin: { vault: null, entryId: null, openedBy: { kind: 'chat', chat, agent } } })).toEqual(chat);
    expect(owningChat({ origin: { vault: null, entryId: null, openedBy: { kind: 'external_agent', agent } } })).toBeNull();
    expect(owningChat(shell)).toBeNull();
  });

  it("counts a session as the sending agent's own when that agent opened it, for a chat or not", () => {
    expect(openedByAgent({ kind: 'external_agent', agent }, agent)).toBe(true);
    expect(openedByAgent({ kind: 'chat', chat, agent }, agent)).toBe(true);
    expect(openedByAgent({ kind: 'chat', chat, agent }, { ...agent, id: 'agent-2' })).toBe(false);
    expect(openedByAgent({ kind: 'external_agent', agent: null }, agent)).toBe(false);
    expect(openedByAgent(MANUAL, agent)).toBe(false);
    expect(openedByAgent(undefined, agent)).toBe(false);
    expect(openedByAgent({ kind: 'external_agent', agent }, null)).toBe(false);
  });

  it('records a session anew for its new owner', () => {
    const registry = new SessionRegistry();
    let heard = 0;
    registry.onChange(() => { heard += 1; });
    registry.register({ ...shell, origin: { ...origin, openedBy: { kind: 'chat', chat, agent } } });
    const before = registry.get('shell-1');
    registry.reassign('shell-1', MANUAL);
    registry.reassign('missing', MANUAL);
    expect(registry.get('shell-1')).toEqual(shell);
    expect(registry.get('shell-1')).not.toBe(before);
    expect(heard).toBe(2);
  });

  it('knows a session by the same key through every new owner, and a new session under its id by another', () => {
    const registry = new SessionRegistry();
    const key = () => sessionKey(registry.get('shell-1')!);
    registry.register({ ...shell });
    const opened = key();
    registry.reassign('shell-1', { kind: 'chat', chat, agent });
    registry.reassign('shell-1', MANUAL);
    expect(key()).toBe(opened);
    registry.register({ ...shell });
    expect(key()).not.toBe(opened);
  });
});
