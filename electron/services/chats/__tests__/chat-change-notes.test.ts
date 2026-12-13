// @vitest-environment node
// The lines a chat shows when its settings change, and its pointers to the chat it continued in (vectors shared with the phone).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyChatEvents, newTranscript, type ChatEvent, type ChatProvider } from '../chat-events.js';

interface Case {
  name: string;
  provider: ChatProvider;
  events: ChatEvent[];
  notes: Array<string | { text: string; chatId: string }>;
}

const FILE = fileURLToPath(new URL('../__vectors__/chat-change-notes.json', import.meta.url));
const { cases } = JSON.parse(fs.readFileSync(FILE, 'utf8')) as { cases: Case[] };

describe('change notes and continued pointers (vectors shared with the phone)', () => {
  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const t = applyChatEvents(newTranscript(c.provider), c.events);
    const notes = t.messages.flatMap((m) => (m.role === 'note' ? [m.chatId ? { text: m.text, chatId: m.chatId } : m.text] : []));
    expect(notes).toEqual(c.notes);
  });

  it('shows the notes as information, faint, never as errors', () => {
    const c = cases.find((x) => x.name === 'a model switch between replies')!;
    const t = applyChatEvents(newTranscript(c.provider), c.events);
    expect(t.messages.filter((m) => m.role === 'note').map((m) => m.role === 'note' && m.tone)).toEqual(['info']);
  });

  it('keeps the model a switch named, so the button reads it', () => {
    const c = cases.find((x) => x.name === 'a model switch while a reply runs')!;
    expect(applyChatEvents(newTranscript(c.provider), c.events).model).toBe('opus');
  });
});
