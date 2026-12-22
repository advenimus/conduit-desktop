// @vitest-environment node
// A chat's session takes acting requests only from that chat; reading and other sessions are left alone.
import { describe, expect, it } from 'vitest';
import { anotherChatMessage, anotherChatRefusal, otherOwner, SESSION_OF_ANOTHER_CHAT_CODE } from '../chat-sessions.js';
import type { SessionOpener } from '../../services/session-record.js';

const CHAT_A = { id: 'chat-a', name: 'Patch the web servers' };
const CHAT_B = { id: 'chat-b', name: 'Check the backups' };

const byChat = (chat: { id: string; name: string }): SessionOpener => ({ kind: 'chat', chat, agent: null });

function records(entries: Record<string, { name?: string; connection_type: string; openedBy: SessionOpener }>) {
  return {
    get: (id: string) => {
      const e = entries[id];
      return e ? { name: e.name, connection_type: e.connection_type, origin: { openedBy: e.openedBy } } : undefined;
    },
  };
}

const RECORDS = records({
  shell: { name: 'web-01', connection_type: 'ssh', openedBy: byChat(CHAT_A) },
  screen: { name: 'Windows box', connection_type: 'rdp', openedBy: byChat(CHAT_A) },
  manual: { connection_type: 'ssh', openedBy: { kind: 'manual' } },
  outside: { connection_type: 'ssh', openedBy: { kind: 'external_agent', agent: null } },
});

const write = (id: string) => ({ type: 'TerminalWrite', payload: { session_id: id, data: [120] } });

describe('otherOwner', () => {
  it('is null for the owning chat, and for sessions no chat owns', () => {
    expect(otherOwner(RECORDS.get('shell'), CHAT_A)).toBeNull();
    expect(otherOwner(RECORDS.get('manual'), CHAT_B)).toBeNull();
    expect(otherOwner(RECORDS.get('outside'), null)).toBeNull();
    expect(otherOwner(undefined, null)).toBeNull();
  });

  it('names the owning chat to another chat and to any caller that is no chat', () => {
    expect(otherOwner(RECORDS.get('shell'), CHAT_B)).toEqual(CHAT_A);
    expect(otherOwner(RECORDS.get('shell'), null)).toEqual(CHAT_A);
  });

  it('goes by the chat id, not its name', () => {
    const renamed = { id: CHAT_A.id, name: 'Renamed' };
    const sameName = { id: 'chat-c', name: CHAT_A.name };
    expect(otherOwner(RECORDS.get('shell'), renamed)).toBeNull();
    expect(otherOwner(RECORDS.get('shell'), sameName)).toEqual(CHAT_A);
  });
});

describe('anotherChatRefusal', () => {
  it('refuses another chat acting in the session, naming the owning chat', () => {
    expect(anotherChatRefusal(write('shell'), CHAT_B, RECORDS)).toEqual({
      type: 'Error',
      payload: { code: SESSION_OF_ANOTHER_CHAT_CODE, message: anotherChatMessage(CHAT_A, RECORDS.get('shell')!), reason: 'other_chat' },
    });
    expect(SESSION_OF_ANOTHER_CHAT_CODE).toBe('SESSION_OF_ANOTHER_CHAT');
  });

  it('lets the owning chat act, and anyone read', () => {
    expect(anotherChatRefusal(write('shell'), CHAT_A, RECORDS)).toBeNull();
    expect(anotherChatRefusal({ type: 'TerminalReadBuffer', payload: { session_id: 'shell', lines: 5 } }, CHAT_B, RECORDS)).toBeNull();
    expect(anotherChatRefusal({ type: 'RdpScreenshot', payload: { connection_id: 'screen' } }, CHAT_B, RECORDS)).toBeNull();
  });

  it('leaves sessions no chat owns, sessions not recorded and requests without a session to the other rules', () => {
    expect(anotherChatRefusal(write('manual'), CHAT_B, RECORDS)).toBeNull();
    expect(anotherChatRefusal(write('gone'), CHAT_B, RECORDS)).toBeNull();
    expect(anotherChatRefusal({ type: 'ConnectionList' }, CHAT_B, RECORDS)).toBeNull();
  });

  it('refuses closing, clicking and typing in a screen session too', () => {
    for (const request of [
      { type: 'ConnectionClose', payload: { id: 'screen' } },
      { type: 'RdpClick', payload: { connection_id: 'screen', x: 1, y: 1 } },
      { type: 'RdpType', payload: { connection_id: 'screen', text: 'x' } },
    ]) {
      expect(anotherChatRefusal(request, CHAT_B, RECORDS)?.payload.code).toBe(SESSION_OF_ANOTHER_CHAT_CODE);
    }
  });
});

describe('anotherChatMessage', () => {
  it('tells an agent to open its own session of a terminal asset, and that reading is allowed', () => {
    expect(anotherChatMessage(CHAT_A, RECORDS.get('shell')!)).toBe(
      'This session (web-01) belongs to another Conduit chat ("Patch the web servers"). Do not act in it. ' +
        'Open your own session for the same entry with connection_open_entry, or local_shell_create for a local shell. ' +
        'Reading it (terminal_read_pane) is still allowed.',
    );
  });

  it('tells an agent to wait for a one-connection asset and say so to the user', () => {
    expect(anotherChatMessage(CHAT_A, RECORDS.get('screen')!)).toBe(
      'This session (Windows box) belongs to another Conduit chat ("Patch the web servers"). Do not act in it. ' +
        'This asset takes one connection at a time, so do not open a second one. ' +
        'Tell the user you are waiting for the other chat to finish with it, and try again later. Reading it (screenshots) is still allowed.',
    );
  });

  it('names an unnamed session plainly, and a local shell by its reading tool', () => {
    expect(anotherChatMessage(CHAT_A, { connection_type: 'local_shell', origin: { openedBy: byChat(CHAT_A) } })).toMatch(
      /^This session belongs to .*Reading it \(terminal_read_pane\) is still allowed\.$/,
    );
    expect(anotherChatMessage(CHAT_A, { connection_type: 'command', origin: { openedBy: byChat(CHAT_A) } })).toMatch(/Reading it \(screenshots\)/);
  });
});
