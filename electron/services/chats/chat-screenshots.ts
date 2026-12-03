/**
 * The pictures of saved chats: each in a file of its own beside its chat, encrypted under the saved
 * chats key and bound to its chat and its own name, so dropping one never rewrites a chat file. The
 * chat's line keeps only the picture's name. A file is named after its chat and the time it was taken,
 * so pictures 30 days old are found and dropped without opening anything; the chat then shows the
 * picture as removed.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ChatEvent, ChatImage } from './chat-events.js';
import { isChatId } from './chat-record.js';
import { keptImage } from './chat-images.js';
import { openLine, sealLine, writeAtomic } from '../secure-store/sealed-lines.js';

export const SHOT_KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const SHOT_EXT = '.shot';
const LEFTOVER_EXT = `${SHOT_EXT}.tmp`;
/** The time the picture was taken, then random hex so two at the same moment differ. */
const SHOT_ID = /^(\d{1,15})-[0-9a-f]{16}$/;

/** How a saved chat's line holds a picture: by name, or already removed. */
export type StoredImage = { kind: 'saved'; shot: string } | Extract<ChatImage, { kind: 'removed' }>;

const aadOf = (chatId: string, shotId: string) => Buffer.from(`conduit-saved-chat-shot-v1:${chatId}:${shotId}`);

/** When the picture named `shotId` was taken; null when the name is not one this store makes. */
export function takenAt(shotId: unknown): number | null {
  const m = typeof shotId === 'string' ? SHOT_ID.exec(shotId) : null;
  return m ? Number(m[1]) : null;
}

export function isExpired(at: number, now: number): boolean {
  return now - at >= SHOT_KEEP_DAYS * DAY_MS;
}

/** The chat and picture a file in the folder holds; null for every other file. */
export function shotFileOf(name: string): { chatId: string; shotId: string } | null {
  if (!name.endsWith(SHOT_EXT)) return null;
  const [chatId, shotId, ...rest] = name.slice(0, -SHOT_EXT.length).split('.');
  return rest.length === 0 && isChatId(chatId) && takenAt(shotId) !== null ? { chatId, shotId } : null;
}

const imagesOf = (event: ChatEvent): readonly unknown[] | null => (event.type === 'tool_result' && Array.isArray(event.images) ? event.images : null);

/** The event with its pictures replaced as `change` says; events with none come back as they are. */
export function mapImages(event: ChatEvent, change: (image: unknown) => unknown): ChatEvent {
  const images = imagesOf(event);
  return images ? ({ ...event, images: images.map(change) } as ChatEvent) : event;
}

/** The event without its pictures, for reading a chat's words alone. */
export function withoutPictures(event: ChatEvent): ChatEvent {
  if (event.type !== 'tool_result' || !('images' in event)) return event;
  const { images: _images, ...rest } = event;
  return rest;
}

/** How many pictures (not ones already removed) the events hold. */
export function pictureCount(events: Iterable<ChatEvent>): number {
  let count = 0;
  for (const event of events) count += (imagesOf(event) ?? []).filter((image) => keptImage(image)?.kind === 'image').length;
  return count;
}

export interface Screenshots {
  /** The event as its chat's line keeps it: each picture saved to a file of its own. Throws when one cannot be written. */
  store(key: Buffer, chatId: string, event: ChatEvent, at: number): ChatEvent;
  /** The event as the chat shows it: each saved picture read back, or removed. */
  load(key: Buffer, chatId: string, event: ChatEvent): ChatEvent;
  /** Removes pictures 30 days old, and files left half written. */
  dropExpired(): void;
  /** The chat's pictures on disk. */
  count(chatId: string): number;
  /** Removes the chat's pictures, or every picture; returns how many there were. */
  remove(chatId: string | null): number;
}

export function chatScreenshots(dir: () => string, now: () => number): Screenshots {
  const fileOf = (chatId: string, shotId: string) => path.join(dir(), `${chatId}.${shotId}${SHOT_EXT}`);
  const files = () => (fs.existsSync(dir()) ? fs.readdirSync(dir()) : []);

  const saveOne = (key: Buffer, chatId: string, image: ChatImage, at: number): StoredImage => {
    if (image.kind === 'removed') return image;
    const shotId = `${at}-${crypto.randomBytes(8).toString('hex')}`;
    writeAtomic(fileOf(chatId, shotId), sealLine(key, aadOf(chatId, shotId), JSON.stringify(image)));
    return { kind: 'saved', shot: shotId };
  };

  const openOne = (key: Buffer, chatId: string, raw: unknown): ChatImage => {
    const removed = keptImage(raw);
    if (removed?.kind === 'removed') return removed;
    const shotId = (raw as { kind?: unknown; shot?: unknown } | null)?.shot;
    const at = (raw as { kind?: unknown } | null)?.kind === 'saved' ? takenAt(shotId) : null;
    if (at === null) return { kind: 'removed', reason: 'gone' };
    const file = fileOf(chatId, shotId as string);
    if (isExpired(at, now())) {
      fs.rmSync(file, { force: true });
      return { kind: 'removed', reason: 'expired' };
    }
    const text = fs.existsSync(file) ? openLine(key, aadOf(chatId, shotId as string), fs.readFileSync(file, 'utf8')) : null;
    let image: ChatImage | null = null;
    try {
      image = text === null ? null : keptImage(JSON.parse(text));
    } catch {
      image = null;
    }
    return image?.kind === 'image' ? image : { kind: 'removed', reason: 'gone' };
  };

  return {
    store: (key, chatId, event, at) =>
      mapImages(event, (raw) => saveOne(key, chatId, keptImage(raw) ?? { kind: 'removed', reason: 'gone' }, at)),
    load: (key, chatId, event) => mapImages(event, (raw) => openOne(key, chatId, raw)),
    dropExpired: () => {
      for (const name of files()) {
        const shot = shotFileOf(name);
        const expired = shot !== null && isExpired(takenAt(shot.shotId) as number, now());
        if (expired || name.endsWith(LEFTOVER_EXT)) fs.rmSync(path.join(dir(), name), { force: true });
      }
    },
    count: (chatId) => files().filter((name) => shotFileOf(name)?.chatId === chatId).length,
    remove: (chatId) => {
      let removed = 0;
      for (const name of files()) {
        const shot = shotFileOf(name);
        if (!shot || (chatId !== null && shot.chatId !== chatId)) continue;
        fs.rmSync(path.join(dir(), name), { force: true });
        removed += 1;
      }
      return removed;
    },
  };
}
