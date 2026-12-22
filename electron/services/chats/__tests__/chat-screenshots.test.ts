// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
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
    for (const bad of ['1796256000000-0123456789ABCDEF', '1796256000000-0123456789abcde', '-0123456789abcdef', 'x1-0123456789abcdef', '1-0123456789abcdef0', '../1-0123456789abcdef', '1234567890123456-0123456789abcdef', 7, null, [SHOT]]) {
      expect(takenAt(bad)).toBeNull();
    }
  });

  it('knows a picture file by its chat and name, and nothing else in the folder', () => {
    expect(shotFileOf(`${CHAT}.${SHOT}.shot`)).toEqual({ chatId: CHAT, shotId: SHOT });
    for (const other of [`${CHAT}.chat`, 'chats.key', `${CHAT}.${SHOT}.shot.tmp`, `${CHAT}.${SHOT}`, `${CHAT}.${SHOT}xshot`, `not-a-chat.${SHOT}.shot`, `${CHAT}.bad.shot`, `${CHAT}.${SHOT}.x.shot`]) {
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
    const image = { kind: 'image', mediaType: 'image/png', data: 'AAAA' } as const;
    const result = { type: 'tool_result', id: 't', output: '', isError: false, images: [image, image, image, { kind: 'removed', reason: 'gone' }, null] } as unknown as ChatEvent;
    const text: ChatEvent = { type: 'text_delta', text: 'hi' };
    expect(pictureCount([result, text, result])).toBe(6);
    expect(mapImages(text, () => 'x')).toBe(text);
    expect(mapImages(result, () => 'x')).toEqual({ ...result, images: ['x', 'x', 'x', 'x', 'x'] });
    const odd = { type: 'tool_result', id: 't', output: '', isError: false, images: 'AAAA' } as unknown as ChatEvent;
    expect(mapImages(odd, () => 'x')).toBe(odd);
    expect(pictureCount([odd])).toBe(0);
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

  it('shows a reference that is not a saved picture as gone, and touches no file for it', () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-shots-')), 'saved');
    fs.mkdirSync(dir);
    const shots = chatScreenshots(() => dir, () => 40 * DAY);
    const key = crypto.randomBytes(32);
    const stored = shots.store(key, CHAT, { type: 'tool_result', id: 't', output: '', isError: false, images: [{ kind: 'image', mediaType: 'image/png', data: 'AAAA' }] }, 39 * DAY);
    const shot = (stored as unknown as { images: Array<{ shot: string }> }).images[0].shot;
    const outside = path.join(dir, '..', 'keep.me');
    fs.writeFileSync(outside, 'x');
    const odd = { type: 'tool_result', id: 't', output: '', isError: false, images: [{ kind: 'saved', shot: '../keep.me' }, { kind: 'other', shot }, null, { kind: 'saved', shot }] } as unknown as ChatEvent;
    const gone = { kind: 'removed', reason: 'gone' };
    expect(shots.load(key, CHAT, odd)).toEqual({ ...odd, images: [gone, gone, gone, { kind: 'image', mediaType: 'image/png', data: 'AAAA' }] });
    expect(fs.existsSync(outside)).toBe(true);
  });

  it('names a picture whose line, written by an older Conduit, does not say what it is, opening its file once', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-shots-'));
    const shots = chatScreenshots(() => dir, () => 40 * DAY);
    const key = crypto.randomBytes(32);
    const event = { type: 'tool_result', id: 't', output: '', isError: false, images: [{ kind: 'image', mediaType: 'image/webp', data: 'AAAA' }] } as const;
    const stored = shots.store(key, CHAT, event as unknown as ChatEvent, 39 * DAY);
    const older = mapImages(stored, (image) => ({ kind: 'saved', shot: (image as { shot: string }).shot }));
    const readFile = vi.spyOn(fs, 'readFileSync');
    try {
      const names = { ...event, images: [{ kind: 'image', mediaType: 'image/webp' }] };
      expect(shots.names(key, CHAT, older)).toEqual(names);
      expect(shots.names(key, CHAT, older)).toEqual(names);
      expect(readFile).toHaveBeenCalledTimes(1);
      expect(shots.load(key, CHAT, older)).toEqual(event);
    } finally {
      readFile.mockRestore();
    }
  });

  it('forgets what a picture is with its file: one put back is opened again', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-shots-'));
    let now = 40 * DAY;
    const shots = chatScreenshots(() => dir, () => now);
    const key = crypto.randomBytes(32);
    const event = { type: 'tool_result', id: 't', output: '', isError: false, images: [{ kind: 'image', mediaType: 'image/webp', data: 'AAAA' }] } as const;
    const older = mapImages(shots.store(key, CHAT, event as unknown as ChatEvent, 39 * DAY), (image) => ({ kind: 'saved', shot: (image as { shot: string }).shot }));
    const [file] = fs.readdirSync(dir).map((name) => path.join(dir, name));
    const bytes = fs.readFileSync(file);
    const expire = (drop: () => void) => () => {
      now = 80 * DAY;
      drop();
      now = 40 * DAY;
    };
    const drops = [() => void shots.remove(CHAT), () => void shots.remove(null), expire(shots.dropExpired), expire(() => void shots.names(key, CHAT, older))];
    const readFile = vi.spyOn(fs, 'readFileSync');
    try {
      for (const drop of drops) {
        shots.names(key, CHAT, older);
        drop();
        expect(fs.existsSync(file)).toBe(false);
        fs.writeFileSync(file, bytes);
        readFile.mockClear();
        shots.names(key, CHAT, older);
        expect(readFile).toHaveBeenCalledTimes(1);
      }
    } finally {
      readFile.mockRestore();
    }
  });

  it('keeps a picture already removed as it is, and stores one that is not a picture as gone', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-shots-'));
    const shots = chatScreenshots(() => dir, () => 0);
    const key = crypto.randomBytes(32);
    const event = { type: 'tool_result', id: 't', output: '', isError: false, images: [{ kind: 'removed', reason: 'expired' }, { kind: 'image', mediaType: 'text/html', data: 'PGI+' }] } as unknown as ChatEvent;
    const stored = shots.store(key, CHAT, event, 0);
    expect(stored).toEqual({ ...event, images: [{ kind: 'removed', reason: 'expired' }, { kind: 'removed', reason: 'gone' }] });
    expect(shots.load(key, CHAT, stored)).toEqual(stored);
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});
