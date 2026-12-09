import { fork, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const RELAY_MAIN = fileURLToPath(new URL('../../src/main.ts', import.meta.url));
const PROBE = fileURLToPath(new URL('./memory-probe.ts', import.meta.url));
const START_TIMEOUT_MS = 15_000;

export interface MemoryReading {
  rss: number;
  heapUsed: number;
  heapTotal: number;
  external: number;
  arrayBuffers: number;
  heapAfterGc: number | null;
  cpuMs: number;
  handles: number;
}

export interface RelayHealth {
  status: string;
  sockets: number;
  links: number;
  backendCallsActive: number;
  backendCallsWaiting: number;
  rssMiB: number;
  eventLoopP99Ms: number;
}

export interface RelayProcess {
  port: number;
  base: string;
  /** Null for a relay this script did not start. */
  pid: number | null;
  memory(): MemoryReading | null;
  logCounts(): Record<string, number>;
  health(): Promise<RelayHealth | null>;
  stop(): Promise<number | null>;
}

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** Runs the relay as its own Node process, as it runs in its container, with a probe that reports its memory. */
export async function startRelayProcess(env: Record<string, string>, port: number, gcProbeSeconds: number): Promise<RelayProcess> {
  const listenPort = port || (await freePort());
  const child: ChildProcess = fork(RELAY_MAIN, [], {
    silent: true,
    execArgv: ['--disable-warning=ExperimentalWarning', '--expose-gc', '--import', PROBE],
    env: { ...process.env, ...env, RELAY_HOST: '127.0.0.1', RELAY_PORT: String(listenPort), LOAD_GC_PROBE_SECONDS: String(gcProbeSeconds) },
  });
  let latest: MemoryReading | null = null;
  const counts: Record<string, number> = {};
  let exited = false;
  const exit = new Promise<number | null>((resolve) =>
    child.once('exit', (code) => {
      exited = true;
      resolve(code);
    }),
  );
  child.on('message', (m) => {
    const msg = m as { type: string } & MemoryReading;
    if (msg.type === 'memory') latest = msg;
  });
  let tail = '';
  child.stdout!.on('data', (chunk: Buffer) => {
    tail += chunk.toString();
    const lines = tail.split('\n');
    tail = lines.pop() ?? '';
    for (const line of lines) {
      try {
        const e = JSON.parse(line) as { event: string; code?: number };
        const key = e.code === undefined ? e.event : `${e.event}:${e.code}`;
        counts[key] = (counts[key] ?? 0) + 1;
      } catch {
        counts['unparsed-output'] = (counts['unparsed-output'] ?? 0) + 1;
      }
    }
  });
  child.stderr!.on('data', () => {
    counts['stderr-output'] = (counts['stderr-output'] ?? 0) + 1;
  });

  const base = `ws://127.0.0.1:${listenPort}/v1/relay`;
  const healthUrl = `http://127.0.0.1:${listenPort}/v1/relay/health`;
  const health = async (): Promise<RelayHealth | null> => {
    try {
      const res = await fetch(healthUrl, { signal: AbortSignal.timeout(3000) });
      return (await res.json()) as RelayHealth;
    } catch {
      return null;
    }
  };
  const started = Date.now();
  while ((await health()) === null) {
    if (exited || Date.now() - started > START_TIMEOUT_MS) {
      child.kill('SIGKILL');
      throw new Error('the relay did not start (check the APPWRITE and RELAY settings)');
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return {
    port: listenPort,
    base,
    pid: child.pid!,
    memory: () => latest,
    logCounts: () => ({ ...counts }),
    health,
    async stop() {
      if (exited) return exit;
      child.kill('SIGTERM');
      const killer = setTimeout(() => child.kill('SIGKILL'), 15_000);
      const code = await exit;
      clearTimeout(killer);
      return code;
    },
  };
}
