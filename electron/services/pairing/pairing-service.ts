/**
 * Pairing a phone from this computer, end to end: a pending pairing on the server for the signed-in
 * account, the host's side of the relay link on it, the QR code, the short code, and once the user
 * confirmed on both sides before the code lapsed, the link kept sealed here and confirmed on the
 * server, in that order. The window only ever gets the picture, the code and the names.
 */

import { HostPairing, type LinkRecord, type PairingEnd } from './host-pairing.js';
import type { LinkStore } from './link-store.js';
import { formatCode } from './pairing-protocol.js';

export type RpcResult = { data: unknown; error: { code: string; message: string } | null };

export type PairingFailure = 'signed-out' | 'key-store' | 'plan' | 'unavailable' | 'offline' | 'expired' | 'differ' | 'cancelled-on-phone' | 'link-broken' | 'save-failed';

export type PairingWindowView =
  | { readonly phase: 'idle' }
  | { readonly phase: 'starting' }
  | { readonly phase: 'showing'; readonly qrSvg: string; readonly expiresAt: number }
  | { readonly phase: 'comparing'; readonly code: string; readonly remoteName: string | null; readonly hostConfirmed: boolean }
  | { readonly phase: 'saving' }
  | { readonly phase: 'paired'; readonly remoteName: string | null }
  | { readonly phase: 'failed'; readonly reason: PairingFailure; readonly message: string };

export interface HostLinkHandle {
  start(): void;
  send(frame: Uint8Array): boolean;
  stop(): void;
}

export interface PairingServiceDeps {
  account(): string | null;
  rpc(fn: string, args: Record<string, unknown>): Promise<RpcResult>;
  hostId(): Promise<string>;
  hostName(): string;
  links: LinkStore;
  openLink(opts: {
    hostId: string;
    linkId: string;
    onFrame(frame: Buffer): void;
    onState(state: 'connecting' | 'open' | 'waiting' | 'stopped', detail?: string): void;
    /** The phone joined or left the link, as the relay says. */
    onPeer?(up: boolean): void;
  }): HostLinkHandle;
  renderQr(text: string): string;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** Hears the computer wake (relay-resume.ts); returns a stop. */
  onResume(listener: () => void): () => void;
  emit(view: PairingWindowView): void;
  /** A phone was paired to `account`: its link is kept and the pairing's own relay link is closed. */
  onPaired?(account: string): void;
}

export interface PairingService {
  start(): Promise<PairingWindowView>;
  confirm(match: boolean): Promise<void>;
  cancel(): Promise<void>;
  view(): PairingWindowView;
}

/** What the window says for each failure. A function, so each text is read when it is shown. */
export function pairingMessage(reason: PairingFailure): string {
  switch (reason) {
    case 'signed-out':
      return 'Sign in to pair a phone.';
    case 'key-store':
      return "This computer's key store can't keep pairing keys safe, so Conduit can't pair a phone here.";
    case 'plan':
      return 'Pairing a phone is part of Pro and Team.';
    case 'unavailable':
      return "Conduit's servers can't pair phones yet. Try again later.";
    case 'offline':
      return "Couldn't reach Conduit. Check your connection and try again.";
    case 'expired':
      return 'The code expired. Start again for a new one.';
    case 'differ':
      return 'The codes did not match, so nothing was paired.';
    case 'cancelled-on-phone':
      return 'Pairing was cancelled on the phone.';
    case 'link-broken':
      return 'The connection to the phone broke. Start again.';
    case 'save-failed':
      return "Couldn't finish pairing. Start again.";
  }
}

function failureOf(end: PairingEnd): PairingFailure {
  if (end === 'cancelled-here') return 'differ';
  if (end === 'failed') return 'save-failed';
  return end;
}

interface Run {
  readonly id: string;
  readonly account: string;
  readonly machine: HostPairing;
  readonly link: HostLinkHandle;
  /** The code's expiry timer, set again on each wake for the wall time left. */
  timer: unknown;
  readonly stopWake: () => void;
  /** When the code lapses, on the local clock. */
  readonly expiresAt: number;
  done: boolean;
  /** From both confirms until the link is kept and confirmed: the server's answer decides, nothing else moves it. */
  saving: boolean;
  /** The phone is on the link now, as far as the relay last said (a frame from it says so too). */
  peerUp: boolean;
  /** The relay took this link at least once. */
  opened: boolean;
  /** Once the server confirmed: the one `linked` frame, kept until the phone is on the link to take it. */
  handOver: { readonly frame: Buffer; readonly link: LinkRecord; readonly deadline: unknown } | null;
}

/**
 * How long past the code's expiry a phone that confirmed still waits for `linked` (its pairing's
 * own time limit; the phone app uses the same). Past it the phone kept nothing.
 */
export const PHONE_WAIT_GRACE_MS = 30_000;

const settled = (r: Run): boolean => r.done || r.saving;

/** When a phone that confirmed stops waiting for `linked`, on the local clock. */
const handOverEnd = (r: Run): number => r.expiresAt + PHONE_WAIT_GRACE_MS;

const failed = (reason: PairingFailure): PairingWindowView => ({ phase: 'failed', reason, message: pairingMessage(reason) });

export function createPairingService(deps: PairingServiceDeps): PairingService {
  let current: PairingWindowView = { phase: 'idle' };
  let run: Run | null = null;
  /** Starts run one at a time: a second one waits, then ends the first. */
  let queue: Promise<unknown> = Promise.resolve();

  /** A backend call that never throws: a failure to reach the backend comes back as an error like any other. */
  async function call(fn: string, args: Record<string, unknown>): Promise<RpcResult> {
    try {
      return await deps.rpc(fn, args);
    } catch (err) {
      return { data: null, error: { code: 'unreachable', message: err instanceof Error ? err.name : 'Error' } };
    }
  }

  const show = (view: PairingWindowView): PairingWindowView => {
    current = view;
    deps.emit(view);
    return view;
  };

  async function cancelOnServer(id: string): Promise<void> {
    const { error } = await call('pairing_cancel', { p_id: id });
    if (error) console.warn('[pairing] ending a pairing on the server failed', { code: error.code });
  }

  /** Ends `r` for good: no more frames, no timer, and the pending row ended unless it expired or paired. */
  async function close(r: Run, outcome: PairingWindowView, endOnServer: boolean): Promise<void> {
    if (r.done) return;
    r.done = true;
    deps.clearTimer(r.timer);
    r.stopWake();
    if (r.handOver) deps.clearTimer(r.handOver.deadline);
    r.handOver = null;
    r.link.stop();
    if (run === r) run = null;
    show(outcome);
    if (endOnServer) await cancelOnServer(r.id);
  }

  function send(r: Run, frames: readonly Buffer[]): void {
    for (const f of frames) r.link.send(f);
  }

  async function react(r: Run): Promise<void> {
    const v = r.machine.view;
    if (v.phase === 'comparing') {
      show({ phase: 'comparing', code: formatCode(v.code), remoteName: v.remoteName, hostConfirmed: v.hostConfirmed });
    } else if (v.phase === 'linking') {
      await keep(r, v.link);
    } else if (v.phase === 'ended') {
      const reason = failureOf(v.reason);
      await close(r, failed(reason), reason !== 'expired');
    }
  }

  /** The link is kept here first, then confirmed on the server; a refusal there drops the kept copy. */
  async function keep(r: Run, link: LinkRecord): Promise<void> {
    r.saving = true;
    show({ phase: 'saving' });
    try {
      await deps.links.add(r.account, link);
    } catch (err) {
      console.warn('[pairing] keeping the link keys failed', { name: err instanceof Error ? err.name : 'Error' });
      send(r, r.machine.end('failed'));
      return close(r, failed('save-failed'), true);
    }
    const { error } = await call('pairing_confirm', { p_id: r.id, p_remote_name: link.remoteName });
    if (error) {
      await deps.links.remove(r.account, link.linkId).catch((err: unknown) => {
        console.warn('[pairing] dropping link keys the server did not confirm failed', { name: err instanceof Error ? err.name : 'Error' });
      });
      send(r, r.machine.end(error.code === 'P0001' ? 'expired' : 'failed'));
      return close(r, failed(error.code === 'P0001' ? 'expired' : 'offline'), false);
    }
    // The phone keeps the link only on `linked`, and the relay drops a frame with nobody on the other
    // side: it goes out only while the phone is on the link, else waits for it until the phone stops waiting.
    r.handOver = { frame: r.machine.finishLink(), link, deadline: handOverTimer(r) };
    await handOver(r);
  }

  /** Hands the phone its `linked` frame if it is on the link now; the pairing is done once it went out. */
  async function handOver(r: Run): Promise<void> {
    const h = r.handOver;
    if (r.done || h === null || !r.peerUp || !r.link.send(h.frame)) return;
    console.info('[pairing] a phone was paired');
    await close(r, { phase: 'paired', remoteName: h.link.remoteName }, false);
    deps.onPaired?.(r.account);
  }

  /**
   * The phone was not back on the link before it stopped waiting, or the link is gone: it kept nothing,
   * so the pairing ends on the server and its keys go here. While the server cannot be reached the keys
   * stay, so the phone stays listed here (and removable) as it does on the server.
   */
  async function giveUp(r: Run): Promise<void> {
    const h = r.handOver;
    if (r.done || h === null) return;
    r.handOver = null;
    deps.clearTimer(h.deadline);
    console.warn('[pairing] the phone was not on the link to finish pairing; the pairing ends');
    const { error } = await call('pairing_remove', { p_id: r.id, p_device_name: deps.hostName() });
    if (error) {
      console.warn('[pairing] ending an unfinished pairing on the server failed; it stays listed', { code: error.code });
    } else {
      await deps.links.remove(r.account, h.link.linkId).catch((err: unknown) => {
        console.warn('[pairing] dropping the keys of an unfinished pairing failed', { name: err instanceof Error ? err.name : 'Error' });
      });
    }
    await close(r, failed('link-broken'), false);
  }

  function expire(r: Run): void {
    if (settled(r)) return;
    send(r, r.machine.end('expired'));
    void react(r);
  }

  /** Runs `expire` on the first moment past the code's life, counted from now on the local clock. */
  function expiryTimer(r: Run): unknown {
    return deps.setTimer(() => expire(r), Math.max(0, r.expiresAt - deps.now()) + 1);
  }

  /** Runs `giveUp` once the phone stopped waiting, counted from now on the local clock. */
  function handOverTimer(r: Run): unknown {
    return deps.setTimer(() => void giveUp(r), Math.max(0, handOverEnd(r) - deps.now()));
  }

  /**
   * Timers do not run while the computer sleeps, but the code's life and the phone's wait are wall
   * time: on a wake, one that ran out meanwhile ends now, and one still running is timed again from
   * the time left, so it ends on time rather than late by the time slept.
   */
  function woke(r: Run): void {
    if (r.done) return;
    const now = deps.now();
    const h = r.handOver;
    if (h) {
      if (now >= handOverEnd(r)) {
        void giveUp(r);
      } else {
        deps.clearTimer(h.deadline);
        r.handOver = { ...h, deadline: handOverTimer(r) };
      }
    } else if (now > r.expiresAt) {
      expire(r);
    } else {
      deps.clearTimer(r.timer);
      r.timer = expiryTimer(r);
    }
  }

  async function stopCurrent(): Promise<void> {
    const r = run;
    if (!r || r.saving) return;
    send(r, r.machine.end('cancelled-here'));
    await close(r, { phase: 'idle' }, true);
  }

  async function begin(account: string): Promise<PairingWindowView> {
    if (!(await deps.links.canKeep())) return show(failed('key-store'));
    const hostId = await deps.hostId();
    const { data, error } = await call('pairing_start', { p_host_id: hostId, p_host_name: deps.hostName() });
    const started = (data ?? {}) as { id?: unknown; expires_at?: unknown; server_now?: unknown };
    if (error || typeof started.id !== 'string' || typeof started.expires_at !== 'string' || typeof started.server_now !== 'string') {
      if (error?.code === '42501') return show(failed('plan'));
      // The server answers an RPC it does not have with PGRST202: one from before pairing.
      if (error?.code === 'PGRST202') return show(failed('unavailable'));
      console.warn('[pairing] starting a pairing failed', { code: error?.code ?? 'bad-answer' });
      return show(failed('offline'));
    }
    const lifetime = Date.parse(started.expires_at) - Date.parse(started.server_now);
    const expiresAt = deps.now() + lifetime;
    const machine = new HostPairing({ pairingId: started.id, hostId, hostName: deps.hostName(), expiresAt, now: deps.now });
    const holder: { run: Run | null } = { run: null };
    const link = deps.openLink({
      hostId,
      linkId: started.id,
      onFrame: (frame) => {
        const r = holder.run;
        if (r) r.peerUp = true;
        if (!r || settled(r)) return;
        send(r, r.machine.receive(frame));
        void react(r);
      },
      onPeer: (up) => {
        const r = holder.run;
        if (!r) return;
        r.peerUp = up;
        if (up) void handOver(r);
      },
      onState: (state, detail) => {
        const r = holder.run;
        if (!r) return;
        if (state === 'open') r.opened = true;
        else r.peerUp = false;
        if (r.handOver && state === 'stopped') void giveUp(r);
        if (settled(r)) return;
        // A new link the relay never took is refused as unknown only where no relay serves the path yet.
        if (state === 'stopped') void close(r, failed(detail === 'link' && !r.opened ? 'unavailable' : 'offline'), true);
        else if (state === 'waiting' && detail === 'plan') void close(r, failed('plan'), true);
      },
    });
    const stopWake = deps.onResume(() => {
      if (holder.run) woke(holder.run);
    });
    const r: Run = { id: started.id, account, machine, link, timer: null, stopWake, expiresAt, done: false, saving: false, peerUp: false, opened: false, handOver: null };
    r.timer = expiryTimer(r);
    holder.run = r;
    run = r;
    link.start();
    return show({ phase: 'showing', qrSvg: deps.renderQr(machine.qr), expiresAt });
  }

  return {
    view: () => current,
    start() {
      const next = queue.then(async () => {
        if (run?.saving) return current;
        await stopCurrent();
        const account = deps.account();
        if (account === null) return show(failed('signed-out'));
        show({ phase: 'starting' });
        try {
          return await begin(account);
        } catch (err) {
          console.warn('[pairing] starting a pairing failed', { name: err instanceof Error ? err.name : 'Error' });
          return show(failed('offline'));
        }
      });
      queue = next.catch(() => undefined);
      return next;
    },
    async confirm(match) {
      const r = run;
      if (!r || settled(r)) return;
      send(r, r.machine.confirmOnHost(match));
      await react(r);
    },
    async cancel() {
      await stopCurrent();
    },
  };
}
