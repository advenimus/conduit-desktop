import type { Role } from './link-request.ts';
import { type TokenBucket, tokenBucket } from './token-bucket.ts';

/** One socket as the hub sees it. */
export interface Port {
  send(data: Buffer | string): void;
  /** Bytes queued for this socket and not yet written. */
  readonly buffered: number;
  pause(): void;
  resume(): void;
  /** Calls `cb` once when the socket's write queue has drained. */
  onDrain(cb: () => void): void;
  close(code: number, reason: string): void;
}

export interface Member {
  userId: string;
  hostId: string;
  linkId: string;
  role: Role;
  port: Port;
}

export const CLOSE_REPLACED = 4409;
export const CLOSE_SLOW_READER = 1013;
export const HANDSHAKE_START = 1;
/** In front of a frame between the host and its link's lookup, on the host's socket only. */
export const LOOKUP_LANE = 0x80;
const CLOSE_NORMAL = 1000;
/** How many links' "host last seen" times the relay keeps, the oldest going first. */
export const HOST_SEEN_MAX = 10_000;

export type Forwarded = 'sent' | 'no-peer' | 'limited';

export interface HubOptions {
  backpressureBytes: number;
  stuckReaderMs: number;
  handshakeBurst: number;
  handshakeRefillMs: number;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => { cancel(): void };
}

interface Link {
  host?: Member;
  remote?: Member;
  /** A notification extension's short look at the host, beside the remote's own socket. */
  lookup?: Member;
  handshakes: TokenBucket;
  lookupHandshakes: TokenBucket;
}

const control = (msg: Record<string, unknown>) => JSON.stringify(msg);
const peerOf = (role: Role): Role => (role === 'host' ? 'remote' : 'host');
const laned = (frame: Buffer) => Buffer.concat([Buffer.from([LOOKUP_LANE]), frame]);

/**
 * Links keyed by user, host and link id, each with at most one host and one remote socket. Frames go
 * to the other side of the same link unchanged, or nowhere: a link is never reachable from another
 * user's key. Nothing is kept: a frame with no one to take it is dropped. A link may also hold one
 * lookup while its host is on: its frames reach the host behind the lane byte, and the host's lane
 * frames reach it without, so a lookup never displaces the remote. It goes when the host does.
 */
export class Hub {
  private links = new Map<string, Link>();
  private perUser = new Map<string, number>();
  private sockets = 0;
  /** Each reader past the limit, with every sender paused for it and the timer that closes it if it stays stuck. */
  private waits = new Map<Member, { senders: Set<Member>; timer: { cancel(): void } }>();
  /** When each link's host last left, in memory only, so a phone that joins later can say when it was last seen. */
  private hostLeftAt = new Map<string, number>();

  private readonly opts: HubOptions;

  constructor(opts: HubOptions) {
    this.opts = opts;
  }

  get socketCount(): number {
    return this.sockets;
  }

  get linkCount(): number {
    return this.links.size;
  }

  socketsOf(userId: string): number {
    return this.perUser.get(userId) ?? 0;
  }

  private key(m: Pick<Member, 'userId' | 'hostId' | 'linkId'>): string {
    return JSON.stringify([m.userId, m.hostId, m.linkId]);
  }

  join(member: Member): void {
    const key = this.key(member);
    let link = this.links.get(key);
    if (!link) {
      link = { handshakes: this.bucket(), lookupHandshakes: this.bucket() };
      this.links.set(key, link);
    }
    const old = link[member.role];
    if (old) {
      this.detach(old, link);
      old.port.close(CLOSE_REPLACED, 'replaced by a newer connection');
    }
    link[member.role] = member;
    this.sockets += 1;
    this.perUser.set(member.userId, this.socketsOf(member.userId) + 1);
    if (member.role === 'lookup') {
      member.port.send(control({ type: 'peer', state: link.host ? 'up' : 'down' }));
      return;
    }
    const peer = link[peerOf(member.role)];
    if (member.role === 'host') this.hostLeftAt.delete(key);
    if (peer) {
      peer.port.send(control({ type: 'peer', state: 'up' }));
      member.port.send(control({ type: 'peer', state: 'up' }));
    } else if (member.role === 'remote') {
      member.port.send(control({ type: 'peer', state: 'down', lastSeenAt: this.hostLeftAt.get(key) ?? null }));
    }
  }

  private bucket(): TokenBucket {
    return tokenBucket(this.opts.handshakeBurst, this.opts.handshakeRefillMs, this.opts.now);
  }

  /** Whether the host of this user's link is on the relay now. */
  hostOn(of: Pick<Member, 'userId' | 'hostId' | 'linkId'>): boolean {
    return this.links.get(this.key(of))?.host !== undefined;
  }

  /** Takes a socket out of its link; the peer hears it went down. A replaced socket is a no-op. */
  leave(member: Member): void {
    const key = this.key(member);
    const link = this.links.get(key);
    if (!link || link[member.role] !== member) return;
    this.detach(member, link);
    if (member.role === 'host' && link.lookup) this.endLookup(link.lookup, link);
    if (member.role !== 'lookup') {
      const peer = link[peerOf(member.role)];
      if (member.role === 'host') this.noteHostLeft(key);
      if (peer) peer.port.send(control(member.role === 'host' ? { type: 'peer', state: 'down', lastSeenAt: this.hostLeftAt.get(key) } : { type: 'peer', state: 'down' }));
    }
    if (!link.host && !link.remote && !link.lookup) this.links.delete(key);
  }

  /** A lookup only ever looks at a host that is on; without one it is closed. */
  private endLookup(lookup: Member, link: Link): void {
    this.detach(lookup, link);
    lookup.port.send(control({ type: 'peer', state: 'down' }));
    lookup.port.close(CLOSE_NORMAL, 'host left');
  }

  /** The host's time was taken out when it joined, so it goes in as the newest. */
  private noteHostLeft(key: string): void {
    this.hostLeftAt.set(key, this.opts.now());
    if (this.hostLeftAt.size > HOST_SEEN_MAX) this.hostLeftAt.delete(this.hostLeftAt.keys().next().value as string);
  }

  private detach(member: Member, link: Link): void {
    link[member.role] = undefined;
    this.sockets -= 1;
    const left = this.socketsOf(member.userId) - 1;
    if (left > 0) this.perUser.set(member.userId, left);
    else this.perUser.delete(member.userId);
    this.stopWaiting(member);
    for (const [reader, wait] of this.waits) {
      if (!wait.senders.delete(member) || wait.senders.size > 0) continue;
      wait.timer.cancel();
      this.waits.delete(reader);
    }
  }

  /** Ends a wait on `reader`: every sender paused for it reads again. */
  private stopWaiting(reader: Member): void {
    const wait = this.waits.get(reader);
    if (!wait) return;
    wait.timer.cancel();
    this.waits.delete(reader);
    for (const sender of wait.senders) sender.port.resume();
  }

  forward(from: Member, frame: Buffer): Forwarded {
    const link = this.links.get(this.key(from));
    if (!link || link[from.role] !== from || frame.length === 0) return 'no-peer';
    if (from.role === 'lookup') return this.fromLookup(link, frame);
    if (frame[0] === LOOKUP_LANE) return from.role === 'host' ? this.toLookup(link, frame.subarray(1)) : 'no-peer';
    if (frame[0] === HANDSHAKE_START && !link.handshakes.take()) return 'limited';
    const peer = link[peerOf(from.role)];
    if (!peer) return 'no-peer';
    peer.port.send(frame);
    if (peer.port.buffered > this.opts.backpressureBytes) this.holdSender(from, peer);
    return 'sent';
  }

  private fromLookup(link: Link, frame: Buffer): Forwarded {
    if (frame[0] === LOOKUP_LANE || !link.host) return 'no-peer';
    if (frame[0] === HANDSHAKE_START && !link.lookupHandshakes.take()) return 'limited';
    link.host.port.send(laned(frame));
    if (link.host.port.buffered > this.opts.backpressureBytes) this.holdSender(link.lookup!, link.host);
    return 'sent';
  }

  /** A lookup reads little; one that falls behind is closed rather than holding the host's socket. */
  private toLookup(link: Link, frame: Buffer): Forwarded {
    const lookup = link.lookup;
    if (!lookup || frame.length === 0) return 'no-peer';
    lookup.port.send(frame);
    if (lookup.port.buffered > this.opts.backpressureBytes) {
      this.detach(lookup, link);
      lookup.port.close(CLOSE_SLOW_READER, 'reader too slow');
    }
    return 'sent';
  }

  /**
   * Stops reading from `sender` until `reader` drains, whoever else is already paused for it. The
   * reader's stuck timer starts with its first paused sender; a reader still stuck then is closed.
   */
  private holdSender(sender: Member, reader: Member): void {
    let wait = this.waits.get(reader);
    if (!wait) {
      const timer = this.opts.setTimer(() => {
        this.leave(reader);
        reader.port.close(CLOSE_SLOW_READER, 'reader too slow');
      }, this.opts.stuckReaderMs);
      wait = { senders: new Set(), timer };
      this.waits.set(reader, wait);
      reader.port.onDrain(() => this.stopWaiting(reader));
    }
    if (wait.senders.has(sender)) return;
    wait.senders.add(sender);
    sender.port.pause();
  }

  /**
   * Takes every socket of `userId`'s link `linkId` off the hub, on any host, but those `spare` keeps,
   * and closes it with `code`, so no frame of it moves after this. Returns how many were cut.
   */
  cut(userId: string, linkId: string, code: number, reason: string, spare: (m: Member) => boolean = () => false): number {
    const doomed = [...this.members()].filter((m) => m.userId === userId && m.linkId === linkId && !spare(m));
    // Lookups first: a host leaving would otherwise end them as though it had only gone away.
    const lookups = doomed.filter((m) => m.role === 'lookup');
    for (const m of [...lookups, ...doomed.filter((m) => !lookups.includes(m))]) {
      this.leave(m);
      m.port.close(code, reason);
    }
    return doomed.length;
  }

  /** Every member, for heartbeats and shutdown. */
  *members(): Iterable<Member> {
    for (const link of this.links.values()) {
      if (link.host) yield link.host;
      if (link.remote) yield link.remote;
      if (link.lookup) yield link.lookup;
    }
  }
}
