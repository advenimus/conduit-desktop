// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { LinkRecord } from '../host-pairing.js';
import type { LinkStore } from '../link-store.js';
import { createPairingService, pairingMessage, type PairingServiceDeps, type PairingWindowView, type RpcResult } from '../pairing-service.js';
import { Phone } from './phone.js';

const HOST_ID = '0b9e4c52-6f0a-4f43-9d55-1e0c5a0f7c11';
const PAIRING_ID = '6f1c2b8a-3d4e-4f50-9a61-7b8c9d0e1f20';
const SERVER_NOW = Date.parse('2026-12-03T12:00:00.000Z');
const LOCAL_NOW = SERVER_NOW + 90_000;

interface FakeLink {
  hostId: string;
  linkId: string;
  sent: Buffer[];
  started: boolean;
  stopped: boolean;
  /** Whether a send reaches an open socket; a relay drop closes it until the relay is back. */
  open: boolean;
  deliver(frame: Buffer): void;
  state(state: 'open' | 'waiting' | 'stopped', detail?: string): void;
  peer(up: boolean): void;
}

function world(opts: { rpc?: Partial<Record<string, (args: Record<string, unknown>) => RpcResult>>; canKeep?: boolean; account?: string | null; addFails?: boolean; addGate?: Promise<void>; hostIdFails?: boolean; removeFails?: boolean } = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const views: PairingWindowView[] = [];
  const kept: LinkRecord[] = [];
  const removed: string[] = [];
  const relays: FakeLink[] = [];
  const qrTexts: string[] = [];
  const paired: { account: string; relayStopped: boolean }[] = [];
  const clock = { now: LOCAL_NOW };
  const timers: { fn: () => void; at: number }[] = [];
  const wakeListeners = new Set<() => void>();
  const answers: Record<string, (args: Record<string, unknown>) => RpcResult> = {
    pairing_start: () => ({ data: { id: PAIRING_ID, host_id: HOST_ID, expires_at: new Date(SERVER_NOW + 300_000).toISOString(), server_now: new Date(SERVER_NOW).toISOString() }, error: null }),
    pairing_confirm: () => ({ data: { id: PAIRING_ID, status: 'active' }, error: null }),
    pairing_cancel: () => ({ data: { id: PAIRING_ID, status: 'removed' }, error: null }),
    ...opts.rpc,
  };
  const links: LinkStore = {
    canKeep: async () => opts.canKeep ?? true,
    add: async (account, link) => {
      await opts.addGate;
      if (opts.addFails) throw new Error('disk full');
      expect(account).toBe('user-a');
      kept.push(link);
    },
    list: async () => kept,
    remove: async (_account, linkId) => {
      if (opts.removeFails) throw new Error('disk gone');
      removed.push(linkId);
    },
  };
  const deps: PairingServiceDeps = {
    account: () => (opts.account === undefined ? 'user-a' : opts.account),
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      return answers[fn]!(args);
    },
    hostId: async () => {
      if (opts.hostIdFails) throw new Error('EACCES /private/path');
      return HOST_ID;
    },
    hostName: () => 'Studio Mac',
    links,
    openLink: (o) => {
      const link: FakeLink = {
        hostId: o.hostId,
        linkId: o.linkId,
        sent: [],
        started: false,
        stopped: false,
        open: true,
        deliver: (frame) => o.onFrame(frame),
        state: (state, detail) => {
          link.open = state === 'open';
          o.onState(state, detail);
        },
        peer: (up) => o.onPeer?.(up),
      };
      relays.push(link);
      return {
        start: () => void (link.started = true),
        send: (f) => link.open && (link.sent.push(Buffer.from(f)), true),
        stop: () => void (link.stopped = true),
      };
    },
    renderQr: (text) => {
      qrTexts.push(text);
      return '<svg/>';
    },
    now: () => clock.now,
    setTimer: (fn, ms) => {
      const t = { fn, at: clock.now + ms };
      timers.push(t);
      return t;
    },
    clearTimer: (t) => {
      const i = timers.indexOf(t as never);
      if (i >= 0) timers.splice(i, 1);
    },
    onResume: (listener) => {
      wakeListeners.add(listener);
      return () => void wakeListeners.delete(listener);
    },
    emit: (view) => views.push(view),
    onPaired: (account) => paired.push({ account, relayStopped: relays.every((r) => r.stopped) }),
  };
  const service = createPairingService(deps);
  const advance = (ms: number) => {
    clock.now += ms;
    for (const t of [...timers]) {
      if (t.at > clock.now) continue;
      timers.splice(timers.indexOf(t), 1);
      t.fn();
    }
  };
  /** The computer sleeps for `ms`: the wall clock moves on, timers stand still (so each is due `ms` later), then it wakes. */
  const sleep = (ms: number) => {
    clock.now += ms;
    for (const t of timers) t.at += ms;
    for (const listener of [...wakeListeners]) listener();
  };
  return { service, calls, views, kept, removed, relays, qrTexts, clock, advance, sleep, paired, pendingTimers: () => timers.length, wakeListeners: () => wakeListeners.size, last: () => views.at(-1)! };
}

/** Starts pairing and has a phone scan the QR code's text and say hello. */
async function showAndScan(w: ReturnType<typeof world>) {
  const view = await w.service.start();
  const phone = new Phone(w.qrTexts.at(-1)!);
  const relay = w.relays[0];
  relay.deliver(phone.hello());
  const code = phone.reply(relay.sent[0]);
  return { view, phone, relay, code };
}

describe('pairing a phone from the host app', () => {
  it('starts a pending pairing on the server, joins the relay as host on that link, and shows a QR code good until the server says', async () => {
    const w = world();
    const view = await w.service.start();
    expect(w.calls[0]).toEqual({ fn: 'pairing_start', args: { p_host_id: HOST_ID, p_host_name: 'Studio Mac' } });
    expect(w.relays[0]).toMatchObject({ hostId: HOST_ID, linkId: PAIRING_ID });
    expect(view).toEqual({ phase: 'showing', qrSvg: expect.stringContaining('<svg'), expiresAt: LOCAL_NOW + 300_000 });
  });

  it('shows the same code as the phone, then pairs once both confirm: keys kept, server row confirmed, link handed over', async () => {
    const w = world();
    const { phone, relay, code } = await showAndScan(w);
    expect(w.last()).toEqual({ phase: 'comparing', code: `${code.slice(0, 3)} ${code.slice(3)}`, remoteName: "Sam's iPhone", hostConfirmed: false });
    relay.deliver(phone.confirm());
    await w.service.confirm(true);
    await vi.waitFor(() => expect(w.last()).toEqual({ phase: 'paired', remoteName: "Sam's iPhone" }));
    expect(w.kept).toHaveLength(1);
    expect(w.kept[0].phonePublic.equals(phone.key.publicKey)).toBe(true);
    expect(w.calls.map((c) => c.fn)).toEqual(['pairing_start', 'pairing_confirm']);
    expect(w.calls[1].args).toEqual({ p_id: PAIRING_ID, p_remote_name: "Sam's iPhone" });
    expect(phone.read(relay.sent.at(-1)!)).toEqual({ t: 'linked', linkId: PAIRING_ID, linkSecret: w.kept[0].linkSecret });
    expect(relay.stopped).toBe(true);
  });

  it('tells the app a phone was paired only once the link is kept and confirmed and the pairing left the relay', async () => {
    const w = world();
    const { phone, relay } = await showAndScan(w);
    relay.deliver(phone.confirm());
    await w.service.confirm(true);
    await vi.waitFor(() => expect(w.paired).toEqual([{ account: 'user-a', relayStopped: true }]));
    const refused = world({ rpc: { pairing_confirm: () => ({ data: null, error: { code: 'P0001', message: 'expired' } }) } });
    const again = await showAndScan(refused);
    again.relay.deliver(again.phone.confirm());
    await refused.service.confirm(true);
    await vi.waitFor(() => expect(refused.last()).toMatchObject({ phase: 'failed' }));
    expect(refused.paired).toEqual([]);
  });

  it('waits for the phone after the host confirms first', async () => {
    const w = world();
    const { phone, relay } = await showAndScan(w);
    await w.service.confirm(true);
    expect(w.last()).toMatchObject({ phase: 'comparing', hostConfirmed: true });
    relay.deliver(phone.confirm());
    await vi.waitFor(() => expect(w.last().phase).toBe('paired'));
  });

  it('keeps nothing and ends the pairing on the server when the codes differ, and tells the phone', async () => {
    const w = world();
    const { phone, relay } = await showAndScan(w);
    await w.service.confirm(false);
    expect(phone.read(relay.sent.at(-1)!)).toEqual({ t: 'cancel' });
    expect(w.last()).toMatchObject({ phase: 'failed', reason: 'differ' });
    expect(w.kept).toEqual([]);
    expect(w.calls.at(-1)).toEqual({ fn: 'pairing_cancel', args: { p_id: PAIRING_ID } });
    expect(relay.stopped).toBe(true);
  });

  it('ends when the phone cancels', async () => {
    const w = world();
    const { phone, relay } = await showAndScan(w);
    relay.deliver(phone.cancel());
    await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'cancelled-on-phone' }));
    expect(w.calls.at(-1)?.fn).toBe('pairing_cancel');
  });

  it('expires the code on the local clock, measured from the server time, and keeps nothing', async () => {
    const w = world();
    await w.service.start();
    w.advance(299_999);
    expect(w.last().phase).toBe('showing');
    w.advance(2);
    await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'expired' }));
    expect(w.relays[0].stopped).toBe(true);
    expect(w.kept).toEqual([]);
  });

  it('ends with the code expired on a wake from a sleep past its life, though its timer has not run', async () => {
    const w = world();
    await w.service.start();
    w.sleep(300_001);
    await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'expired', message: 'The code expired. Start again for a new one.' }));
    expect(w.relays[0].stopped).toBe(true);
    expect(w.calls.map((c) => c.fn)).toEqual(['pairing_start']);
    expect(w.kept).toEqual([]);
    expect(w.pendingTimers()).toBe(0);
    expect(w.wakeListeners()).toBe(0);
  });

  it('keeps showing the code on a wake within its life, and still ends it on time, not late by the time slept', async () => {
    const w = world();
    await w.service.start();
    w.advance(60_000);
    w.sleep(100_000);
    expect(w.last().phase).toBe('showing');
    w.sleep(40_000);
    expect(w.last().phase).toBe('showing');
    w.advance(100_000);
    expect(w.last().phase).toBe('showing');
    w.advance(1);
    await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'expired' }));
    expect(w.relays[0].stopped).toBe(true);
    expect(w.pendingTimers()).toBe(0);
    expect(w.wakeListeners()).toBe(0);
  });

  it('ends a code being compared on a wake past its life, and tells the phone', async () => {
    const w = world();
    const { phone, relay } = await showAndScan(w);
    w.sleep(300_001);
    await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'expired' }));
    expect(phone.read(relay.sent.at(-1)!)).toEqual({ t: 'cancel' });
    await w.service.confirm(true);
    expect(w.kept).toEqual([]);
  });

  it('keeps no link when the server refuses the confirm because the code expired there, and tells the phone', async () => {
    const w = world({ rpc: { pairing_confirm: () => ({ data: null, error: { code: 'P0001', message: 'the pairing code has expired' } }) } });
    const { phone, relay } = await showAndScan(w);
    relay.deliver(phone.confirm());
    await w.service.confirm(true);
    await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'expired' }));
    expect(w.removed).toEqual([PAIRING_ID]);
    expect(phone.read(relay.sent.at(-1)!)).toEqual({ t: 'cancel' });
  });

  it('does not pair when the keys cannot be kept', async () => {
    const w = world({ addFails: true });
    const { phone, relay } = await showAndScan(w);
    relay.deliver(phone.confirm());
    await w.service.confirm(true);
    await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'save-failed' }));
    expect(w.calls.map((c) => c.fn)).toEqual(['pairing_start', 'pairing_cancel']);
  });

  it('refuses to start where the key store cannot keep the keys, signed out, or on a plan without pairing', async () => {
    const noStore = world({ canKeep: false });
    expect(await noStore.service.start()).toMatchObject({ phase: 'failed', reason: 'key-store' });
    expect(noStore.calls).toEqual([]);
    const signedOut = world({ account: null });
    expect(await signedOut.service.start()).toMatchObject({ phase: 'failed', reason: 'signed-out' });
    const free = world({ rpc: { pairing_start: () => ({ data: null, error: { code: '42501', message: 'Pairing a phone is part of Pro and Team.' } }) } });
    expect(await free.service.start()).toMatchObject({ phase: 'failed', reason: 'plan', message: 'Pairing a phone is part of Pro and Team.' });
    const broken = world({ hostIdFails: true });
    expect(await broken.service.start()).toMatchObject({ phase: 'failed', reason: 'offline' });
    expect(broken.relays).toEqual([]);
    const offline = world({ rpc: { pairing_start: () => ({ data: null, error: { code: 'FETCH', message: 'network' } }) } });
    expect(await offline.service.start()).toMatchObject({ phase: 'failed', reason: 'offline' });
    expect(offline.relays).toEqual([]);
  });

  it('says plainly when the server has no pairing yet, instead of blaming the connection', async () => {
    const early = world({ rpc: { pairing_start: () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.pairing_start in the schema cache' } }) } });
    expect(await early.service.start()).toMatchObject({ phase: 'failed', reason: 'unavailable', message: "Conduit's servers can't pair phones yet. Try again later." });
    expect(early.relays).toEqual([]);
  });

  it('says plainly when no relay serves the link yet: refused as unknown before it ever opened', async () => {
    const w = world();
    await w.service.start();
    w.relays[0].state('stopped', 'link');
    await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'unavailable' }));
  });

  it('stops when the relay removes the link or the plan lapses', async () => {
    for (const [state, detail, reason] of [['stopped', 'link', 'offline'], ['waiting', 'plan', 'plan']] as const) {
      const w = world();
      await w.service.start();
      w.relays[0].state('open');
      w.relays[0].state(state, detail);
      await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason }));
      expect(w.relays[0].stopped).toBe(true);
    }
  });

  it('keeps showing the code through a passing relay drop', async () => {
    const w = world();
    await w.service.start();
    w.relays[0].state('waiting', 'closed 1006');
    expect(w.last().phase).toBe('showing');
  });

  it('cancels at the host: the phone is told, the server row ends, and a new start replaces an old one', async () => {
    const w = world();
    const { phone, relay } = await showAndScan(w);
    await w.service.cancel();
    expect(phone.read(relay.sent.at(-1)!)).toEqual({ t: 'cancel' });
    expect(w.last()).toEqual({ phase: 'idle' });
    expect(w.calls.at(-1)?.fn).toBe('pairing_cancel');
    await w.service.start();
    await w.service.start();
    expect(w.relays[1].stopped).toBe(true);
    expect(w.relays).toHaveLength(3);
  });

  it('runs starts one after another: two at once end with one code showing and the first one ended', async () => {
    let n = 0;
    const w = world({
      rpc: {
        pairing_start: () => ({
          data: { id: `6f1c2b8a-3d4e-4f50-9a61-7b8c9d0e1f2${n++}`, host_id: HOST_ID, expires_at: new Date(SERVER_NOW + 300_000).toISOString(), server_now: new Date(SERVER_NOW).toISOString() },
          error: null,
        }),
      },
    });
    const [first, second] = await Promise.all([w.service.start(), w.service.start()]);
    expect(first.phase).toBe('showing');
    expect(second.phase).toBe('showing');
    expect(w.relays.map((r) => r.stopped)).toEqual([true, false]);
    expect(w.calls.map((c) => c.fn)).toEqual(['pairing_start', 'pairing_cancel', 'pairing_start']);
    expect(w.last().phase).toBe('showing');
  });

  it('is idle before anything starts, says it is starting, and joins the relay once the code shows', async () => {
    const w = world();
    expect(w.service.view()).toEqual({ phase: 'idle' });
    await w.service.start();
    expect(w.views.map((v) => v.phase)).toEqual(['starting', 'showing']);
    expect(w.relays[0].started).toBe(true);
    expect(w.service.view().phase).toBe('showing');
  });

  it('keeps showing the code when a phone without the secret says hello', async () => {
    const w = world();
    await w.service.start();
    const impostor = new Phone(w.qrTexts[0], { secret: Buffer.alloc(32, 1) });
    w.relays[0].deliver(impostor.hello());
    await new Promise((r) => setTimeout(r, 0));
    expect(w.last().phase).toBe('showing');
    expect(w.relays[0].sent).toEqual([]);
    expect(w.calls.map((c) => c.fn)).toEqual(['pairing_start']);
  });

  it('logs only an error code or name when something fails, never the details', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const odd = world({ rpc: { pairing_start: () => ({ data: null, error: null }) } });
      await odd.service.start();
      expect(warn).toHaveBeenLastCalledWith('[pairing] starting a pairing failed', { code: 'bad-answer' });
      const refused = world({ rpc: { pairing_start: () => ({ data: null, error: { code: 'FETCH', message: 'secret detail' } }) } });
      await refused.service.start();
      expect(warn).toHaveBeenLastCalledWith('[pairing] starting a pairing failed', { code: 'FETCH' });
      const thrown = world({ hostIdFails: true });
      await thrown.service.start();
      expect(warn).toHaveBeenLastCalledWith('[pairing] starting a pairing failed', { name: 'Error' });
      const unsaved = world({ addFails: true });
      const { phone, relay } = await showAndScan(unsaved);
      relay.deliver(phone.confirm());
      await unsaved.service.confirm(true);
      await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('[pairing] keeping the link keys failed', { name: 'Error' }));
      const noCancel = world({ rpc: { pairing_cancel: () => ({ data: null, error: { code: '42501', message: 'x' } }) } });
      await showAndScan(noCancel);
      await noCancel.service.confirm(false);
      await vi.waitFor(() => expect(warn).toHaveBeenLastCalledWith('[pairing] ending a pairing on the server failed', { code: '42501' }));
    } finally {
      warn.mockRestore();
    }
  });

  it('treats an error with an answer as an error', async () => {
    const good = { id: PAIRING_ID, host_id: HOST_ID, expires_at: new Date(SERVER_NOW + 300_000).toISOString(), server_now: new Date(SERVER_NOW).toISOString() };
    const w = world({ rpc: { pairing_start: () => ({ data: good, error: { code: 'XX000', message: 'odd' } }) } });
    expect(await w.service.start()).toMatchObject({ phase: 'failed', reason: 'offline' });
    expect(w.relays).toEqual([]);
  });

  it('reads an odd answer to the start as a failure, whatever field is missing', async () => {
    const good = { id: PAIRING_ID, host_id: HOST_ID, expires_at: new Date(SERVER_NOW + 300_000).toISOString(), server_now: new Date(SERVER_NOW).toISOString() };
    for (const missing of ['id', 'expires_at', 'server_now'] as const) {
      const w = world({ rpc: { pairing_start: () => ({ data: { ...good, [missing]: 5 }, error: null }) } });
      expect(await w.service.start(), missing).toMatchObject({ phase: 'failed', reason: 'offline' });
      expect(w.relays).toEqual([]);
    }
    const nothing = world({ rpc: { pairing_start: () => ({ data: null, error: null }) } });
    expect(await nothing.service.start()).toMatchObject({ phase: 'failed', reason: 'offline' });
  });

  it('drops the kept link when the server refuses the confirm for another reason, and tells the phone', async () => {
    const w = world({ rpc: { pairing_confirm: () => ({ data: null, error: { code: 'FETCH', message: 'network' } }) } });
    const { phone, relay } = await showAndScan(w);
    relay.deliver(phone.confirm());
    await w.service.confirm(true);
    await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'offline' }));
    expect(w.removed).toEqual([PAIRING_ID]);
    expect(phone.read(relay.sent.at(-1)!)).toEqual({ t: 'cancel' });
    expect(w.calls.map((c) => c.fn)).toEqual(['pairing_start', 'pairing_confirm']);
  });

  it('ends with a failure, never stuck, when the backend cannot be reached or the kept copy cannot be dropped', async () => {
    const thrown = world({ rpc: { pairing_start: () => { throw new TypeError('fetch failed'); } } });
    expect(await thrown.service.start()).toMatchObject({ phase: 'failed', reason: 'offline' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const w = world({ removeFails: true, rpc: { pairing_confirm: () => { throw new TypeError('fetch failed'); } } });
      const { phone, relay } = await showAndScan(w);
      relay.deliver(phone.confirm());
      await w.service.confirm(true);
      await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'offline' }));
      expect(warn).toHaveBeenCalledWith('[pairing] dropping link keys the server did not confirm failed', { name: 'Error' });
      expect(phone.read(relay.sent.at(-1)!)).toEqual({ t: 'cancel' });
    } finally {
      warn.mockRestore();
    }
  });

  it('tells the phone when the keys could not be kept', async () => {
    const w = world({ addFails: true });
    const { phone, relay } = await showAndScan(w);
    relay.deliver(phone.confirm());
    await w.service.confirm(true);
    await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'save-failed' }));
    expect(phone.read(relay.sent.at(-1)!)).toEqual({ t: 'cancel' });
  });

  it('leaves an expired code to lapse on the server, and ends the others there', async () => {
    const w = world();
    await w.service.start();
    w.advance(300_001);
    await vi.waitFor(() => expect(w.last()).toMatchObject({ reason: 'expired' }));
    expect(w.calls.map((c) => c.fn)).toEqual(['pairing_start']);
    for (const [state, detail] of [['stopped', 'link'], ['waiting', 'plan']] as const) {
      const r = world();
      await r.service.start();
      r.relays[0].state(state, detail);
      await vi.waitFor(() => expect(r.calls.map((c) => c.fn)).toEqual(['pairing_start', 'pairing_cancel']));
    }
  });

  it('once ended, ignores later frames, relay news, timers and cancels', async () => {
    const w = world();
    const { phone, relay } = await showAndScan(w);
    await w.service.confirm(false);
    const seen = w.views.length;
    const calls = w.calls.length;
    relay.deliver(phone.confirm());
    relay.state('stopped', 'link');
    w.advance(400_000);
    await w.service.cancel();
    await w.service.confirm(true);
    expect(w.views).toHaveLength(seen);
    expect(w.calls).toHaveLength(calls);
  });

  it('stops the expiry timer once paired', async () => {
    const w = world();
    const { phone, relay } = await showAndScan(w);
    relay.deliver(phone.confirm());
    await w.service.confirm(true);
    await vi.waitFor(() => expect(w.last().phase).toBe('paired'));
    expect(w.pendingTimers()).toBe(0);
    expect(w.wakeListeners()).toBe(0);
    w.advance(400_000);
    w.sleep(400_000);
    expect(w.last().phase).toBe('paired');
    expect(w.views.filter((v) => v.phase === 'failed')).toEqual([]);
  });

  it('says each failure in plain words', async () => {
    const reasons = ['signed-out', 'key-store', 'plan', 'offline', 'expired', 'differ', 'cancelled-on-phone', 'link-broken', 'save-failed'] as const;
    expect(Object.fromEntries(reasons.map((r) => [r, pairingMessage(r)]))).toEqual({
      'signed-out': 'Sign in to pair a phone.',
      'key-store': "This computer's key store can't keep pairing keys safe, so Conduit can't pair a phone here.",
      plan: 'Pairing a phone is part of Pro and Team.',
      offline: "Couldn't reach Conduit. Check your connection and try again.",
      expired: 'The code expired. Start again for a new one.',
      differ: 'The codes did not match, so nothing was paired.',
      'cancelled-on-phone': 'Pairing was cancelled on the phone.',
      'link-broken': 'The connection to the phone broke. Start again.',
      'save-failed': "Couldn't finish pairing. Start again.",
    });
  });

  it('ignores a confirm when nothing is being compared', async () => {
    const w = world();
    await w.service.confirm(true);
    await w.service.cancel();
    expect(w.calls).toEqual([]);
  });

  it('saves once, even when frames, the timer or the relay fire while the link is being saved', async () => {
    let release: () => void = () => {};
    const w = world({ addGate: new Promise<void>((resolve) => (release = resolve)) });
    const { phone, relay } = await showAndScan(w);
    relay.deliver(phone.confirm());
    const confirming = w.service.confirm(true);
    expect(w.last()).toEqual({ phase: 'saving' });
    relay.deliver(phone.confirm());
    await w.service.confirm(true);
    w.advance(310_000);
    relay.state('waiting', 'plan');
    await w.service.cancel();
    expect(await w.service.start()).toEqual({ phase: 'saving' });
    release();
    await confirming;
    relay.state('open');
    relay.peer(true);
    await vi.waitFor(() => expect(w.last().phase).toBe('paired'));
    expect(w.kept).toHaveLength(1);
    expect(w.calls.map((c) => c.fn)).toEqual(['pairing_start', 'pairing_confirm']);
  });

  it('hands the phone its link once the relay is back, when it dropped between the server confirm and the hand-over', async () => {
    const w = world({
      rpc: {
        pairing_confirm: () => {
          w.relays[0].state('waiting', 'closed 1006');
          w.relays[0].peer(false);
          return { data: { id: PAIRING_ID, status: 'active' }, error: null };
        },
      },
    });
    const { phone, relay } = await showAndScan(w);
    relay.deliver(phone.confirm());
    await w.service.confirm(true);
    const sentBefore = relay.sent.length;
    expect(w.last()).toEqual({ phase: 'saving' });
    relay.state('open');
    expect(w.last()).toEqual({ phase: 'saving' });
    expect(relay.sent).toHaveLength(sentBefore);
    relay.peer(true);
    await vi.waitFor(() => expect(w.last()).toEqual({ phase: 'paired', remoteName: "Sam's iPhone" }));
    expect(relay.sent).toHaveLength(sentBefore + 1);
    expect(phone.read(relay.sent.at(-1)!)).toEqual({ t: 'linked', linkId: PAIRING_ID, linkSecret: w.kept[0].linkSecret });
    expect(w.paired).toHaveLength(1);
    expect(w.pendingTimers()).toBe(0);
  });

  it('ends the pairing on the server and drops its keys when the phone is not back before it stops waiting', async () => {
    const w = world({
      rpc: {
        pairing_confirm: () => {
          w.relays[0].state('waiting', 'closed 1006');
          return { data: { id: PAIRING_ID, status: 'active' }, error: null };
        },
        pairing_remove: () => ({ data: { id: PAIRING_ID, status: 'removed' }, error: null }),
      },
    });
    const { phone, relay } = await showAndScan(w);
    relay.deliver(phone.confirm());
    await w.service.confirm(true);
    const sentBefore = relay.sent.length;
    w.advance(300_000 + 29_000);
    expect(w.last()).toEqual({ phase: 'saving' });
    w.advance(2_000);
    await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'link-broken' }));
    expect(w.calls.map((c) => c.fn)).toEqual(['pairing_start', 'pairing_confirm', 'pairing_remove']);
    expect(w.calls[2].args).toEqual({ p_id: PAIRING_ID, p_device_name: 'Studio Mac' });
    expect(w.removed).toEqual([PAIRING_ID]);
    expect(relay.stopped).toBe(true);
    relay.state('open');
    relay.peer(true);
    expect(relay.sent).toHaveLength(sentBefore);
    expect(w.paired).toEqual([]);
  });

  it('ends an unfinished hand-over on a wake past the phone\'s wait, though its timer has not run', async () => {
    const w = world({
      rpc: {
        pairing_confirm: () => {
          w.relays[0].state('waiting', 'closed 1006');
          return { data: { id: PAIRING_ID, status: 'active' }, error: null };
        },
        pairing_remove: () => ({ data: { id: PAIRING_ID, status: 'removed' }, error: null }),
      },
    });
    const { phone, relay } = await showAndScan(w);
    relay.deliver(phone.confirm());
    await w.service.confirm(true);
    w.sleep(300_000);
    expect(w.last()).toEqual({ phase: 'saving' });
    w.sleep(30_000);
    await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'link-broken' }));
    expect(w.calls.map((c) => c.fn)).toEqual(['pairing_start', 'pairing_confirm', 'pairing_remove']);
    expect(w.removed).toEqual([PAIRING_ID]);
    expect(w.pendingTimers()).toBe(0);
    expect(w.wakeListeners()).toBe(0);
  });

  it('ends an unfinished hand-over when the phone stops waiting, not late by the time slept, after a wake within its wait', async () => {
    const w = world({
      rpc: {
        pairing_confirm: () => {
          w.relays[0].state('waiting', 'closed 1006');
          return { data: { id: PAIRING_ID, status: 'active' }, error: null };
        },
        pairing_remove: () => ({ data: { id: PAIRING_ID, status: 'removed' }, error: null }),
      },
    });
    const { phone, relay } = await showAndScan(w);
    relay.deliver(phone.confirm());
    await w.service.confirm(true);
    w.sleep(100_000);
    w.advance(229_999);
    expect(w.last()).toEqual({ phase: 'saving' });
    w.advance(1);
    await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'link-broken' }));
    expect(w.calls.map((c) => c.fn)).toEqual(['pairing_start', 'pairing_confirm', 'pairing_remove']);
    expect(w.removed).toEqual([PAIRING_ID]);
    expect(w.pendingTimers()).toBe(0);
  });

  it('gives up at once when the relay removes the link during the hand-over, and keeps the keys while the server cannot end it', async () => {
    const w = world({
      rpc: {
        pairing_confirm: () => {
          w.relays[0].state('waiting', 'closed 1006');
          return { data: { id: PAIRING_ID, status: 'active' }, error: null };
        },
        pairing_remove: () => ({ data: null, error: { code: 'unreachable', message: 'offline' } }),
      },
    });
    const { phone, relay } = await showAndScan(w);
    relay.deliver(phone.confirm());
    await w.service.confirm(true);
    relay.state('stopped', 'link');
    await vi.waitFor(() => expect(w.last()).toMatchObject({ phase: 'failed', reason: 'link-broken' }));
    expect(w.calls.map((c) => c.fn)).toContain('pairing_remove');
    expect(w.removed).toEqual([]);
    expect(w.kept).toHaveLength(1);
  });

  it('gives the window no keys or secrets, only the picture, the code and names', async () => {
    const w = world();
    const { phone, relay } = await showAndScan(w);
    relay.deliver(phone.confirm());
    await w.service.confirm(true);
    await vi.waitFor(() => expect(w.last().phase).toBe('paired'));
    const text = JSON.stringify(w.views);
    for (const secret of [w.kept[0].linkSecret, w.kept[0].hostPrivate, phone.offer.secret]) {
      expect(text).not.toContain(secret.toString('hex'));
      expect(text).not.toContain(secret.toString('base64'));
    }
  });
});
