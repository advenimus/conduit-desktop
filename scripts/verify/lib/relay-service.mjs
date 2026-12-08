// The real relay service (relay/) for the pairing suite, as a Node process on this computer that
// checks sessions against the local Appwrite. Each scenario starts its own, so a scenario can set
// short timers, and stops it when it ends.

import { createPrivateKey, createPublicKey } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { freePort, REPO } from './run-context.mjs';
import { startBackground, stopProcessGroup, tailFile } from './proc.mjs';
import { stackEnv } from './appwrite-stack.mjs';

const MAIN = path.join(REPO, 'relay', 'src', 'main.ts');
const HEALTH_TIMEOUT_MS = 15_000;

async function healthy(httpBase) {
  try {
    return (await fetch(`${httpBase}/health`, { signal: AbortSignal.timeout(1_000) })).ok;
  } catch {
    return false;
  }
}

/**
 * Starts the relay on a free loopback port, or on `env.RELAY_PORT` to bring a stopped one back at
 * its address. `env` adds relay settings (RELAY_RECHECK_MS and the like, see docs/RELAY.md). Returns { url, http, port, logFile, stop }; `url` is the ws base the
 * link path hangs off (`${url}/link?...`).
 */
/** The relay's half of the local stack's lookup signing key, so notification lookups can join. */
function lookupPublicKey(stack) {
  if (!stack.CONDUIT_LOOKUP_SIGNING_KEY) return {};
  const key = createPrivateKey({ key: Buffer.from(stack.CONDUIT_LOOKUP_SIGNING_KEY, 'base64'), format: 'der', type: 'pkcs8' });
  return { RELAY_LOOKUP_PUBLIC_KEY: createPublicKey(key).export({ format: 'jwk' }).x };
}

export async function startRelayService(run, env = {}) {
  const stack = stackEnv();
  const port = env.RELAY_PORT ? Number(env.RELAY_PORT) : await freePort();
  const logFile = path.join(run.logsDir, `relay-${port}.log`);
  const child = startBackground(process.execPath, ['--disable-warning=ExperimentalWarning', MAIN], {
    cwd: path.join(REPO, 'relay'),
    env: {
      PATH: process.env.PATH,
      APPWRITE_ENDPOINT: stack.APPWRITE_ENDPOINT,
      APPWRITE_PROJECT_ID: stack.APPWRITE_PROJECT_ID,
      RELAY_HOST: '127.0.0.1',
      RELAY_PORT: String(port),
      ...lookupPublicKey(stack),
      ...env,
    },
    logFile,
  });
  const httpBase = `http://127.0.0.1:${port}/v1/relay`;
  const stop = async () => stopProcessGroup(child);
  const stopAtRunEnd = run.onCleanup(`stop relay :${port}`, stop);
  const until = Date.now() + HEALTH_TIMEOUT_MS;
  while (!(await healthy(httpBase))) {
    if (child.exitCode !== null || Date.now() > until) {
      await stopAtRunEnd();
      throw new Error(`the relay did not come up on :${port}\n${fs.existsSync(logFile) ? tailFile(logFile) : ''}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { url: `ws://127.0.0.1:${port}/v1/relay`, http: httpBase, port, logFile, pid: child.pid, stop: stopAtRunEnd };
}
