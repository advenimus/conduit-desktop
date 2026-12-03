import { randomUUID } from 'node:crypto';
import { afterEach } from 'vitest';
import { readConfig, type RelayConfig } from '../config.ts';
import { silentLog } from '../log.ts';
import { startRelay, type Relay } from '../server.ts';
import { FakeAppwrite, PROJECT } from './fake-appwrite.ts';

const running: { stop: () => Promise<void> }[] = [];

afterEach(async () => {
  for (const r of running.splice(0).reverse()) await r.stop();
});

/** A relay on a free local port in front of a fake Appwrite, both stopped after the test. */
export async function setUp(overrides: Partial<RelayConfig> = {}) {
  const appwrite = await new FakeAppwrite().start();
  running.push(appwrite);
  const config = {
    ...readConfig({ APPWRITE_ENDPOINT: appwrite.endpoint, APPWRITE_PROJECT_ID: PROJECT, RELAY_PORT: '0', RELAY_HOST: '127.0.0.1' }),
    ...overrides,
  };
  const relay: Relay = await startRelay(config, { log: silentLog });
  let stopped = false;
  const stop = async (spreadMs = 0) => {
    if (stopped) return;
    stopped = true;
    await relay.stop({ spreadMs });
  };
  running.push({ stop: () => stop() });
  return { appwrite, relay, stop, base: `ws://127.0.0.1:${relay.port}/v1/relay`, http: `http://127.0.0.1:${relay.port}/v1/relay` };
}

export function ids() {
  return { user: randomUUID(), host: randomUUID(), link: randomUUID() };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
