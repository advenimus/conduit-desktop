// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';

interface Relay { url: string; close(): Promise<void> }
interface Remote { send(bytes: Uint8Array): void; nextFrame(opts?: { timeoutMs?: number }): Promise<Uint8Array>; close(): Promise<void> }

const { startStandInRelay } = (await import('../verify/lib/pairing-relay.mjs' as string)) as {
  startStandInRelay(): Promise<Relay>;
};
const { connectStandInRemote } = (await import('../verify/lib/pairing-remote.mjs' as string)) as {
  connectStandInRemote(relayUrl: string, opts: { account: string; host: string; role?: 'remote' | 'host' }): Promise<Remote>;
};

interface Scenario { id: string; needsBackend?: boolean; pending?: string }
const { loadSuites } = (await import('../verify/run.mjs' as string)) as {
  loadSuites(): Promise<Array<{ id: string; optIn?: boolean; scenarios: Scenario[] }>>;
};

describe('the pairing suite', () => {
  it('runs the stand-in link without the backend and lists every pairing check still to build as pending', async () => {
    const suite = (await loadSuites()).find((s) => s.id === 'pairing');
    expect(suite?.optIn).toBeUndefined();
    const scenarios = suite?.scenarios ?? [];
    expect(scenarios.filter((sc) => !sc.pending).map((sc) => [sc.id, sc.needsBackend])).toEqual([['stand-in-link', false]]);
    expect(scenarios.filter((sc) => sc.pending).map((sc) => sc.id)).toEqual([
      'relay-needs-a-session',
      'relay-rechecks-an-expired-session',
      'host-reconnects-after-a-drop',
      'pair-the-stand-in-remote',
      'qr-code-expires',
      'replayed-frame-refused',
      'paired-phone-takes-no-device-slot',
      'remove-from-the-host',
      'remove-from-another-device',
      'read-a-chat-and-send',
      'start-a-chat-with-mode-and-reach',
      'no-hand-takeover',
      'approve-from-the-remote',
      'first-answer-wins',
      'reveal-goes-to-the-agent',
      'rewind-from-the-remote',
      'host-needs-unlock-after-restart',
      'host-off-shows-last-seen',
      'push-says-nothing-about-the-work',
      'free-plan-cannot-pair',
      'lapsed-plan-stops-and-resumes',
      'scheduled-chats-from-the-remote',
    ]);
    expect(scenarios.filter((sc) => sc.pending).every((sc) => sc.pending!.startsWith('needs '))).toBe(true);
  });
});

const opened:Array<{ close(): Promise<void> }> = [];
afterEach(async () => {
  for (const o of opened.splice(0).reverse()) await o.close();
});
async function track<T extends { close(): Promise<void> }>(p: Promise<T>): Promise<T> {
  const v = await p;
  opened.push(v);
  return v;
}

describe('the stand-in relay', () => {
  it('passes a frame unchanged from a remote to the host of the same account and link, and back', async () => {
    const relay = await track(startStandInRelay());
    const host = await track(connectStandInRemote(relay.url, { account: 'acct-1', host: 'host-1', role: 'host' }));
    const remote = await track(connectStandInRemote(relay.url, { account: 'acct-1', host: 'host-1' }));
    const out = Uint8Array.from([0, 255, 1, 128, 7]);
    remote.send(out);
    expect(Array.from(await host.nextFrame())).toEqual([0, 255, 1, 128, 7]);
    host.send(Uint8Array.from([9, 8]));
    expect(Array.from(await remote.nextFrame())).toEqual([9, 8]);
  });

  it('never passes a frame to another account, another host of the same account, or another remote', async () => {
    const relay = await track(startStandInRelay());
    const host = await track(connectStandInRemote(relay.url, { account: 'acct-1', host: 'host-1', role: 'host' }));
    const otherHost = await track(connectStandInRemote(relay.url, { account: 'acct-1', host: 'host-2', role: 'host' }));
    const stranger = await track(connectStandInRemote(relay.url, { account: 'acct-2', host: 'host-1' }));
    const remote = await track(connectStandInRemote(relay.url, { account: 'acct-1', host: 'host-1' }));
    const secondRemote = await track(connectStandInRemote(relay.url, { account: 'acct-1', host: 'host-1' }));
    stranger.send(Uint8Array.from([1]));
    remote.send(Uint8Array.from([2]));
    expect(Array.from(await host.nextFrame())).toEqual([2]);
    host.send(Uint8Array.from([3]));
    expect(Array.from(await remote.nextFrame())).toEqual([3]);
    expect(Array.from(await secondRemote.nextFrame())).toEqual([3]);
    await expect(stranger.nextFrame({ timeoutMs: 200 })).rejects.toThrow('no frame within 200 ms');
    await expect(otherHost.nextFrame({ timeoutMs: 200 })).rejects.toThrow('no frame within 200 ms');
    await expect(host.nextFrame({ timeoutMs: 200 })).rejects.toThrow('no frame within 200 ms');
  });

  it('refuses a link that does not name its account, host and role', async () => {
    const relay = await track(startStandInRelay());
    await expect(connectStandInRemote(relay.url, { account: '', host: 'host-1' })).rejects.toThrow('the relay refused the link (Unexpected server response: 400)');
    await expect(
      connectStandInRemote(relay.url, { account: 'acct-1', host: 'host-1', role: 'admin' as 'host' }),
    ).rejects.toThrow('the relay refused the link (Unexpected server response: 400)');
  });
});
