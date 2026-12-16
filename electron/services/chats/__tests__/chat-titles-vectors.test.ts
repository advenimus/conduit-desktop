// @vitest-environment node
// The title a chat takes from its first message (vectors shared with the phone).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { messageTitle } from '../chat-name.js';
import { TITLE_MAX } from '../saved-chats.js';

interface Case {
  name: string;
  text: string;
  title: string;
}

const FILE = fileURLToPath(new URL('../__vectors__/chat-titles.json', import.meta.url));
const { max, cases } = JSON.parse(fs.readFileSync(FILE, 'utf8')) as { max: number; cases: Case[] };

describe('first-message titles (vectors shared with the phone)', () => {
  it('cut at the list title length', () => {
    expect(max).toBe(TITLE_MAX);
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(messageTitle(c.text, max)).toBe(c.title);
  });
});
