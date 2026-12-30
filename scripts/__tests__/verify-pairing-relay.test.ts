// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { readConfig } from '../../relay/src/config.ts';
import { silentLog } from '../../relay/src/log.ts';
import { startRelay } from '../../relay/src/server.ts';
import { Issuer } from '../../relay/src/__tests__/token-issuer.ts';
import { HostPairing } from '../../electron/services/pairing/host-pairing.ts';
import { generateKeyPair, type KeyPair } from '../../electron/services/pairing/noise.ts';
import { HostLink } from '../../electron/services/remote/host-link.ts';
import type { RemoteChats } from '../../electron/services/remote/remote-chats.ts';

interface Target { token?: string; host: string; link: string; role?: 'remote' | 'host' }
interface Remote {
  send(bytes: Uint8Array): void;
  refresh(token: string): void;
  nextFrame(opts?: { timeoutMs?: number }): Promise<Uint8Array>;
  controls(): Record<string, unknown>[];
  closedWith(): { code: number } | null;
  whenClosed(): Promise<{ code: number }>;
  close(): Promise<void>;
}

interface StandInPhone {
  hostName: string | null;
  remote: Remote;
  hello(): Promise<string>;
  confirm(): void;
  nextMessage(): Promise<{ t: string; linkId?: string; linkSecret?: Buffer } | null>;
  close(): Promise<void>;
}
interface KeptLink { host: string; link: string; hostPublic: Buffer; linkSecret: Buffer; key: KeyPair }
interface LinkSessionClient {
  request(t: string, args?: Record<string, unknown>, opts?: { id?: string; timeoutMs?: number }): Promise<Record<string, unknown>>;
  push(match: (m: Record<string, unknown>) => boolean): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}
const { connectStandInRemote, openLinkSession, relayAnswer, scanAndJoin } = (await import('../verify/lib/pairing-remote.mjs' as string)) as {
  connectStandInRemote(relayUrl: string, target: Target): Promise<Remote>;
  openLinkSession(relayUrl: string, opts: { token: string; kept: KeptLink }): Promise<LinkSessionClient>;
  relayAnswer(relayUrl: string, target: Target): Promise<number | 'open'>;
  scanAndJoin(relayUrl: string, opts: { token: string; qr: string; name?: string }): Promise<StandInPhone>;
};

interface Scenario { id: string; needsBackend?: boolean; pending?: string }
const { loadSuites } = (await import('../verify/run.mjs' as string)) as {
  loadSuites(): Promise<Array<{ id: string; optIn?: boolean; scenarios: Scenario[] }>>;
};

describe('the pairing suite', () => {
  it("runs the relay's checks against the local backend, with no pairing check left pending", async () => {
    const suite = (await loadSuites()).find((s) => s.id === 'pairing');
    expect(suite?.optIn).toBeUndefined();
    const scenarios = suite?.scenarios ?? [];
    expect(scenarios.filter((sc) => !sc.pending).map((sc) => [sc.id, sc.needsBackend])).toEqual([
      ['stand-in-link', true],
      ['relay-needs-a-relay-token', true],
      ['relay-needs-fresh-tokens', true],
      ['pair-the-stand-in-remote', true],
      ['pair-two-computers-at-once', true],
      ['qr-code-expires', true],
      ['replayed-frame-refused', true],
      ['paired-phone-takes-no-device-slot', true],
      ['host-reconnects-after-a-drop', true],
      ['read-a-chat-and-send', true],
      ['start-a-chat-with-mode-and-reach', true],
      ['pick-model-effort-mode-and-reach', true],
      ['chat-actions-from-the-remote', true],
      ['waiting-messages-on-the-phone', true],
      ['older-phone-hears-no-list', true],
      ['phone-chat-named-after-first-message', true],
      ['no-hand-takeover', true],
      ['remove-from-the-host', true],
      ['remove-from-another-device', true],
      ['approve-from-the-remote', true],
      ['first-answer-wins', true],
      ['reveal-goes-to-the-agent', true],
      ['always-ask-needs-pairing-again', true],
      ['rewind-from-the-remote', true],
      ['session-pictures-only-of-the-chat', true],
      ['scheduled-chats-from-the-remote', true],
      ['full-auto-lock-from-the-remote', true],
      ['host-needs-unlock-after-restart', true],
      ['host-off-shows-last-seen', true],
      ['free-plan-cannot-pair', true],
      ['lapsed-plan-stops-and-resumes', true],
      ['notification-lookup-beside-the-app', true],
      ['host-pushes-through-the-server', true],
    ]);
    expect(scenarios.filter((sc) => sc.pending)).toEqual([]);
  });
});

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function relayWithUser() {
  const issuer = new Issuer();
  const config = readConfig({ RELAY_TOKEN_PUBLIC_KEY: issuer.publicKey, RELAY_PORT: '0', RELAY_HOST: '127.0.0.1' });
  const relay = await startRelay({ ...config, refreshIntervalMs: 0 }, { log: silentLog });
  cleanups.push(() => relay.stop({ spreadMs: 0 }));
  const user = randomUUID();
  const host = randomUUID();
  const link = randomUUID();
  issuer.user(user, { links: [{ id: link, host_id: host }] });
  return { issuer, user, url: `ws://127.0.0.1:${relay.port}/v1/relay`, target: { token: issuer.token(user, link), host, link } };
}

async function track(p: Promise<Remote>): Promise<Remote> {
  const r = await p;
  cleanups.push(() => r.close());
  return r;
}

describe('the stand-in remote on the relay', () => {
  it('passes frames unchanged between the host and the remote of one link', async () => {
    const { url, target } = await relayWithUser();
    const host = await track(connectStandInRemote(url, { ...target, role: 'host' }));
    const remote = await track(connectStandInRemote(url, target));
    remote.send(Uint8Array.from([3, 255, 1, 128, 7]));
    expect(Array.from(await host.nextFrame())).toEqual([3, 255, 1, 128, 7]);
    host.send(Uint8Array.from([3, 8]));
    expect(Array.from(await remote.nextFrame())).toEqual([3, 8]);
    expect(remote.controls().map((c) => c.type)).toContain('peer');
    await expect(host.nextFrame({ timeoutMs: 100 })).rejects.toThrow('no frame within 100 ms');
  });

  it("reports the relay's refusal status, and 'open' when it lets the link in", async () => {
    const { issuer, user, url, target } = await relayWithUser();
    expect(await relayAnswer(url, { host: target.host, link: target.link })).toBe(401);
    const other = randomUUID();
    expect(await relayAnswer(url, { ...target, link: other })).toBe(401);
    expect(await relayAnswer(url, { ...target, link: other, token: issuer.token(user, other) })).toBe(404);
    expect(await relayAnswer(url, target)).toBe('open');
  });

  it('sends a fresh relay token over the link and reports how the relay closed it', async () => {
    const { issuer, user, url, target } = await relayWithUser();
    const remote = await track(connectStandInRemote(url, target));
    remote.refresh(issuer.token(user, target.link, { lifetimeSeconds: 120 }));
    await new Promise<void>((resolve) => {
      const tick = () => (remote.controls().filter((c) => c.type === 'session').length === 2 ? resolve() : setTimeout(tick, 10));
      tick();
    });
    expect(remote.closedWith()).toBeNull();
    remote.refresh('not.a.token');
    expect((await remote.whenClosed()).code).toBe(4401);
    expect(remote.closedWith()?.code).toBe(4401);
  });
});

describe('the stand-in phone pairing through the relay', () => {
  it("speaks the app's pairing handshake: both sides show the same code and the phone gets its link", async () => {
    const { url, target } = await relayWithUser();
    const machine = new HostPairing({ pairingId: target.link, hostId: target.host, hostName: 'Studio Mac', expiresAt: Date.now() + 300_000, now: Date.now });
    const host = await track(connectStandInRemote(url, { ...target, role: 'host' }));
    const phone = await scanAndJoin(url, { token: target.token, qr: machine.qr });
    cleanups.push(() => phone.close());
    const hello = phone.hello();
    for (const frame of machine.receive(await host.nextFrame())) host.send(frame);
    const code = await hello;
    const view = machine.view;
    expect(view.phase === 'comparing' && view.code).toBe(code);
    expect(phone.hostName).toBe('Studio Mac');
    phone.confirm();
    machine.receive(await host.nextFrame());
    machine.confirmOnHost(true);
    host.send(machine.finishLink());
    const linked = await phone.nextMessage();
    expect(linked?.t).toBe('linked');
    expect(linked?.linkId).toBe(target.link);
  });
});

describe('the stand-in phone on its chat link', () => {
  it("opens a session on the app's chat link once the host is up, and gets answers and pushes", async () => {
    const { url, target } = await relayWithUser();
    const hostKey = generateKeyPair();
    const phoneKey = generateKeyPair();
    const linkSecret = Buffer.alloc(32, 7);
    const chats = { list: async () => ({ chats: [], needsYou: [] }) } as unknown as RemoteChats;
    const relayHost = await track(connectStandInRemote(url, { ...target, role: 'host' }));
    const host = new HostLink(
      { linkId: target.link, hostId: target.host, hostPrivate: hostKey.privateKey, hostPublic: hostKey.publicKey, phonePublic: phoneKey.publicKey, linkSecret, remoteName: 'Stand-in', pairedAt: 0, approvalKey: null },
      { chats, send: (frames) => frames.forEach((f) => relayHost.send(f)), log: () => {}, signedIn: () => true, planAllows: async () => true, now: Date.now },
    );
    let pumping = true;
    cleanups.push(async () => void (pumping = false));
    void (async () => {
      while (pumping) {
        const frame = await relayHost.nextFrame({ timeoutMs: 60_000 }).catch(() => null);
        if (frame) await host.receive(frame);
      }
    })();
    const session = await openLinkSession(url, { token: target.token, kept: { host: target.host, link: target.link, hostPublic: hostKey.publicKey, linkSecret, key: phoneKey } });
    cleanups.push(() => session.close());
    expect(await session.request('chats.list', undefined, { id: 'one' })).toEqual({ v: 1, re: 'one', ok: true, result: { chats: [], needsYou: [] } });
    host.changed();
    expect(await session.push((m) => m.t === 'chats.changed')).toEqual({ v: 1, t: 'chats.changed' });
  });
});
