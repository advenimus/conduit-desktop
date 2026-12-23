// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { trayStatus, type TrayInputs } from '../tray-status.js';
import type { Question } from '../../approval-queue.js';

const VAULT = { id: 'v1', name: 'Birchwood Clinic' };

function question(over: Partial<Question> = {}): Question {
  return {
    request_id: 'q1',
    kind: 'normal',
    choices: ['once', 'asset_in_chat', 'deny'],
    vault: VAULT,
    agent_name: 'Claude',
    detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'bw-app01', summary: 'certbot renew' },
    chat: { id: 'c1', name: 'Renew Birchwood certificate' },
    self_declared: false,
    ...over,
  };
}

const NOTHING: TrayInputs = { questions: [], workingChats: [], sessions: [], vaults: [], terminalChats: 0 };

describe('what the tray shows', () => {
  it('counts every waiting question, from chats and from external agents', () => {
    const status = trayStatus({
      ...NOTHING,
      questions: [question(), question({ request_id: 'q2', chat: null, agent_name: 'Cursor', self_declared: true })],
    });
    expect(status.waiting).toBe(2);
  });

  it('counts nothing when no question waits', () => {
    expect(trayStatus(NOTHING).waiting).toBe(0);
  });

  it('lists each question under Needs you by who asks and what it wants, opening its chat', () => {
    const status = trayStatus({ ...NOTHING, questions: [question()], workingChats: [{ id: 'c1', name: 'Renew Birchwood certificate' }] });
    expect(status.needsYou).toEqual([
      { label: 'Renew Birchwood certificate', detail: 'Terminal execute on bw-app01: certbot renew', open: { kind: 'chat', chatId: 'c1' } },
    ]);
  });

  it('marks an always-ask question, and sends a question with no chat to Needs you', () => {
    const status = trayStatus({
      ...NOTHING,
      questions: [
        question({ kind: 'always_ask', choices: ['once', 'deny'], detail: { type: 'reveal', secret_kind: 'credential', target_id: 'e1', target_name: 'NAS admin', owner_name: null, purpose: 'log in' } }),
        question({ request_id: 'q2', chat: null, agent_name: 'Cursor', self_declared: true }),
        question({ request_id: 'q3', kind: 'always_ask', detail: { type: 'tool_call', tool: 'connection_open_entry', tool_class: 'always-ask', target: 'web-01', summary: null, reason: 'new_server' } }),
      ],
    });
    expect(status.needsYou).toEqual([
      { label: 'Renew Birchwood certificate', detail: 'Always asks. See the credential NAS admin', open: { kind: 'chat', chatId: 'c1' } },
      { label: 'Cursor (self-declared)', detail: 'Terminal execute on bw-app01: certbot renew', open: { kind: 'needs_you' } },
      { label: 'Renew Birchwood certificate', detail: 'New server. Connection open entry on web-01', open: { kind: 'chat', chatId: 'c1' } },
    ]);
  });

  it('lists under Working now the working chats that wait on nobody, with the sessions each opened', () => {
    const status = trayStatus({
      ...NOTHING,
      questions: [question()],
      workingChats: [
        { id: 'c1', name: 'Renew Birchwood certificate' },
        { id: 'c2', name: 'Patch Harbor domain controller' },
        { id: 'c3', name: 'Look at web-01' },
        { id: 'c4', name: 'Read the logs' },
      ],
      sessions: [{ chatId: 'c2' }, { chatId: 'c2' }, { chatId: 'c3' }, { chatId: null }],
    });
    expect(status.workingNow).toEqual([
      { label: 'Patch Harbor domain controller', detail: '2 sessions', open: { kind: 'chat', chatId: 'c2' } },
      { label: 'Look at web-01', detail: '1 session', open: { kind: 'chat', chatId: 'c3' } },
      { label: 'Read the logs', detail: 'No sessions', open: { kind: 'chat', chatId: 'c4' } },
    ]);
  });

  it('says how many vaults are open, and how many locked when some are', () => {
    expect(trayStatus(NOTHING).vaults).toBe('No vaults open');
    expect(trayStatus({ ...NOTHING, vaults: [{ usable: true }] }).vaults).toBe('1 vault open');
    expect(trayStatus({ ...NOTHING, vaults: [{ usable: true }, { usable: true }, { usable: false }, { usable: true }] }).vaults).toBe('3 vaults open, 1 locked');
    expect(trayStatus({ ...NOTHING, vaults: [{ usable: false }, { usable: false }] }).vaults).toBe('No vaults open, 2 locked');
  });

  it('says what Quit stops: the running chats, terminal chats among them, and the open sessions', () => {
    const two = [{ id: 'c1', name: 'a' }];
    expect(trayStatus({ ...NOTHING, workingChats: two, terminalChats: 1, sessions: [{ chatId: null }, { chatId: 'c1' }, { chatId: null }] }).quit)
      .toBe('Stops 2 running chats and closes 3 sessions.');
    expect(trayStatus({ ...NOTHING, workingChats: two }).quit).toBe('Stops 1 running chat.');
    expect(trayStatus({ ...NOTHING, sessions: [{ chatId: null }] }).quit).toBe('Closes 1 session.');
    expect(trayStatus(NOTHING).quit).toBeNull();
  });
});
