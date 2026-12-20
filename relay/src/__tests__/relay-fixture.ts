import { randomUUID } from 'node:crypto';
import { afterEach } from 'vitest';
import { readConfig, type RelayConfig } from '../config.ts';
import { silentLog } from '../log.ts';
import { startRelay, type Relay } from '../server.ts';
import { Issuer } from './token-issuer.ts';

const running: { stop: () => Promise<void> }[] = [];

afterEach(async () => {
  for (const r of running.splice(0).reverse()) await r.stop();
});

/** A relay on a free local port that takes the tokens of a test issuer, stopped after the test. */
export async function setUp(overrides: Partial<RelayConfig> = {}, log = silentLog) {
  const issuer = new Issuer();
  const config = {
    ...readConfig({ RELAY_TOKEN_PUBLIC_KEY: issuer.publicKey, RELAY_PORT: '0', RELAY_HOST: '127.0.0.1' }),
    ...overrides,
  };
  const relay: Relay = await startRelay(config, { log });
  let stopped = false;
  const stop = async (spreadMs = 0) => {
    if (stopped) return;
    stopped = true;
    await relay.stop({ spreadMs });
  };
  running.push({ stop: () => stop() });
  return { issuer, relay, stop, base: `ws://127.0.0.1:${relay.port}/v1/relay`, http: `http://127.0.0.1:${relay.port}/v1/relay` };
}

export function ids() {
  return { user: randomUUID(), host: randomUUID(), link: randomUUID() };
}

/** A user with one link, and a token for it. */
export function oneLink(issuer: Issuer) {
  const l = ids();
  issuer.user(l.user, { links: [{ id: l.link, host_id: l.host }] });
  return { ...l, token: issuer.token(l.user, l.link) };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
