/**
 * This computer keeps one relay link per phone paired to the signed-in account, as the host, and
 * serves each through its HostLink. Signed out, or signed in to another account, it keeps none. The
 * link keys come from the link store, which keeps nothing where the key store cannot protect them,
 * so on such a computer there is nothing to serve. The relay checks the plan on every connection: a
 * plan without pairing leaves the link waiting and nothing is served. A pairing the server says was
 * removed (from here or any device of the account) is dropped with its keys before its link opens,
 * and again whenever a link stops as removed: when a relay token the server mints for it no longer
 * lists it, which an open link checks at least every three minutes (relay-link.ts), or when the
 * relay says so. The server's word alone is enough; the relay's is only ever a prompt to ask it.
 */

import type { LinkRecord } from '../pairing/host-pairing.js';
import { LOOKUP_LANE } from '../pairing/link-frame.js';
import type { LinkStore } from '../pairing/link-store.js';
import { HostLink, type RemoteActionEntry } from './host-link.js';
import type { RemoteChats } from './remote-chats.js';
import type { RemoteScheduled } from './remote-scheduled.js';
import { createPairingGate } from './pairing-gate.js';
import { monotonicNow } from '../monotonic-clock.js';

export interface RelayEvents {
  onFrame(frame: Buffer): void;
  onState(state: 'connecting' | 'open' | 'waiting' | 'stopped', detail?: string): void;
  onPeer?(up: boolean): void;
}

export interface RelayHandle {
  start(): void;
  send(frame: Uint8Array): boolean;
  stop(): void;
}

export interface HostLinksDeps {
  account(): string | null;
  links: Pick<LinkStore, 'list' | 'remove'>;
  /**
   * The server's status of each of these links of the signed-in account; a link missing from the
   * answer was deleted there. Null when the server could not say.
   */
  serverStatus(linkIds: readonly string[]): Promise<ReadonlyMap<string, string> | null>;
  /** A paired phone opened a session or sent a request on this link. */
  used?(linkId: string): void;
  /** A paired phone's message reached this chat, or started it. */
  wrote?(chatId: string): void;
  /** These links were removed on the server and dropped here, keys and all. */
  onDropped?(linkIds: readonly string[]): void;
  openRelay(opts: { hostId: string; linkId: string; events: RelayEvents }): RelayHandle;
  /** The signed-in account's plan includes pairing: the server's answer, else the plan last read from it. */
  pairingAllowed(): Promise<boolean>;
  chats: RemoteChats;
  scheduled: RemoteScheduled;
  log(entry: RemoteActionEntry): void;
  /** Wall time, for the times written in action records and signed offers. */
  now(): number;
  /** A clock that only moves forward, for spans (monotonic-clock.ts). */
  clock?(): number;
}

export interface HostLinks {
  /** Brings the open links in line with the signed-in account's pairings. */
  sync(): Promise<void>;
  /** Tells every open session the chat list changed. */
  changed(): void;
  /** Tells every open session the host changed: a vault opened or locked here. */
  hostChanged(): void;
  /** The host ids the links serve under, while the plan includes pairing; none otherwise. */
  hostIds(): readonly string[];
  stop(): void;
}

interface Running {
  readonly relay: RelayHandle;
  readonly host: HostLink;
  readonly hostId: string;
}

/** The link is gone (a fresh relay token or the relay said so) or held by another connection of this host: not opened again this run. */
const FINAL_STOPS: ReadonlySet<string | undefined> = new Set(['link', 'replaced']);
/** The relay refused the account's plan: the host asks the plan again rather than trust its last answer. */
const PLAN_REFUSED = 'plan';

/** Links the server removed or no longer has. Nothing is removed when the server could not say. */
function removedOnServer(kept: readonly LinkRecord[], status: ReadonlyMap<string, string> | null): LinkRecord[] {
  if (status === null) return [];
  return kept.filter((l) => {
    const s = status.get(l.linkId);
    return s === undefined || s === 'removed';
  });
}

export function createHostLinks(deps: HostLinksDeps): HostLinks {
  let account: string | null = null;
  const running = new Map<string, Running>();
  const ended = new Set<string>();
  let queue: Promise<void> = Promise.resolve();
  const clock = deps.clock ? () => deps.clock!() : monotonicNow;
  const plan = createPairingGate({
    ask: () => deps.pairingAllowed(),
    now: clock,
    onLapsed: () => {
      for (const { host } of running.values()) host.stopWatches();
    },
  });

  function close(linkId: string): void {
    running.get(linkId)?.relay.stop();
    running.delete(linkId);
  }

  function closeAll(): void {
    for (const linkId of [...running.keys()]) close(linkId);
  }

  function open(owner: string, link: LinkRecord): void {
    const holder: { relay: RelayHandle | null } = { relay: null };
    const served = (send: (frame: Buffer) => void, lookup: boolean) =>
      new HostLink(link, {
        chats: deps.chats,
        scheduled: deps.scheduled,
        send: (frames) => frames.forEach(send),
        log: deps.log,
        signedIn: () => deps.account() === owner,
        planAllows: () => plan.allows(),
        now: deps.now,
        clock,
        onUsed: () => deps.used?.(link.linkId),
        wrote: (chatId) => deps.wrote?.(chatId),
        lookup,
      });
    const host = served((f) => holder.relay?.send(f), false);
    // A notification's short look comes on the same relay socket behind the lane byte, apart from the app's session.
    const lookup = served((f) => holder.relay?.send(Buffer.concat([Buffer.from([LOOKUP_LANE]), f])), true);
    const take = (served: HostLink, frame: Buffer) => {
      void served.receive(frame).catch((err: unknown) => {
        console.warn('[remote] a request from a paired phone failed', { name: err instanceof Error ? err.name : 'Error' });
      });
    };
    const relay = deps.openRelay({
      hostId: link.hostId,
      linkId: link.linkId,
      events: {
        onFrame: (frame) => (frame[0] === LOOKUP_LANE ? take(lookup, frame.subarray(1)) : take(host, frame)),
        onState: (state, detail) => {
          if (state !== 'open') {
            host.drop();
            lookup.drop();
          }
          if (detail === PLAN_REFUSED) plan.forget();
          if (state === 'stopped' && FINAL_STOPS.has(detail)) {
            ended.add(link.linkId);
            if (running.get(link.linkId)?.relay === holder.relay) close(link.linkId);
            if (detail === 'link') void sync().catch(() => undefined);
          }
        },
        onPeer: (up) => {
          if (!up) host.drop();
        },
      },
    });
    holder.relay = relay;
    running.set(link.linkId, { relay, host, hostId: link.hostId });
    relay.start();
  }

  async function reconcile(): Promise<void> {
    const now = deps.account();
    if (now !== account) {
      closeAll();
      ended.clear();
      plan.forget();
      account = now;
    }
    if (now === null) return;
    const kept = await deps.links.list(now);
    if (deps.account() !== now) return;
    const status = kept.length === 0 ? null : await askServer(kept);
    if (deps.account() !== now) return;
    const removed = removedOnServer(kept, status);
    for (const link of removed) await deps.links.remove(now, link.linkId);
    if (removed.length > 0) deps.onDropped?.(removed.map((l) => l.linkId));
    const live = kept.filter((l) => !removed.includes(l));
    const ids = new Set(live.map((l) => l.linkId));
    for (const linkId of [...running.keys()]) if (!ids.has(linkId)) close(linkId);
    for (const link of live) if (!running.has(link.linkId) && !ended.has(link.linkId)) open(now, link);
  }

  async function askServer(kept: readonly LinkRecord[]): Promise<ReadonlyMap<string, string> | null> {
    try {
      return await deps.serverStatus(kept.map((l) => l.linkId));
    } catch (err) {
      console.warn('[remote] could not ask which paired phones were removed', { name: err instanceof Error ? err.name : 'Error' });
      return null;
    }
  }

  function sync(): Promise<void> {
    const next = queue.then(reconcile);
    queue = next.catch((err: unknown) => {
      console.warn('[remote] the links to paired phones could not be brought up to date', { name: err instanceof Error ? err.name : 'Error' });
    });
    return next;
  }

  return {
    sync,
    changed() {
      if (plan.lapsed()) return;
      for (const { host } of running.values()) host.changed();
    },
    hostChanged() {
      if (plan.lapsed()) return;
      for (const { host } of running.values()) host.hostChanged();
    },
    hostIds() {
      if (plan.lapsed()) return [];
      return [...new Set([...running.values()].map((r) => r.hostId))];
    },
    stop() {
      closeAll();
      account = null;
    },
  };
}
