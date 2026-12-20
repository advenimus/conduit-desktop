// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { RelayLink, type RelayLinkState } from '../../../electron/services/relay/relay-link.ts';
import { mintFrom } from './desktop-tokens.ts';
import { openRelaySocket } from '../../../electron/services/relay/relay-socket.ts';
import { readConfig } from '../config.ts';
import { silentLog } from '../log.ts';
import { startRelay, type Relay } from '../server.ts';
import { ids, sleep } from './relay-fixture.ts';
import { Issuer } from './token-issuer.ts';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function until(probe: () => boolean, timeoutMs = 5_000) {
  const started = Date.now();
  while (!probe()) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out');
    await sleep(10);
  }
}

describe("the desktop's relay link against the real relay", () => {
  it('comes back by itself after the relay restarts, and frames flow again', async () => {
    const issuer = new Issuer();
    const config = readConfig({ RELAY_TOKEN_PUBLIC_KEY: issuer.publicKey, RELAY_PORT: '0', RELAY_HOST: '127.0.0.1' });
    let relay: Relay = await startRelay(config, { log: silentLog });
    const port = relay.port;
    cleanups.push(() => relay.stop({ spreadMs: 0 }));
    const { user, host, link } = ids();
    issuer.user(user, { links: [{ id: link, host_id: host }] });

    const sides = (['host', 'remote'] as const).map((role) => {
      const frames: Buffer[] = [];
      const states: RelayLinkState[] = [];
      const relayLink = new RelayLink({
        url: `ws://127.0.0.1:${port}/v1/relay/link?host=${host}&link=${link}&role=${role}`,
        getToken: () => mintFrom(issuer, user)(link),
        openSocket: openRelaySocket,
        onFrame: (f) => void frames.push(f),
        onState: (s) => void states.push(s),
        random: () => 0.1,
      });
      cleanups.push(() => relayLink.stop());
      relayLink.start();
      return { relayLink, frames, states };
    });
    const [h, r] = sides as [(typeof sides)[0], (typeof sides)[0]];
    await until(() => h.relayLink.state === 'open' && r.relayLink.state === 'open' && relay.stats().links === 1);
    expect(r.relayLink.send(Uint8Array.from([3, 1]))).toBe(true);
    await until(() => h.frames.length === 1);

    await relay.stop({ spreadMs: 0 });
    await until(() => h.relayLink.state !== 'open' && r.relayLink.state !== 'open');
    relay = await startRelay({ ...config, port }, { log: silentLog });

    await until(() => h.relayLink.state === 'open' && r.relayLink.state === 'open' && relay.stats().sockets === 2);
    expect(h.relayLink.send(Uint8Array.from([3, 2]))).toBe(true);
    await until(() => r.frames.length === 1);
    expect([...r.frames[0]!]).toEqual([3, 2]);
    expect(h.states).toContain('waiting');
  });
});
