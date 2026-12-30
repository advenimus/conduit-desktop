import { describe, expect, it } from 'vitest';
import { bareTitle, chatName, cutAtWord, messageTitle } from '../chat-name.js';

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

describe('a title cut from a long message', () => {
  const LONG = 'Check the disk on db-01 and clean up old logs if it is more than ninety percent full';

  it('ends on a whole word with the ellipsis, never inside one', () => {
    expect(chatName('claude', LONG)).toBe('Check the disk on db-01 and clean up old logs if…');
    expect(messageTitle(LONG, 80)).toBe('Check the disk on db-01 and clean up old logs if it is more than ninety percent…');
  });

  it('keeps a word that ends right at the limit', () => {
    expect(messageTitle(`${'a'.repeat(79)} bc`, 80)).toBe(`${'a'.repeat(79)}…`);
    expect(messageTitle(`${'a'.repeat(76)} bcd efg`, 80)).toBe(`${'a'.repeat(76)} bcd…`);
  });

  it('drops the punctuation the cut leaves before the ellipsis', () => {
    expect(messageTitle(`Look at web-01, ${'x'.repeat(70)}`, 80)).toBe('Look at web-01…');
  });

  it('cuts one word longer than the limit at the limit, and never through a surrogate pair', () => {
    expect(messageTitle('x'.repeat(100), 80)).toBe(`${'x'.repeat(80)}…`);
    expect(cutAtWord(`${'x'.repeat(79)}😀yz`, 80)).toBe('x'.repeat(79));
  });

  it('leaves a message that fits whole, without its closing punctuation', () => {
    expect(messageTitle(`${'a'.repeat(79)}.`, 80)).toBe('a'.repeat(79));
  });
});
