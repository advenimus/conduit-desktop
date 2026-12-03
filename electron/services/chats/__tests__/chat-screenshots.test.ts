// @vitest-environment node
import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chatScreenshots, isExpired, mapImages, pictureCount, SHOT_KEEP_DAYS, shotFileOf, takenAt } from '../chat-screenshots.js';
import type { ChatEvent } from '../chat-events.js';

const CHAT = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const DAY = 24 * 60 * 60 * 1000;
const SHOT = '1796256000000-0123456789abcdef';

describe('saved screenshot files', () => {
  it('reads the time a picture was taken only from a name this store makes', () => {
    expect(takenAt(SHOT)).toBe(1796256000000);
    expect(takenAt('0-0123456789abcdef')).toBe(0);
    for (const bad of ['1796256000000-0123456789ABCDEF', '1796256000000-0123456789abcde', '-0123456789abcdef', 'x1-0123456789abcdef', '1-0123456789abcdef0', '../1-0123456789abcdef', '1234567890123456-0123456789abcdef', 7, null]) {
      expect(takenAt(bad)).toBeNull();
    }
  });

  it('knows a picture file by its chat and name, and nothing else in the folder', () => {
    expect(shotFileOf(`${CHAT}.${SHOT}.shot`)).toEqual({ chatId: CHAT, shotId: SHOT });
    for (const other of [`${CHAT}.chat`, 'chats.key', `${CHAT}.${SHOT}.shot.tmp`, `${CHAT}.${SHOT}`, `not-a-chat.${SHOT}.shot`, `${CHAT}.bad.shot`, `${CHAT}.${SHOT}.x.shot`]) {
      expect(shotFileOf(other)).toBeNull();
    }
  });

  it('keeps a picture until it is 30 days old', () => {
    expect(SHOT_KEEP_DAYS).toBe(30);
    expect(isExpired(0, 30 * DAY - 1)).toBe(false);
    expect(isExpired(0, 30 * DAY)).toBe(true);
    expect(isExpired(5, 5)).toBe(false);
  });

  it('counts and changes only the pictures of a tool result', () => {
    const result: ChatEvent = { type: 'tool_result', id: 't', output: '', isError: false, images: [{ kind: 'image', mediaType: 'image/png', data: 'AAAA' }, { kind: 'removed', reason: 'gone' }] };
    const text: ChatEvent = { type: 'text_delta', text: 'hi' };
    expect(pictureCount([result, text, result])).toBe(2);
    expect(mapImages(text, () => 'x')).toBe(text);
    expect(mapImages(result, () => 'x')).toEqual({ ...result, images: ['x', 'x'] });
    expect(mapImages({ type: 'tool_result', id: 't', output: '', isError: false }, () => 'x')).toEqual({ type: 'tool_result', id: 't', output: '', isError: false });
  });

  it('drops old pictures and leftovers of a half-written one, and removes a chat\'s or every picture', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-shots-'));
    let now = 40 * DAY;
    const shots = chatScreenshots(() => dir, () => now);
    const key = crypto.randomBytes(32);
    const event = (data: string): ChatEvent => ({ type: 'tool_result', id: 't', output: '', isError: false, images: [{ kind: 'image', mediaType: 'image/png', data }] });
    shots.store(key, CHAT, event('AAAA'), 5 * DAY);
    shots.store(key, CHAT, event('BBBB'), 20 * DAY);
    shots.store(key, '7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10', event('CCCC'), 20 * DAY);
    fs.writeFileSync(path.join(dir, `${CHAT}.${SHOT}.shot.tmp`), 'x');
    fs.writeFileSync(path.join(dir, `${CHAT}.chat`), 'x');
    expect(shots.count(CHAT)).toBe(2);
    shots.dropExpired();
    expect(shots.count(CHAT)).toBe(1);
    expect(fs.existsSync(path.join(dir, `${CHAT}.${SHOT}.shot.tmp`))).toBe(false);
    expect(fs.existsSync(path.join(dir, `${CHAT}.chat`))).toBe(true);
    now = 41 * DAY;
    expect(shots.remove(CHAT)).toBe(1);
    expect(shots.remove(null)).toBe(1);
    expect(fs.readdirSync(dir)).toEqual([`${CHAT}.chat`]);
  });

  it('shows a reference that is not a saved picture as gone', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-shots-'));
    const shots = chatScreenshots(() => dir, () => 0);
    const odd = { type: 'tool_result', id: 't', output: '', isError: false, images: [{ kind: 'saved', shot: '../../etc/passwd' }, { kind: 'other', shot: SHOT }, null] } as unknown as ChatEvent;
    expect(shots.load(crypto.randomBytes(32), CHAT, odd)).toEqual({ ...odd, images: [{ kind: 'removed', reason: 'gone' }, { kind: 'removed', reason: 'gone' }, { kind: 'removed', reason: 'gone' }] });
  });
});
