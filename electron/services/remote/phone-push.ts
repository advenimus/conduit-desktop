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
 * then dropped. A question that starts waiting then is held and pushed once the user goes away (idle
 * past the threshold, the screen locks or the system sleeps) if it still waits. A held question is
 * either delivered or still held: a needs that did not go out is held again and sent when the system
 * wakes with the user away, or at the next away signal. Answered follows every needs that went out,
 * wherever the user is, and any other answer that changes the count the phones were last given.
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
  /** Subscribes to the system waking from sleep; returns the unsubscribe function. */
  onResume(listener: () => void): () => void;
}

export interface PhonePushDeps {
  /** The host ids this computer's paired phones of the signed-in account know it by; none while it serves no phone. */
  hostIds(): readonly string[];
  /** How many questions wait here, counted as `host.summary` counts its Needs you. */
  waiting(): Promise<number>;
  /** Resolves whether the server took the push; never rejects. */
  send(push: PhonePush): Promise<boolean>;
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

/** The line the main log gets each time a question is held (the live pairing suite waits for it). */
export const HOLD_LOG = '[remote] holding a phone push while the user is at the computer';

interface BoundedSet {
  add(v: string): void;
  take(v: string): boolean;
  readonly size: number;
  /** Empties the set; returns what it held, oldest first. */
  drain(): string[];
}

/** A set that forgets its oldest entries past the bound. */
function boundedSet(): BoundedSet {
  const items = new Set<string>();
  return {
    add(v) {
      items.delete(v);
      items.add(v);
      if (items.size > REMEMBERED_MAX) items.delete(items.values().next().value as string);
    },
    take: (v) => items.delete(v),
    get size() {
      return items.size;
    },
    drain() {
      const all = [...items];
      items.clear();
      return all;
    },
  };
}

interface SendOptions {
  /** Checked with the count taken for this push; false sends nothing. */
  onlyIf?: (badge: number | undefined) => boolean;
  /** Told whether every host's push went out. */
  then?: (delivered: boolean) => void;
}

export function phonePushes(deps: PhonePushDeps): PhonePushes {
  const told = boundedSet();
  const wrote = boundedSet();
  const runs = boundedSet();
  // Questions that started waiting while the user was here, or whose needs did not go out.
  const held = boundedSet();
  // The count the phones were last given: null before any, 'unsure' when that push did not go out.
  let given: number | null | 'unsure' = null;
  let dispatched = 0;
  // One push at a time, so a count taken later never goes out before one taken earlier.
  let queue: Promise<void> = Promise.resolve();
  const send = (push: (hostId: string) => PhonePush, options: SendOptions = {}): boolean => {
    const hosts = deps.hostIds();
    if (hosts.length === 0) return false;
    queue = queue.then(async () => {
      const badge = await deps.waiting().then(
        (n) => Math.min(Math.max(0, Math.floor(n)), MAX_BADGE),
        (err: unknown) => {
          console.warn('[remote] could not count the waiting questions for the phone icon', { name: err instanceof Error ? err.name : 'Error' });
          return undefined;
        },
      );
      if (options.onlyIf && !options.onlyIf(badge)) return;
      const seq = ++dispatched;
      if (badge !== undefined) given = badge;
      const sends = hosts.map((hostId) => deps.send({ ...push(hostId), ...(badge !== undefined ? { badge } : {}) }));
      void Promise.all(sends).then((results) => {
        const delivered = results.every(Boolean);
        if (!delivered && badge !== undefined && seq === dispatched) given = 'unsure';
        options.then?.(delivered);
      });
    });
    return true;
  };
  const away = () => deps.presence.idleState(AWAY_AFTER_SECONDS) !== 'active';

  let unlisten: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stopWatching = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    unlisten?.();
    unlisten = null;
  };
  const wentAway = () => {
    stopWatching();
    held.drain().forEach(needs);
  };
  // Lock, sleep and wake are the signals; the idle timer runs only from a hold made while the user was here.
  const listen = () => {
    if (unlisten !== null) return;
    const offAway = deps.presence.onAway(wentAway);
    const offResume = deps.presence.onResume(() => {
      if (away()) wentAway();
    });
    unlisten = () => {
      offAway();
      offResume();
    };
  };
  const awaitIdle = () => {
    if (timer !== null) return;
    const remaining = Math.max(1, AWAY_AFTER_SECONDS - Math.floor(deps.presence.idleSeconds()));
    timer = setTimeout(() => {
      timer = null;
      if (away()) wentAway();
      else awaitIdle();
    }, remaining * MS_PER_SECOND);
    timer.unref?.();
  };
  function needs(requestId: string): void {
    const sent = send((hostId) => ({ hostId, kind: 'needs', requestId }), {
      then: (delivered) => {
        // Answered meanwhile when no longer told: nothing left to hold.
        if (!delivered && told.take(requestId)) {
          held.add(requestId);
          listen();
        }
      },
    });
    if (sent) told.add(requestId);
  }

  return {
    asked(requestId) {
      if (deps.hostIds().length === 0) return;
      if (away()) {
        needs(requestId);
        return;
      }
      held.add(requestId);
      console.info(HOLD_LOG);
      listen();
      awaitIdle();
    },
    answered(requestId) {
      if (held.take(requestId) && held.size === 0) stopWatching();
      const answeredPush = (hostId: string): PhonePush => ({ hostId, kind: 'answered', requestId });
      if (told.take(requestId)) send(answeredPush);
      else send(answeredPush, { onlyIf: (badge) => badge !== undefined && given !== null && badge !== given });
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
