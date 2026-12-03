import { describe, expect, it } from 'vitest';
import { applyChatEvents, newTranscript, type ChatEvent } from '../chat-events.js';
import { pausedLine, vaultPauseNote } from '../vault-pause-note.js';
import { parseChatLine } from '../chat-record.js';

const WORK = { id: 'lin-work', name: 'Work', kind: 'personal' as const, path: '/vaults/Work.conduit' };
const paused = (over: Partial<Extract<ChatEvent, { type: 'paused' }>> = {}): Extract<ChatEvent, { type: 'paused' }> => ({
  type: 'paused',
  reason: 'vault_locked',
  vault: WORK,
  cause: 'locked',
  closed: [{ id: 's1', name: 'hd-dc01' }],
  ...over,
});

describe('what the chat shows where a vault lock paused it', () => {
  it('stops the reply, takes no more messages and says why in a note', () => {
    const t = applyChatEvents(newTranscript('claude'), [{ type: 'user_message', text: 'hi' }, paused()]);
    expect(t.running).toBe(false);
    expect(t.ended).toBe(true);
    expect(t.messages.at(-1)).toEqual({ role: 'note', id: 'm1', tone: 'info', text: 'Work was locked, so this chat paused. The session to hd-dc01 closed.' });
  });

  it('names every session that closed, or none', () => {
    expect(pausedLine(paused({ closed: [{ id: 'a', name: 'hd-dc01' }, { id: 'b', name: 'hd-backup' }, { id: 'c', name: 'hd-web' }] }))).toBe(
      'Work was locked, so this chat paused. The sessions to hd-dc01, hd-backup and hd-web closed.',
    );
    expect(pausedLine(paused({ closed: [] }))).toBe('Work was locked, so this chat paused.');
  });

  it('says when the vault locked because of something elsewhere, and that its sessions stay open', () => {
    expect(pausedLine(paused({ cause: 'open_elsewhere', closed: [] }))).toBe(
      'Work was opened on another device, so it locked here and this chat paused. Its sessions stay open.',
    );
    expect(pausedLine(paused({ cause: 'not_owner', closed: [] }))).toBe('Work now belongs to another account, so it locked here and this chat paused. Its sessions stay open.');
    expect(pausedLine(paused({ cause: 'update_required', closed: [] }))).toBe('Work needs a newer version of Conduit, so it locked here and this chat paused. Its sessions stay open.');
  });

  it('is saved with the chat', () => {
    expect(parseChatLine(JSON.stringify({ k: 'e', at: 1, event: paused() }))).toEqual({ k: 'e', at: 1, event: paused() });
  });
});

describe('what the agent is told when the user continues a chat a vault lock paused', () => {
  const pause = { vault: WORK, cause: 'locked' as const };
  const closed = [{ id: 's1', name: 'hd-dc01' }];

  it('says the vault locked, which sessions closed, and that it is open again', () => {
    expect(vaultPauseNote(pause, closed, true, null)).toBe(
      'Context from Conduit: the vault "Work" was locked while you were working, so Conduit paused this chat. ' +
        'These sessions in it closed: hd-dc01 (s1). Open a new one if you still need it. ' +
        'The vault "Work" is open again. Carry on where you left off.',
    );
  });

  it('says when the vault is still locked, and puts the user\'s own words after the note', () => {
    expect(vaultPauseNote(pause, [], false, 'Skip that server.')).toBe(
      'Context from Conduit: the vault "Work" was locked while you were working, so Conduit paused this chat. ' +
        'The vault "Work" is still locked; ask the user to unlock it if you need it.\n\nSkip that server.',
    );
  });

  it('says the sessions stayed open when the vault locked because of something elsewhere', () => {
    expect(vaultPauseNote({ vault: WORK, cause: 'open_elsewhere' }, [], true, null)).toBe(
      'Context from Conduit: the vault "Work" locked on this computer while you were working because it was opened on another device, so Conduit paused this chat. ' +
        'Your sessions in it stayed open. The vault "Work" is open again. Carry on where you left off.',
    );
  });
});
