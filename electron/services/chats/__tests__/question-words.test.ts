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
