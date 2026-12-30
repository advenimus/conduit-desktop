// @vitest-environment node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { WaitingList } from '../../chats/chat-events.js';
import { PHONE_MESSAGE_MAX_BYTES } from '../remote-wire.js';
import { parseRemoteRequest } from '../remote-request.js';
import { phoneWaiting } from '../phone-queue.js';
import { linkWorld } from './host-link-world.js';

interface Vector {
  pushes: Array<{ name: string; hides?: string[]; scrubFails?: string; maxBytes?: number; list: WaitingList; push: Record<string, unknown> }>;
  answers: Array<{ name: string; t: string; queue?: boolean; results: Array<Record<string, unknown>> }>;
  requests: Array<{ name: string; t: string; args: Record<string, unknown>; error?: { code: string; message: string } }>;
}

const vector = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../__vectors__/remote-queue.json', import.meta.url)), 'utf8')) as Vector;

/** The host's scrub as a case describes it. */
const cleanOf = ({ hides = [], scrubFails }: Vector['pushes'][number]) => (text: string) => {
  if (scrubFails !== undefined && text.includes(scrubFails)) throw new Error('no key');
  return hides.reduce((t, secret) => t.replaceAll(secret, '[secret]'), text);
};

describe('the waiting messages a phone is sent', () => {
  it.each(vector.pushes)('$name', (c) => {
    const { v: _v, t: _t, chatId: _chatId, ...sent } = c.push;
    expect(phoneWaiting(c.list, cleanOf(c), c.maxBytes)).toStrictEqual(sent);
  });

  it('fit in one message with 20 rows of any length', () => {
    const messages = Array.from({ length: 20 }, (_, i) => ({ id: `w-${i}`, text: '\u0001'.repeat(100_000), state: 'waiting' as const }));
    const sent = phoneWaiting({ held: false, messages }, (t) => t);
    expect(sent.messages.map((m) => m.id)).toEqual(messages.map((m) => m.id));
    expect(sent.messages.every((m) => m.text.endsWith('It is all in the chat on the computer.]') === !m.editable)).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(sent))).toBeLessThan(PHONE_MESSAGE_MAX_BYTES);
  });
});

describe('the requests about waiting messages', () => {
  it.each(vector.requests)('$name', ({ t, args, error }) => {
    const parsed = parseRemoteRequest({ v: 1, id: 'r-1', t, args });
    expect(parsed).toStrictEqual(error ? { ok: false, id: 'r-1', error } : { ok: true, request: { id: 'r-1', t, ...(t.startsWith('chat.queue') ? { chatId: args.chatId, messageId: args.id } : args) } });
  });

  it('read a phone that says it does not show them as one that does not say', () => {
    expect(parseRemoteRequest({ v: 1, id: 'r-1', t: 'chat.watch', args: { chatId: 'c1', from: 0, queue: false } })).toStrictEqual({ ok: true, request: { id: 'r-1', t: 'chat.watch', chatId: 'c1', from: 0 } });
  });
});

describe('the answers about waiting messages', () => {
  it.each(vector.answers)('$name', async ({ t, queue, results }) => {
    for (const result of results) {
      const w = linkWorld();
      w.chats.submit.mockResolvedValue(result);
      w.chats.queueSendNow.mockResolvedValue(result);
      await w.connect();
      const args = { chatId: 'c1', ...(t === 'chat.send' ? { text: 'Skip web-02', ...(queue ? { queue } : {}) } : { id: 'w-1' }) };
      expect(await w.ask(t, args, 'r-1')).toEqual([{ v: 1, re: 'r-1', ok: true, result }]);
    }
  });
});
