// The real relay service (relay/) for the pairing suite, as a Node process on this computer that
// checks the relay tokens the local Appwrite signs. Each scenario starts its own, so a scenario can
// set short timers, and stops it when it ends.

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
 * its address. `env` adds relay settings (RELAY_SESSION_MAX_MS and the like, see docs/RELAY.md). Returns { url, http, port, logFile, stop }; `url` is the ws base the
 * link path hangs off (`${url}/link?...`).
 */
/** The public half of one of the local stack's signing keys, as the relay's setting reads it. */
function publicHalf(signingKey) {
  const key = createPrivateKey({ key: Buffer.from(signingKey, 'base64'), format: 'der', type: 'pkcs8' });
  return createPublicKey(key).export({ format: 'jwk' }).x;
}

export async function startRelayService(run, env = {}) {
  const stack = stackEnv();
  const port = env.RELAY_PORT ? Number(env.RELAY_PORT) : await freePort();
  const logFile = path.join(run.logsDir, `relay-${port}.log`);
  const child = startBackground(process.execPath, ['--disable-warning=ExperimentalWarning', MAIN], {
    cwd: path.join(REPO, 'relay'),
    env: {
      PATH: process.env.PATH,
      RELAY_TOKEN_PUBLIC_KEY: publicHalf(stack.CONDUIT_RELAY_SIGNING_KEY),
      RELAY_HOST: '127.0.0.1',
      RELAY_TEST_DIAGNOSTICS: '1',
      RELAY_PORT: String(port),
      ...(stack.CONDUIT_LOOKUP_SIGNING_KEY ? { RELAY_LOOKUP_PUBLIC_KEY: publicHalf(stack.CONDUIT_LOOKUP_SIGNING_KEY) } : {}),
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
