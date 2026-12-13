/**
 * The pictures of a chat's sessions a paired phone watches while it shows them. Each is taken anew
 * from the session every few seconds, one at a time, and sent only when it changed; nothing is kept
 * for the phone but a digest of the last one sent. A session that leaves the chat (it ended, or the
 * user took it over) is told once and no longer watched. Every watch ends with its session.
 */

import { createHash } from 'node:crypto';
import { REMOTE_PROTOCOL } from './remote-request.js';
import type { RemoteSessionPicture } from './remote-chats.js';

export const PICTURE_EVERY_MS = 2_000;
export const PICTURE_WATCH_MAX = 3;

export interface SessionPicturesDeps {
  take(chatId: string, sessionId: string, maxWidth: number): Promise<RemoteSessionPicture | 'gone' | null>;
  push(message: object): void;
  /** Pictures are taken only while this holds: the link's account is the one signed in here. */
  active(): boolean;
}

interface Watch {
  readonly chatId: string;
  readonly maxWidth: number;
  timer: ReturnType<typeof setTimeout> | null;
  last: string | null;
  stopped: boolean;
}

const digestOf = (picture: RemoteSessionPicture) => createHash('sha256').update(JSON.stringify(picture)).digest('base64');

export class SessionPictures {
  private readonly watches = new Map<string, Watch>();

  constructor(private readonly deps: SessionPicturesDeps) {}

  /** Whether another session's picture may be watched now. */
  roomFor(sessionId: string): boolean {
    return this.watches.has(sessionId) || this.watches.size < PICTURE_WATCH_MAX;
  }

  /**
   * Keeps a watch of the session's picture, replacing one of the same session; null when there is no
   * room. The slot is taken at once; the returned start takes the first picture.
   */
  hold(chatId: string, sessionId: string, maxWidth: number): (() => void) | null {
    if (!this.roomFor(sessionId)) return null;
    this.unwatch(sessionId);
    const watch: Watch = { chatId, maxWidth, timer: null, last: null, stopped: false };
    this.watches.set(sessionId, watch);
    return () => {
      if (!watch.stopped) void this.tick(sessionId, watch);
    };
  }

  unwatch(sessionId: string): void {
    const watch = this.watches.get(sessionId);
    if (!watch) return;
    watch.stopped = true;
    if (watch.timer) clearTimeout(watch.timer);
    this.watches.delete(sessionId);
  }

  stopAll(): void {
    for (const sessionId of [...this.watches.keys()]) this.unwatch(sessionId);
  }

  private async tick(sessionId: string, watch: Watch): Promise<void> {
    if (!this.deps.active()) {
      this.unwatch(sessionId);
      return;
    }
    let picture: RemoteSessionPicture | 'gone' | null = null;
    try {
      picture = await this.deps.take(watch.chatId, sessionId, watch.maxWidth);
    } catch (err) {
      console.warn('[remote] a session picture could not be taken', { name: err instanceof Error ? err.name : 'Error' });
    }
    if (watch.stopped) return;
    const head = { v: REMOTE_PROTOCOL, t: 'session.picture', chatId: watch.chatId, sessionId };
    if (picture === 'gone') {
      this.unwatch(sessionId);
      this.deps.push({ ...head, ended: true });
      return;
    }
    if (picture !== null) {
      const digest = digestOf(picture);
      if (digest !== watch.last) this.deps.push({ ...head, picture });
      watch.last = digest;
    }
    watch.timer = setTimeout(() => void this.tick(sessionId, watch), PICTURE_EVERY_MS);
    watch.timer.unref?.();
  }
}
