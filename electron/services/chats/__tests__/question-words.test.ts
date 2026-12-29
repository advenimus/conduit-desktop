// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ALWAYS_ASKS_WHY, SECRET_REASON_WHY, questionTitle, questionWhy } from '../question-words.js';

describe('the words of a secret question', () => {
  it('titles a secret typed off its asset as before', () => {
    expect(questionTitle({ type: 'type_secret' })).toBe('Type a secret outside its asset?');
    expect(questionWhy('always_ask', 'full_auto', { type: 'type_secret' } as { reason?: unknown })).toBe(ALWAYS_ASKS_WHY);
  });

  it.each(Object.entries(SECRET_REASON_WHY).filter(([r]) => r !== 'page_has_secret'))(
    'titles a secret typed into its own asset where it shows (%s), and says how it shows',
    (reason, why) => {
      expect(questionTitle({ type: 'type_secret', reason })).toBe('Type a secret where the agent can read it?');
      expect(questionWhy('always_ask', 'full_auto', { reason })).toBe(why);
    },
  );

  it('titles a read of a page holding a secret by its tool, and says a secret was typed there', () => {
    expect(questionTitle({ type: 'tool_call', tool: 'website_execute_js', target: 'portal', reason: 'page_has_secret' })).toBe(
      questionTitle({ type: 'tool_call', tool: 'website_execute_js', target: 'portal' }),
    );
    expect(questionWhy('always_ask', 'ask_for_changes', { reason: 'page_has_secret' })).toBe(SECRET_REASON_WHY.page_has_secret);
  });

  it('says nothing new for a reason it does not know, or on a question that is not always-ask', () => {
    expect(questionTitle({ type: 'type_secret', reason: 'future_reason' })).toBe('Type a secret outside its asset?');
    expect(questionWhy('always_ask', null, { reason: 'future_reason' })).toBe(ALWAYS_ASKS_WHY);
    expect(questionWhy('normal', 'ask', { reason: 'command' })).toBe(questionWhy('normal', 'ask'));
  });
});

describe('the names in a title', () => {
  it('show the letters an agent hid in them', () => {
    expect(questionTitle({ type: 'tool_call', tool: 'terminal_execute', target: 'web\u200B-01' })).toBe('Run a command on web\\u200B-01?');
    const schedule = { action: 'change', current_name: null, name: 'Backup\u202E check' } as const;
    expect(questionTitle({ type: 'tool_call', schedule })).toBe('Change the scheduled chat "Backup\\u202E check"?');
    expect(questionTitle({ type: 'tool_call', schedule: { ...schedule, current_name: 'Night\u2060ly' } })).toBe('Change the scheduled chat "Night\\u2060ly"?');
  });
});

describe('the words of a question about a risky command', () => {
  const DELETES = { type: 'tool_call', tool: 'terminal_execute', target: 'web-01', reason: 'deletes_files' } as const;

  it('says what the command does, in every mode, and keeps the title of its tool', () => {
    for (const mode of ['ask', 'ask_for_changes', 'full_auto'] as const) {
      expect(questionWhy('always_ask', mode, DELETES)).toBe('This deletes files, so it always asks.');
    }
    expect(questionTitle(DELETES)).toBe('Run a command on web-01?');
  });

  it.each([
    ['wipes_disk', 'This can wipe a disk, so it always asks.'],
    ['deletes_data', 'This deletes data in a database, so it always asks.'],
    ['destroys_infrastructure', 'This destroys infrastructure or Git history, so it always asks.'],
    ['runs_hidden_code', 'This runs code it downloads or hides, so it always asks.'],
    ['cuts_access', 'This can cut off access to the machine, so it always asks.'],
    ['changes_users', 'This changes users or opens permissions, so it always asks.'],
    ['stops_service', 'This stops a service or removes containers, so it always asks.'],
    ['restarts', 'This restarts or shuts down the machine, so it always asks.'],
    ['unreadable', 'Conduit cannot tell what this command runs, so it always asks.'],
  ])('says it in its own words: %s', (reason, why) => {
    expect(questionWhy('always_ask', 'full_auto', { ...DELETES, reason })).toBe(why);
  });

  it('says so when Conduit could not check the command', () => {
    expect(questionWhy('always_ask', 'full_auto', { reason: 'not_checked' })).toBe('Conduit could not check this command, so it asks.');
  });
});
