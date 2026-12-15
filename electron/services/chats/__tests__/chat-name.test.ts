import { describe, expect, it } from 'vitest';
import { bareTitle, chatName } from '../chat-name.js';

describe('chat names taken from the first message', () => {
  it('drop the closing punctuation, as scheduled chat titles do', () => {
    expect(chatName('claude', 'Check the disk space on db-01.')).toBe('Check the disk space on db-01');
    expect(chatName('codex', 'Is web-01 up?!  ')).toBe('Is web-01 up');
  });

  it('keep punctuation inside the text and the ellipsis of a cut name', () => {
    expect(chatName('claude', 'Look at web-01, then db-01.')).toBe('Look at web-01, then db-01');
    expect(chatName('claude', `${'a'.repeat(60)}.`)).toBe(`${'a'.repeat(50)}…`);
  });

  it('fall back to the provider name, and keep text that is only punctuation', () => {
    expect(chatName('claude', '  ')).toBe('Claude chat');
    expect(bareTitle('...')).toBe('...');
  });
});
