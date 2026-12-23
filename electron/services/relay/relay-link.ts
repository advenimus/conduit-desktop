import {
  LIVE_ANSWER_GRACE_MS,
  RECONNECT_CAP_MS,
  REFRESH_CEILING_MS,
  REFRESH_FLOOR_MS,
  reconnectDelay,
  refreshDelay,
  STABLE_OPEN_MS,
  tokenBudget,
  type TokenBudget,
} from './relay-backoff.js';
import type { RelayGrant } from './relay-token.js';
import { monotonicNow } from '../monotonic-clock.js';

/** What one socket to the relay reports. Exactly one of onRefused or onClose ends it. */
export interface RelaySocketEvents {
  onOpen(): void;
  onMessage(data: Buffer, isBinary: boolean): void;
  onPing(): void;
  /** The relay answered the upgrade with an HTTP status instead of a link. */
  onRefused(status: number, retryAfterSeconds: number | null): void;
  onClose(code: number): void;
}

export interface RelaySocket {
  send(data: Uint8Array | string): void;
  close(code?: number): void;
  terminate(): void;
}

export type OpenRelaySocket = (url: string, headers: Record<string, string>, events: RelaySocketEvents) => RelaySocket;

export type RelayLinkState = 'connecting' | 'open' | 'waiting' | 'stopped';

export interface RelayLinkOptions {
  /** The full link URL: `<relay>/link?host=…&link=…&role=…`. */
  url: string;
  /** The server's answer for this link, minted anew on each call (`relay_token`); null when signed out or the server gave no answer. */
  getToken(): Promise<RelayGrant | null>;
  openSocket: OpenRelaySocket;
  onFrame(frame: Buffer): void;
  onPeer?(up: boolean): void;
  onState?(state: RelayLinkState, detail?: string): void;
  random?: () => number;
  /** How long before the relay token expires a fresh one is sent. */
  refreshLeadMs?: number;
  /** With no ping from the relay for this long the link is taken as dead and dialled again. */
  silenceMs?: number;
  /** A clock that only moves forward, for every span the link keeps (monotonic-clock.ts). */
  clock?: () => number;
  /** Hears the computer wake (relay-resume.ts); returns a stop. */
  onResume?: (listener: () => void) => () => void;
  /** Looks whether the computer slept since the last look, and tells `onResume` listeners if so (relay-resume.ts). */
  lookForSleep?: () => void;
}

/** Relay tokens live five minutes; a fresh one goes out with two to spare, or halfway when the relay holds a link for less. */
const REFRESH_LEAD_MS = 2 * 60_000;
const SILENCE_MS = 75_000;

/** The relay's close codes a link acts on, as relay/src/__vectors__/close-codes.json holds them. */
export const RELAY_CLOSE = { session: 4401, plan: 4403, link: 4404, replaced: 4409 } as const;

/**
 * One side of a link through the relay. Reconnects with full-jitter backoff after any drop, honours
 * Retry-After, joins and refreshes with a relay token minted for that moment, and stops for good when
 * the link is removed or another connection of this link replaced it. A token the server mints that
 * no longer lists the link, or a "no such pairing" answer, counts as removed, whatever the relay
 * says. While open it refreshes at least every three minutes on its own clock, and it mints tokens
 * within a budget, so neither when it learns of a removal nor how often it asks the server is up to
 * the relay. With no answer from the server it serves for `LIVE_ANSWER_GRACE_MS` after the last live
 * one, then closes the link and opens it again only on a live answer.
 */
export class RelayLink {
  private readonly opts: RelayLinkOptions;
  private readonly random: () => number;
  private socket: RelaySocket | null = null;
  private current = 0;
  private attempt = 0;
  private stopped = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private liveTimer: ReturnType<typeof setTimeout> | null = null;
  private status: RelayLinkState = 'waiting';
  private openedAt: number | null = null;
  private refreshDue = 0;
  private readonly clock: () => number;
  private readonly budget: TokenBudget;
  private readonly stopResume: (() => void) | null;

  constructor(opts: RelayLinkOptions) {
    this.opts = opts;
    this.random = opts.random ?? Math.random;
    this.clock = opts.clock ?? monotonicNow;
    this.budget = tokenBudget(this.clock);
    this.stopResume = opts.onResume?.(() => this.resumed()) ?? null;
  }

  get state(): RelayLinkState {
    return this.status;
  }

  start(): void {
    if (this.stopped || this.status !== 'waiting' || this.retryTimer) return;
    void this.connect();
  }

  /** Sends one frame; false when the link is not open. */
  send(frame: Uint8Array): boolean {
    this.opts.lookForSleep?.();
    if (this.status !== 'open' || !this.socket) return false;
    this.socket.send(frame);
    return true;
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.stopResume?.();
    this.clearTimers();
    this.socket?.close(1000);
    this.socket = null;
    this.setState('stopped');
  }

  private setState(state: RelayLinkState, detail?: string): void {
    this.status = state;
    this.opts.onState?.(state, detail);
  }

  private clearTimers(): void {
    for (const t of [this.retryTimer, this.refreshTimer, this.silenceTimer, this.liveTimer]) if (t) clearTimeout(t);
    this.retryTimer = this.refreshTimer = this.silenceTimer = this.liveTimer = null;
  }

  private mint(): Promise<RelayGrant | null> {
    this.budget.take();
    return this.opts.getToken();
  }

  private async connect(): Promise<void> {
    this.retryTimer = null;
    const wait = this.budget.waitMs();
    if (wait > 0) {
      this.retryTimer = setTimeout(() => void this.connect(), wait);
      return;
    }
    this.setState('connecting');
    const grant = await this.mint();
    if (this.stopped) return;
    if (grant === null) return this.retryLater({ detail: 'no-token' });
    if (!grant.live) return this.ended({ stop: true, detail: 'link' });
    this.sawLive();
    const id = ++this.current;
    const mine = () => id === this.current && !this.stopped;
    this.socket = this.opts.openSocket(this.opts.url, { authorization: `Bearer ${grant.token}` }, {
      onOpen: () => {
        if (!mine()) return;
        this.openedAt = this.clock();
        this.setState('open');
        this.armSilence();
        this.scheduleRefresh(REFRESH_CEILING_MS);
      },
      onPing: () => {
        if (mine()) this.armSilence();
      },
      onMessage: (data, isBinary) => {
        // A frame that arrives on waking, before the wake is heard, is not served on the old answer.
        this.opts.lookForSleep?.();
        if (!mine()) return;
        if (isBinary) this.opts.onFrame(data);
        else this.onControl(data);
      },
      onRefused: (status, retryAfterSeconds) => {
        if (mine()) this.ended(this.refusedPlan(status, retryAfterSeconds));
      },
      onClose: (code) => {
        if (mine()) this.ended(this.closedPlan(code));
      },
    });
  }

  private refusedPlan(status: number, retryAfterSeconds: number | null): Ending {
    if (status === 401) return { detail: 'session' };
    if (status === 403) return { atCap: true, detail: 'plan' };
    if (status === 404) return { stop: true, detail: 'link' };
    return { retryAfterMs: (retryAfterSeconds ?? 0) * 1000, detail: `refused ${status}` };
  }

  private closedPlan(code: number): Ending {
    if (code === RELAY_CLOSE.session) return { detail: 'session' };
    if (code === RELAY_CLOSE.plan) return { atCap: true, detail: 'plan' };
    if (code === RELAY_CLOSE.link) return { stop: true, detail: 'link' };
    if (code === RELAY_CLOSE.replaced) return { stop: true, detail: 'replaced' };
    return { detail: `closed ${code}` };
  }

  private ended(plan: Ending): void {
    if (this.openedAt !== null && this.clock() - this.openedAt >= STABLE_OPEN_MS) this.attempt = 0;
    this.openedAt = null;
    this.socket = null;
    this.current += 1;
    this.clearTimers();
    if (plan.stop) {
      this.stopped = true;
      this.stopResume?.();
      this.setState('stopped', plan.detail);
      return;
    }
    this.retryLater(plan);
  }

  private retryLater(plan: Ending): void {
    const delay = plan.atCap ? Math.round(this.random() * RECONNECT_CAP_MS) : reconnectDelay(this.attempt, this.random, plan.retryAfterMs);
    this.attempt += 1;
    this.setState('waiting', plan.detail);
    this.retryTimer = setTimeout(() => void this.connect(), delay);
  }

  private armSilence(): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    const socket = this.socket;
    this.silenceTimer = setTimeout(() => socket?.terminate(), this.opts.silenceMs ?? SILENCE_MS);
  }

  private onControl(data: Buffer): void {
    let msg: { type?: unknown; state?: unknown; expiresAt?: unknown; retryAfterMs?: unknown };
    try {
      msg = JSON.parse(data.toString('utf8'));
    } catch {
      return;
    }
    if (msg.type === 'peer') this.opts.onPeer?.(msg.state === 'up');
    else if (msg.type === 'session' && typeof msg.expiresAt === 'number') {
      // The relay's own timestamp, so it is read against the wall clock; the result is held to the refresh bounds.
      const left = msg.expiresAt - Date.now();
      this.scheduleRefresh(Math.max(left - (this.opts.refreshLeadMs ?? REFRESH_LEAD_MS), left / 2));
    } else if (msg.type === 'busy') {
      this.scheduleRefresh(typeof msg.retryAfterMs === 'number' ? msg.retryAfterMs : RECONNECT_CAP_MS);
    }
  }

  /**
   * The computer woke. Its timers did not run while it slept, so the grace since the last live answer
   * says nothing about the time that passed: a link with a socket, open or still joining, is closed and
   * joins again only with a token the server mints now that lists it as live. A link still asking for
   * its token starts the grace when the answer comes.
   */
  private resumed(): void {
    if (this.stopped || this.socket === null) return;
    this.socket?.close(1000);
    this.ended({ detail: 'resumed' });
  }

  /** The link is gone on the server: closed here, and never dialled again. */
  private removed(): void {
    this.socket?.close(1000);
    this.ended({ stop: true, detail: 'link' });
  }

  /** The server said the link is live: it may be served for the grace time from now. */
  private sawLive(): void {
    if (this.liveTimer) clearTimeout(this.liveTimer);
    this.liveTimer = setTimeout(() => {
      this.liveTimer = null;
      this.socket?.close(1000);
      this.ended({ detail: 'no-answer' });
    }, LIVE_ANSWER_GRACE_MS);
  }

  /**
   * Sends a fresh token after `inMs`, kept between the floor and ceiling. One is always pending while
   * the link is open: sending one sets the next at the ceiling. What the relay says may bring a pending
   * one sooner, never later, so it cannot put off the next look at whether the link is still live.
   */
  private scheduleRefresh(inMs: number): void {
    const delay = refreshDelay(inMs);
    if (this.refreshTimer && this.refreshDue <= this.clock() + delay) return;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    const id = this.current;
    const current = () => id === this.current && this.status === 'open';
    this.refreshDue = this.clock() + delay;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      if (!current()) return;
      const wait = this.budget.waitMs();
      if (wait > 0) return this.scheduleRefresh(wait);
      this.scheduleRefresh(REFRESH_CEILING_MS);
      void this.mint().then((grant) => {
        if (!current()) return;
        if (grant === null) return this.scheduleRefresh(REFRESH_FLOOR_MS);
        if (!grant.live) return this.removed();
        this.sawLive();
        this.socket?.send(JSON.stringify({ type: 'refresh', token: grant.token }));
      });
    }, delay);
  }
}

interface Ending {
  detail: string;
  stop?: boolean;
  atCap?: boolean;
  retryAfterMs?: number;
}
