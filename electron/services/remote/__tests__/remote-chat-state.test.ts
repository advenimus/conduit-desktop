// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyChatEvent, applyChatEvents, newTranscript, type ChatEvent, type ChatProvider } from '../../chats/chat-events.js';
import { chatState } from '../remote-chat-settings.js';
import { approvalModeOptions } from '../../chats/approval-mode-words.js';
import { NEW_CHAT_EXAMPLES } from '../../chats/start-words.js';
import { questionTitle, questionWhy, type TitledDetail } from '../../chats/question-words.js';
import { splitDetails } from '../../chats/error-detail.js';

const read = (name: string) => JSON.parse(fs.readFileSync(fileURLToPath(new URL(`../__vectors__/${name}`, import.meta.url)), 'utf8'));

interface StateCase {
  name: string;
  provider: ChatProvider;
  live: boolean;
  busy: boolean;
  questions: number;
  useMemory: boolean;
  fullAutoAllowed: boolean;
  title: string | null;
  openVaults: { id: string; name: string }[];
  events: ChatEvent[];
  state: unknown;
}

const states = read('remote-chat-state.json') as { cases: StateCase[] };
const words = read('remote-words.json') as {
  modes: unknown;
  examples: unknown;
  questions: { kind: 'normal' | 'always_ask'; mode: 'ask' | 'ask_for_changes' | 'full_auto' | null; detail: TitledDetail; title: string; why: string }[];
  details: { note: string; text: string; detail: string | null }[];
};

describe("a chat's header state and paused banner for a phone (vectors shared with the phone)", () => {
  it.each(states.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const folded = applyChatEvents(newTranscript(c.provider), c.events);
    const t = c.live ? folded : applyChatEvent(folded, { type: 'ended' });
    expect(chatState({ ...c, t })).toEqual(c.state);
  });

  it('covers every state, memory tag and kind of pause', () => {
    const shown = states.cases.map((c) => c.state as { status: string; memory: string; paused: { vault: unknown } | null });
    expect(new Set(shown.map((s) => s.status))).toEqual(new Set(['ready', 'running', 'needs_you', 'paused', 'ended']));
    expect(new Set(shown.map((s) => s.memory))).toEqual(new Set(['on', 'off_chat', 'off_settings']));
    expect(shown.some((s) => s.paused?.vault === null)).toBe(true);
    expect(shown.some((s) => s.paused?.vault)).toBe(true);
  });
});

describe('the words a phone is sent (vectors shared with the phone)', () => {
  it('lists the approval modes and the New chat examples as the desktop shows them', () => {
    expect(approvalModeOptions()).toEqual(words.modes);
    expect(NEW_CHAT_EXAMPLES).toEqual(words.examples);
  });

  it.each(words.questions.map((q) => [q.title, q.why, q] as const))('titles a question "%s" and says why it asked: %s', (_title, _why, q) => {
    expect(questionTitle(q.detail)).toBe(q.title);
    expect(questionWhy(q.kind, q.mode, q.detail)).toBe(q.why);
  });

  it.each(words.details.map((d) => [d.note, d] as const))('splits a note at the Details marker: %j', (_note, d) => {
    expect(splitDetails(d.note)).toEqual({ text: d.text, detail: d.detail });
  });
});
