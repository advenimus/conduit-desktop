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
import type { ChatEvent, ChatImage, ImageMediaType } from './chat-events.js';
import { isChatId } from './chat-record.js';
import { imageMediaType, imageName, keptImage, type ImageName } from './chat-images.js';
import { openLine, sealLine, writeAtomic } from '../secure-store/sealed-lines.js';

export const SHOT_KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const SHOT_EXT = '.shot';
const LEFTOVER_EXT = `${SHOT_EXT}.tmp`;
/** The time the picture was taken, then random hex so two at the same moment differ. */
const SHOT_ID = /^(\d{1,15})-[0-9a-f]{16}$/;

/** How a saved chat's line holds a picture: by name, or already removed. Older lines have no `mediaType`. */
export type StoredImage = { kind: 'saved'; shot: string; mediaType: ImageMediaType } | Extract<ChatImage, { kind: 'removed' }>;

type Removed = Extract<ChatImage, { kind: 'removed' }>;
const GONE: Removed = { kind: 'removed', reason: 'gone' };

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

type ToolResult = Extract<ChatEvent, { type: 'tool_result' }>;

/** A chat's event with its pictures only named. */
export type NamedChatEvent = Exclude<ChatEvent, ToolResult> | (Omit<ToolResult, 'images'> & { readonly images?: readonly ImageName[] });

/** The event with each picture named as `name` says. */
export function withImageNames(event: ChatEvent, name: (image: unknown) => ImageName = imageName): NamedChatEvent {
  if (event.type !== 'tool_result' || !Array.isArray(event.images)) return event;
  return { ...event, images: event.images.map(name) };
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
  /** One picture as the chat's line keeps it, read back, or removed. */
  open(key: Buffer, chatId: string, stored: unknown): ChatImage;
  /** The event with its pictures only named; a file is opened only to learn what a picture is, once. */
  names(key: Buffer, chatId: string, event: ChatEvent): NamedChatEvent;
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
  /** What pictures are whose lines do not say, by the name of their file, while that file is there. */
  const learned = new Map<string, ImageMediaType>();

  const removeFile = (chatId: string, shotId: string): void => {
    fs.rmSync(fileOf(chatId, shotId), { force: true });
    learned.delete(shotId);
  };

  const saveOne = (key: Buffer, chatId: string, image: ChatImage, at: number): StoredImage => {
    if (image.kind === 'removed') return image;
    const shotId = `${at}-${crypto.randomBytes(8).toString('hex')}`;
    writeAtomic(fileOf(chatId, shotId), sealLine(key, aadOf(chatId, shotId), JSON.stringify(image)));
    return { kind: 'saved', shot: shotId, mediaType: image.mediaType };
  };

  /** The name of the picture's file while it is there; else why it is not. An expired one is removed now. */
  const find = (chatId: string, raw: unknown): { shotId: string } | Removed => {
    const removed = keptImage(raw);
    if (removed?.kind === 'removed') return removed;
    const shotId = (raw as { kind?: unknown; shot?: unknown } | null)?.shot;
    const at = (raw as { kind?: unknown } | null)?.kind === 'saved' ? takenAt(shotId) : null;
    if (at === null) return GONE;
    if (isExpired(at, now())) {
      removeFile(chatId, shotId as string);
      return { kind: 'removed', reason: 'expired' };
    }
    return fs.existsSync(fileOf(chatId, shotId as string)) ? { shotId: shotId as string } : GONE;
  };

  const openOne = (key: Buffer, chatId: string, raw: unknown): ChatImage => {
    const found = find(chatId, raw);
    if ('kind' in found) return found;
    const text = openLine(key, aadOf(chatId, found.shotId), fs.readFileSync(fileOf(chatId, found.shotId), 'utf8'));
    let image: ChatImage | null = null;
    try {
      image = text === null ? null : keptImage(JSON.parse(text));
    } catch {
      image = null;
    }
    return image?.kind === 'image' ? image : GONE;
  };

  const nameOne = (key: Buffer, chatId: string, raw: unknown): ImageName => {
    const found = find(chatId, raw);
    if ('kind' in found) return found;
    const mediaType = imageMediaType((raw as { mediaType?: unknown }).mediaType) ?? learned.get(found.shotId);
    if (mediaType !== undefined) return { kind: 'image', mediaType };
    const name = imageName(openOne(key, chatId, raw));
    if (name.kind === 'image') learned.set(found.shotId, name.mediaType);
    return name;
  };

  return {
    store: (key, chatId, event, at) =>
      mapImages(event, (raw) => saveOne(key, chatId, keptImage(raw) ?? { kind: 'removed', reason: 'gone' }, at)),
    load: (key, chatId, event) => mapImages(event, (raw) => openOne(key, chatId, raw)),
    open: openOne,
    names: (key, chatId, event) => withImageNames(event, (raw) => nameOne(key, chatId, raw)),
    dropExpired: () => {
      for (const name of files()) {
        const shot = shotFileOf(name);
        if (shot !== null && isExpired(takenAt(shot.shotId) as number, now())) removeFile(shot.chatId, shot.shotId);
        else if (name.endsWith(LEFTOVER_EXT)) fs.rmSync(path.join(dir(), name), { force: true });
      }
    },
    count: (chatId) => files().filter((name) => shotFileOf(name)?.chatId === chatId).length,
    remove: (chatId) => {
      let removed = 0;
      for (const name of files()) {
        const shot = shotFileOf(name);
        if (!shot || (chatId !== null && shot.chatId !== chatId)) continue;
        removeFile(shot.chatId, shot.shotId);
        removed += 1;
      }
      return removed;
    },
  };
}
