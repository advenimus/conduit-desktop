/**
 * When this computer tells its paired phones something by push, through the server: an agent needs
 * you (each question as it starts waiting) and, once answered, that it was, so the phone takes the
 * notification away; the agent replied (when a turn ends after a message the phone sent, and no
 * message goes out right after it); the agent is done (once, when a scheduled run's own reply ends;
 * later turns in its chat push like any chat's).
 * The server only ever shows its three fixed texts. Each push carries how many questions wait here as
 * the phone's app icon count, so the icon is right while the app is closed; a phone paired to several
 * computers shows the count of the one that pushed last, and the sum again once the app is open.
 *
 * The phone is pushed only while the user is away from this computer: at it (system idle under
 * AWAY_AFTER_SECONDS and the screen not locked), the computer already shows it. Replied and done are
 * then dropped. A question that starts waiting then is held and pushed once the user goes away (idle
 * past the threshold, the screen locks or the system sleeps) if it still waits. A held question is
 * either delivered or still held: a needs that did not go out is held again for the host ids it
 * missed and sent at the next lock, sleep, wake with the user away, or idle timeout after the user
 * was here, and while the user stays away at RETRY_AFTER_MINUTES; never in a loop. Answered follows
 * every needs that went out, wherever the user is, and any other answer that changes the count the
 * phones were last given.
 */

import type { ConduitDb } from '../backend/conduit-db.js';
import type { ChatEvent } from '../chats/chat-events.js';

interface PushTarget {
  readonly hostId: string;
  /** A partial failure retries just the pairings APNs did not take. */
  readonly pairingIds?: readonly string[];
}

type PushResult = boolean | { readonly failedPairingIds: readonly string[] };

export type PhonePush = (
  | { readonly kind: 'needs' | 'answered'; readonly requestId: string }
  | { readonly kind: 'replied' | 'done'; readonly chatId: string }
) & PushTarget & {
  /** Questions waiting here that the phone can see, the Needs you count of `host.summary`; absent when it could not be counted. */
  readonly badge?: number;
};

/** What `powerMonitor.getSystemIdleState` reports; anything but active counts as away. */
export type IdleState = 'active' | 'idle' | 'locked' | 'unknown';

/** System idle time from which the user counts as away from this computer. */
export const AWAY_AFTER_SECONDS = 180;

/** When a needs that failed while the user stays away is tried again, in minutes after the failure. */
export const RETRY_AFTER_MINUTES: readonly number[] = [1, 5, 15, 60];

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
  /** True on success, the missed pairings on partial delivery, false on any other failure. */
  send(push: PhonePush): Promise<PushResult>;
  presence: Presence;
  /** Another message goes out in this chat right after the reply that ends now; absent: never. */
  goesOn?(chatId: string): boolean;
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
const MS_PER_MINUTE = 60_000;
/** The server's bound on the app icon count (`push_send` `p_badge`). */
const MAX_BADGE = 999;

/** The line the main log gets each time a question is held (the live pairing suite waits for it). */
export const HOLD_LOG = '[remote] holding a phone push while the user is at the computer';

/** A map that forgets its oldest entries past the bound. */
function boundedMap<V>() {
  const items = new Map<string, V>();
  return {
    set(k: string, v: V): void {
      items.delete(k);
      items.set(k, v);
      if (items.size > REMEMBERED_MAX) items.delete(items.keys().next().value as string);
    },
    /** Removes the entry; returns its value, undefined when there was none. */
    take(k: string): V | undefined {
      const v = items.get(k);
      items.delete(k);
      return v;
    },
    has: (k: string): boolean => items.has(k),
    entries: (): Array<[string, V]> => [...items],
    get size(): number {
      return items.size;
    },
    /** Empties the map; returns its entries, oldest first. */
    drain(): Array<[string, V]> {
      const all = [...items];
      items.clear();
      return all;
    },
  };
}

function boundedSet() {
  const items = boundedMap<true>();
  return {
    add: (v: string) => items.set(v, true),
    take: (v: string) => items.take(v) !== undefined,
    has: items.has,
  };
}

interface SendOptions {
  /** The host ids to send to, of those this computer is known by now; all of them when absent. */
  only?: readonly PushTarget[];
  /** Checked with the count taken for this push; false sends nothing. */
  onlyIf?: (badge: number | undefined) => boolean;
  /** Told the host ids whose push did not go out; empty when every one did. */
  then?: (failed: readonly PushTarget[]) => void;
  /** A needs sent again for a question held after a failure: its getting through sends nothing else. */
  retry?: boolean;
}

/** A held question: the host ids it has yet to reach (null for every one), and whether it is held because its needs failed while the user was away. */
interface Held {
  readonly only: readonly PushTarget[] | null;
  readonly failedAway: boolean;
}

const errName = (err: unknown) => (err instanceof Error ? err.name : 'Error');
const SEND_FAILED = '[remote] could not send a push to the paired phones';

const PAIRING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Let the server's 30 second execution limit expire before unblocking the next push. */
const PUSH_TIMEOUT_MS = 35_000;

/** The error details identify failed pairings, never device tokens. */
export async function sendPhonePush(db: Pick<ConduitDb, 'rpc'>, push: PhonePush): Promise<PushResult> {
  const request = db.rpc('push_send', {
    p_host_id: push.hostId,
    p_kind: push.kind,
    ...('requestId' in push ? { p_request_id: push.requestId } : { p_chat_id: push.chatId }),
    ...(push.badge !== undefined ? { p_badge: push.badge } : {}),
    ...(push.pairingIds ? { p_pairing_ids: push.pairingIds } : {}),
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PUSH_TIMEOUT_MS);
  const { error } = await Promise.resolve(request.abortSignal(controller.signal)).finally(() => clearTimeout(timer));
  if (!error) return true;
  console.warn(SEND_FAILED, { code: error.code });
  if (error.code !== '55000' || !error.details) return false;
  try {
    const ids: unknown = JSON.parse(error.details);
    if (Array.isArray(ids) && ids.length > 0 && ids.every((id) =>
      typeof id === 'string' && PAIRING_ID.test(id) && (!push.pairingIds || push.pairingIds.includes(id)))) {
      return { failedPairingIds: ids };
    }
  } catch {
    // Unknown delivery result. Keep the same targets for the next attempt.
    return false;
  }
  return false;
}

export function phonePushes(deps: PhonePushDeps): PhonePushes {
  const told = boundedSet();
  const wrote = boundedSet();
  const runs = boundedSet();
  // Questions not yet pushed: started waiting while the user was here, or whose needs did not go out.
  const held = boundedMap<Held>();
  // The count the phones were last given: null before any, 'unsure' when that push did not go out.
  let given: number | null | 'unsure' = null;
  // One push at a time, so a count taken later never goes out before one taken earlier.
  let queue: Promise<void> = Promise.resolve();
  const send = (push: (hostId: string) => PhonePush, options: SendOptions = {}): boolean => {
    const hosts = deps.hostIds();
    const targets: readonly PushTarget[] = options.only
      ? options.only.filter(({ hostId }) => hosts.includes(hostId))
      : hosts.map((hostId) => ({ hostId }));
    if (targets.length === 0) return false;
    queue = queue.then(async () => {
      try {
        const badge = await deps.waiting().then(
          (n) => Math.min(Math.max(0, Math.floor(n)), MAX_BADGE),
          (err: unknown) => {
            console.warn('[remote] could not count the waiting questions for the phone icon', { name: errName(err) });
            return undefined;
          },
        );
        if (options.onlyIf && !options.onlyIf(badge)) {
          options.then?.([]);
          return;
        }
        if (badge !== undefined) given = badge;
        const sends = targets.map((target) =>
          Promise.resolve()
            .then(() => deps.send({ ...push(target.hostId), ...target, ...(badge !== undefined ? { badge } : {}) }))
            .catch((err: unknown) => {
              console.warn(SEND_FAILED, { name: errName(err) });
              return false;
            }),
        );
        const results = await Promise.all(sends);
        const failed = results.flatMap((result, i): PushTarget[] => {
          if (result === true) return [];
          if (result === false) return [targets[i]];
          return [{ hostId: targets[i].hostId, pairingIds: result.failedPairingIds }];
        });
        if (failed.length > 0 && badge !== undefined) given = 'unsure';
        options.then?.(failed);
        if (failed.length === 0 && !options.retry) gotThrough();
      } catch (err) {
        console.warn(SEND_FAILED, { name: errName(err) });
        options.then?.(targets);
      }
    });
    return true;
  };
  const away = () => deps.presence.idleState(AWAY_AFTER_SECONDS) !== 'active';

  // Lock, sleep and wake are watched while a question is held or a needs is on the way. The idle
  // timer runs while a question is held and the user is here. A needs that fails while the user is
  // away is tried again only at RETRY_AFTER_MINUTES, then waits for the next lock, sleep or wake.
  let inFlight = 0;
  let wakes = 0;
  let unlisten: (() => void) | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  // The next of RETRY_AFTER_MINUTES in this failure episode; past the last, no more tries until a
  // signal, the user's return, a push that gets through or a fresh failure.
  let retryStep = 0;
  const failedAway = () => held.entries().some(([, h]) => h.failedAway);
  const stopRetry = () => {
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;
  };
  const resetRetry = () => {
    stopRetry();
    retryStep = 0;
  };
  const tidy = () => {
    if (held.size === 0 && idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (!failedAway()) stopRetry();
    if (held.size === 0 && inFlight === 0) {
      unlisten?.();
      unlisten = null;
    } else listen();
  };
  const sendHeld = (entries: Array<[string, Held]>, retry = false) => {
    entries.forEach(([requestId]) => held.take(requestId));
    entries.forEach(([requestId, h]) => needs(requestId, h.only, retry));
    tidy();
  };
  const wentAway = () => {
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = null;
    resetRetry();
    sendHeld(held.entries());
  };
  const awaitIdle = () => {
    resetRetry();
    if (idleTimer !== null || held.size === 0) return;
    const remaining = Math.max(1, AWAY_AFTER_SECONDS - Math.floor(deps.presence.idleSeconds()));
    idleTimer = setTimeout(() => {
      idleTimer = null;
      check();
    }, remaining * MS_PER_SECOND);
    idleTimer.unref?.();
  };
  const awaitRetry = () => {
    if (retryTimer !== null || retryStep >= RETRY_AFTER_MINUTES.length) return;
    const minutes = RETRY_AFTER_MINUTES[retryStep] - (retryStep > 0 ? RETRY_AFTER_MINUTES[retryStep - 1] : 0);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      retryStep += 1;
      if (!away()) awaitIdle();
      else sendHeld(
        held.entries().filter(([, h]) => h.failedAway),
        true,
      );
    }, minutes * MS_PER_MINUTE);
    retryTimer.unref?.();
  };
  // The server takes pushes again: what failed while the user was away goes now, once, as a retry.
  function gotThrough(): void {
    if (away() && failedAway()) sendHeld(held.entries().filter(([, h]) => h.failedAway), true);
  }
  function check(): void {
    if (away()) wentAway();
    else awaitIdle();
  }
  function listen(): void {
    if (unlisten !== null) return;
    const offAway = deps.presence.onAway(wentAway);
    const offResume = deps.presence.onResume(() => {
      wakes += 1;
      if (held.size > 0) check();
    });
    unlisten = () => {
      offAway();
      offResume();
    };
  }
  /** `retry`: sent by the tries after a failure while away, which go on with their schedule when it fails again. */
  function needs(requestId: string, only: readonly PushTarget[] | null = null, retry = false): void {
    const wakesAtSend = wakes;
    const sent = send((hostId) => ({ hostId, kind: 'needs', requestId }), {
      ...(only ? { only } : {}),
      retry,
      then: (failed) => {
        inFlight -= 1;
        // No longer told: answered meanwhile, so nothing is left to hold.
        if (failed.length > 0 && told.has(requestId)) {
          if (!away()) {
            held.set(requestId, { only: failed, failedAway: false });
            awaitIdle();
          } else if (wakes !== wakesAtSend) {
            // The wake that would have sent it again came while it was on the way.
            needs(requestId, failed);
          } else {
            held.set(requestId, { only: failed, failedAway: true });
            // A fresh failure starts a new episode, so a restart always needs a new question or a signal.
            if (!retry) resetRetry();
            awaitRetry();
          }
        } else if (failed.length === 0 && !failedAway()) resetRetry();
        tidy();
      },
    });
    if (!sent) return;
    inFlight += 1;
    told.add(requestId);
  }

  return {
    asked(requestId) {
      if (deps.hostIds().length === 0) return;
      if (away()) {
        needs(requestId);
        return;
      }
      held.set(requestId, { only: null, failedAway: false });
      console.info(HOLD_LOG);
      listen();
      awaitIdle();
    },
    answered(requestId) {
      held.take(requestId);
      tidy();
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
      const kind = runs.take(chatId) ? 'done' : !deps.goesOn?.(chatId) && wrote.take(chatId) ? 'replied' : null;
      if (kind !== null && away()) send((hostId) => ({ hostId, kind, chatId }));
    },
  };
}
