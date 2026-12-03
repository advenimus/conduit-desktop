import { RECONNECT_CAP_MS, reconnectDelay } from './relay-backoff.js';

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
  /** A JWT for the signed-in user, minted anew when `fresh`; null when signed out. */
  getJwt(opts: { fresh: boolean }): Promise<string | null>;
  openSocket: OpenRelaySocket;
  onFrame(frame: Buffer): void;
  onPeer?(up: boolean): void;
  onState?(state: RelayLinkState, detail?: string): void;
  random?: () => number;
  /** How long before the session expires a fresh one is sent. */
  refreshLeadMs?: number;
  /** With no ping from the relay for this long the link is taken as dead and dialled again. */
  silenceMs?: number;
}

const REFRESH_LEAD_MS = 2 * 60_000;
const SILENCE_MS = 75_000;

const CLOSE_SESSION = 4401;
const CLOSE_PLAN = 4403;
const CLOSE_LINK = 4404;
const CLOSE_REPLACED = 4409;

/**
 * One side of a link through the relay. Reconnects with full-jitter backoff after any drop, honours
 * Retry-After, mints a fresh session after the relay refuses one and before the current one expires,
 * and stops for good when the link is removed or another connection of this link replaced it.
 */
export class RelayLink {
  private readonly opts: RelayLinkOptions;
  private readonly random: () => number;
  private socket: RelaySocket | null = null;
  private current = 0;
  private attempt = 0;
  private needFresh = false;
  private stopped = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private status: RelayLinkState = 'waiting';

  constructor(opts: RelayLinkOptions) {
    this.opts = opts;
    this.random = opts.random ?? Math.random;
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
    if (this.status !== 'open' || !this.socket) return false;
    this.socket.send(frame);
    return true;
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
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
    for (const t of [this.retryTimer, this.refreshTimer, this.silenceTimer]) if (t) clearTimeout(t);
    this.retryTimer = this.refreshTimer = this.silenceTimer = null;
  }

  private async connect(): Promise<void> {
    this.retryTimer = null;
    this.setState('connecting');
    const fresh = this.needFresh;
    const jwt = await this.opts.getJwt({ fresh });
    if (this.stopped) return;
    if (jwt === null) return this.retryLater({ detail: 'signed-out' });
    this.needFresh = false;
    const id = ++this.current;
    const mine = () => id === this.current && !this.stopped;
    this.socket = this.opts.openSocket(this.opts.url, { authorization: `Bearer ${jwt}` }, {
      onOpen: () => {
        if (!mine()) return;
        this.attempt = 0;
        this.setState('open');
        this.armSilence();
      },
      onPing: () => {
        if (mine()) this.armSilence();
      },
      onMessage: (data, isBinary) => {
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
    if (status === 401) return { fresh: true, detail: 'session' };
    if (status === 403) return { atCap: true, detail: 'plan' };
    if (status === 404) return { stop: true, detail: 'link' };
    return { retryAfterMs: (retryAfterSeconds ?? 0) * 1000, detail: `refused ${status}` };
  }

  private closedPlan(code: number): Ending {
    if (code === CLOSE_SESSION) return { fresh: true, detail: 'session' };
    if (code === CLOSE_PLAN) return { atCap: true, detail: 'plan' };
    if (code === CLOSE_LINK) return { stop: true, detail: 'link' };
    if (code === CLOSE_REPLACED) return { stop: true, detail: 'replaced' };
    return { detail: `closed ${code}` };
  }

  private ended(plan: Ending): void {
    this.socket = null;
    this.current += 1;
    this.clearTimers();
    if (plan.stop) {
      this.stopped = true;
      this.setState('stopped', plan.detail);
      return;
    }
    if (plan.fresh) this.needFresh = true;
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
      this.scheduleRefresh(msg.expiresAt - (this.opts.refreshLeadMs ?? REFRESH_LEAD_MS) - Date.now());
    } else if (msg.type === 'busy') {
      this.scheduleRefresh(typeof msg.retryAfterMs === 'number' ? msg.retryAfterMs : RECONNECT_CAP_MS);
    }
  }

  private scheduleRefresh(inMs: number): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    const id = this.current;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      void this.opts.getJwt({ fresh: true }).then((jwt) => {
        if (jwt && id === this.current && this.status === 'open') this.socket?.send(JSON.stringify({ type: 'refresh', jwt }));
      });
    }, Math.max(0, inMs));
  }
}

interface Ending {
  detail: string;
  fresh?: boolean;
  stop?: boolean;
  atCap?: boolean;
  retryAfterMs?: number;
}
