// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { PausedChat } from '../chat-pause.js';
import { pausedWords } from '../paused-words.js';

const waiting = (target: string): PausedChat => ({
  sessions: [{ id: 's1', name: target }],
  questions: [{ id: 'q1', tool: 'web_click', input: {}, kind: 'normal', vault: { id: 'v-1', name: 'Personal' }, detail: { type: 'tool_call', tool: 'web_click', tool_class: 'act', target, summary: 'Click Save' } }],
});

describe('the words of a paused chat', () => {
  it('show letters hidden in the name of an asset', () => {
    const { lines } = pausedWords(waiting('web\u200B-01'), true);
    expect(lines).toEqual([
      'The session to web\\u200B-01 closed. The agent will be told and can open a new one.',
      'One approval was waiting: Click Save on web\\u200B-01. It will be asked again.',
      'Nothing restarts by itself.',
    ]);
  });
});
