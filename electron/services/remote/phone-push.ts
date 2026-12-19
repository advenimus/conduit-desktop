/**
 * When this computer tells its paired phones something by push, through the server: an agent needs
 * you (each question as it starts waiting) and, once answered, that it was, so the phone takes the
 * notification away; the agent replied (when a turn ends after a message the phone sent); the agent
 * is done (once, when a scheduled run's own reply ends; later turns in its chat push like any chat's).
 * The server only ever shows its three fixed texts. Each push carries how many questions wait here as
 * the phone's app icon count, so the icon is right while the app is closed; a phone paired to several
 * computers shows the count of the one that pushed last, and the sum again once the app is open.
 *
 * The phone is pushed only while the user is away from this computer: at it (system idle under
 * AWAY_AFTER_SECONDS and the screen not locked), the computer already shows it. Replied and done are
 * then dropped. A question that starts waiting then is pushed once the user goes away (idle past the
 * threshold, the screen locks or the system sleeps) if it still waits; answered follows every needs
 * that went out, wherever the user is.
 */

import type { ChatEvent } from '../chats/chat-events.js';

export type PhonePush = (
  | { readonly hostId: string; readonly kind: 'needs' | 'answered'; readonly requestId: string }
  | { readonly hostId: string; readonly kind: 'replied' | 'done'; readonly chatId: string }
) & {
  /** Questions waiting here that the phone can see, the Needs you count of `host.summary`; absent when it could not be counted. */
  readonly badge?: number;
};

/** What `powerMonitor.getSystemIdleState` reports; anything but active counts as away. */
export type IdleState = 'active' | 'idle' | 'locked' | 'unknown';

/** System idle time from which the user counts as away from this computer. */
export const AWAY_AFTER_SECONDS = 180;

export interface Presence {
  /** `powerMonitor.getSystemIdleState(thresholdSeconds)`. */
  idleState(thresholdSeconds: number): IdleState;
  /** `powerMonitor.getSystemIdleTime()`, seconds since the last user input. */
  idleSeconds(): number;
  /** Subscribes to the screen locking and the system going to sleep; returns the unsubscribe function. */
  onAway(listener: () => void): () => void;
}

export interface PhonePushDeps {
  /** The host ids this computer's paired phones of the signed-in account know it by; none while it serves no phone. */
  hostIds(): readonly string[];
  /** How many questions wait here, counted as `host.summary` counts its Needs you. */
  waiting(): Promise<number>;
  send(push: PhonePush): void;
  presence: Presence;
}

export interface PhonePushes {
  asked(requestId: string): void;
  answered(requestId: string): void;
  /** A paired phone sent a message to this chat, or started it. */
  phoneWrote(chatId: string): void;
  chatEvent(chatId: string, event: ChatEvent): void;
}

const REMEMBERED_MAX = 500;
const MS_PER_SECOND = 1_000;
/** The server's bound on the app icon count (`push_send` `p_badge`). */
const MAX_BADGE = 999;

/** A set that forgets its oldest entries past the bound. */
function boundedSet(): { add(v: string): void; take(v: string): boolean } {
  const items = new Set<string>();
  return {
    add(v) {
      items.delete(v);
      items.add(v);
      if (items.size > REMEMBERED_MAX) items.delete(items.values().next().value as string);
    },
    take: (v) => items.delete(v),
  };
}

export function phonePushes(deps: PhonePushDeps): PhonePushes {
  const told = boundedSet();
  const wrote = boundedSet();
  const runs = boundedSet();
  // One push at a time, so a count taken later never goes out before one taken earlier.
  let queue: Promise<void> = Promise.resolve();
  const send = (push: (hostId: string) => PhonePush): boolean => {
    const hosts = deps.hostIds();
    if (hosts.length === 0) return false;
    queue = queue.then(async () => {
      const badge = await deps.waiting().then(
        (n) => ({ badge: Math.min(Math.max(0, Math.floor(n)), MAX_BADGE) }),
        (err: unknown) => {
          console.warn('[remote] could not count the waiting questions for the phone icon', { name: err instanceof Error ? err.name : 'Error' });
          return {};
        },
      );
      for (const hostId of hosts) deps.send({ ...push(hostId), ...badge });
    });
    return true;
  };
  const away = () => deps.presence.idleState(AWAY_AFTER_SECONDS) !== 'active';
  const needs = (requestId: string) => {
    if (send((hostId) => ({ hostId, kind: 'needs', requestId }))) told.add(requestId);
  };

  // Questions that started waiting while the user was here, watched for the user going away only while there are any.
  const held = new Set<string>();
  let watch: { timer: ReturnType<typeof setTimeout> | null; unsubscribe: () => void } | null = null;
  const unwatch = () => {
    if (watch === null) return;
    if (watch.timer !== null) clearTimeout(watch.timer);
    watch.unsubscribe();
    watch = null;
  };
  const wentAway = () => {
    unwatch();
    const waiting = [...held];
    held.clear();
    waiting.forEach(needs);
  };
  const awaitIdle = () => {
    if (watch === null) return;
    const remaining = Math.max(1, AWAY_AFTER_SECONDS - Math.floor(deps.presence.idleSeconds()));
    watch.timer = setTimeout(() => {
      if (watch !== null) watch.timer = null;
      if (away()) wentAway();
      else awaitIdle();
    }, remaining * MS_PER_SECOND);
    watch.timer.unref?.();
  };
  const hold = (requestId: string) => {
    held.delete(requestId);
    held.add(requestId);
    if (held.size > REMEMBERED_MAX) held.delete(held.values().next().value as string);
    if (watch !== null) return;
    watch = { timer: null, unsubscribe: deps.presence.onAway(wentAway) };
    awaitIdle();
  };

  return {
    asked(requestId) {
      if (deps.hostIds().length === 0) return;
      if (away()) needs(requestId);
      else hold(requestId);
    },
    answered(requestId) {
      if (held.delete(requestId) && held.size === 0) unwatch();
      if (told.take(requestId)) send((hostId) => ({ hostId, kind: 'answered', requestId }));
    },
    phoneWrote(chatId) {
      wrote.add(chatId);
    },
    chatEvent(chatId, event) {
      if (event.type === 'scheduled_run') runs.add(chatId);
      if (event.type !== 'turn_ended') return;
      const kind = runs.take(chatId) ? 'done' : wrote.take(chatId) ? 'replied' : null;
      if (kind !== null && away()) send((hostId) => ({ hostId, kind, chatId }));
    },
  };
}
