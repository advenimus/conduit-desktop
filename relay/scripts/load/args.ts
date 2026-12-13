import { parseArgs } from 'node:util';
import { makeTokenKey, readTokenKey, type TokenKey } from './tokens.ts';

const MIN_FRAME_BYTES = 17;
const MAX_FRAME_BYTES = 65_544;
const PAIRS_PER_WORKER = 250;
const MAX_AUTO_WORKERS = 6;
const MIN_TOKEN_SECONDS = 60;
const MAX_TOKEN_SECONDS = 600;

export interface LoadArgs {
  pairs: number;
  pairsPerUser: number;
  durationMs: number;
  rampPerSec: number;
  hostFps: number;
  hostBytes: number;
  remoteFps: number;
  remoteBytes: number;
  workers: number;
  sampleMs: number;
  churnPctPerMin: number;
  tokenSeconds: number;
  refreshLeadSeconds: number;
  gcProbeSeconds: number;
  port: number;
  /** An already running relay to aim at, instead of starting one. Never has a default. */
  relayUrl: string | null;
  /** Signs the relay tokens; a throwaway one unless given. Never written to the summary. */
  tokenKey: TokenKey;
  out: string | null;
  relayEnv: Record<string, string>;
}

export const USAGE = `node relay/scripts/load.ts [flags]

  --pairs N                 host and phone pairs (2 sockets each)              1000
  --pairs-per-user N        links per signed-in user                           2
  --duration 10m            steady run after the ramp (90s, 10m, 2h)           10m
  --ramp-per-sec N          pairs connected per second                         50
  --host-fps N              frames a second from each host                     10
  --host-bytes N            size of a host frame, header included              1024
  --remote-fps N            frames a second from each phone                    1
  --remote-bytes N          size of a phone frame, header included             64
  --workers N               load processes (default: one per 250 pairs, up to 6)
  --sample 10s              how often a row is printed and saved               10s
  --churn-pct-per-min N     percent of pairs dropped and reconnected a minute  0
  --token-seconds N         life of each relay token (60 to 600)               300
  --refresh-lead-seconds N  how long before expiry clients refresh             120
  --gc-probe-seconds N      relay forces a GC this often to read live heap (0 off)  60
  --port N                  relay port (0: a free one)                         0
  --relay-url URL           aim at a relay that is already running (ws:// or wss://, ending in its base path) and start none
  --token-key KEY           Ed25519 private key (PKCS#8 DER, base64) that signs the tokens; required with --relay-url
  --out DIR                 where samples.jsonl and summary.json go            a new temp folder
  --relay-env KEY=VALUE     set a relay setting (repeatable)
`;

export function parseDuration(text: string): number {
  const m = /^(\d+(?:\.\d+)?)([smh]?)$/.exec(text.trim());
  const ms = m ? Number(m[1]) * ({ '': 1000, s: 1000, m: 60_000, h: 3_600_000 } as const)[m[2] as '' | 's' | 'm' | 'h'] : 0;
  if (!(ms > 0)) throw new Error(`not a duration: "${text}" (use 90s, 10m or 2h)`);
  return ms;
}

function whole(name: string, value: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${name} must be a number from ${min} to ${max}`);
  return n;
}

function relayUrlOf(text: string): string {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`--relay-url must be a ws:// or wss:// address, got "${text}"`);
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') throw new Error('--relay-url must start with ws:// or wss://');
  if (url.username || url.password || url.search || url.hash) throw new Error('--relay-url must not carry credentials, a query or a fragment');
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

export function parseLoadArgs(argv: string[]): LoadArgs {
  const { values } = parseArgs({
    args: argv,
    options: {
      pairs: { type: 'string' },
      'pairs-per-user': { type: 'string' },
      duration: { type: 'string' },
      'ramp-per-sec': { type: 'string' },
      'host-fps': { type: 'string' },
      'host-bytes': { type: 'string' },
      'remote-fps': { type: 'string' },
      'remote-bytes': { type: 'string' },
      workers: { type: 'string' },
      sample: { type: 'string' },
      'churn-pct-per-min': { type: 'string' },
      'token-seconds': { type: 'string' },
      'refresh-lead-seconds': { type: 'string' },
      'gc-probe-seconds': { type: 'string' },
      port: { type: 'string' },
      'relay-url': { type: 'string' },
      'token-key': { type: 'string' },
      out: { type: 'string' },
      'relay-env': { type: 'string', multiple: true },
      help: { type: 'boolean' },
    },
  });
  const pairs = whole('--pairs', values.pairs ?? '1000', 1, 100_000);
  const relayEnv: Record<string, string> = {};
  for (const entry of values['relay-env'] ?? []) {
    const eq = entry.indexOf('=');
    if (eq < 1) throw new Error(`--relay-env wants KEY=VALUE, got "${entry}"`);
    relayEnv[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  const relayUrl = values['relay-url'] === undefined ? null : relayUrlOf(values['relay-url']);
  if (relayUrl) {
    for (const flag of ['relay-env', 'port', 'gc-probe-seconds'] as const) {
      if (values[flag] !== undefined) throw new Error(`--${flag} applies to a relay this script starts, so it cannot be used with --relay-url`);
    }
    if (values['token-key'] === undefined) throw new Error('--token-key is required with --relay-url: the relay under test checks tokens with the matching RELAY_TOKEN_PUBLIC_KEY');
  }
  const tokenKey = values['token-key'] === undefined ? makeTokenKey() : readTokenKey(values['token-key']);
  if (!tokenKey) throw new Error('--token-key must be an Ed25519 private key as PKCS#8 DER in base64');
  const tokenSeconds = whole('--token-seconds', values['token-seconds'] ?? '300', MIN_TOKEN_SECONDS, MAX_TOKEN_SECONDS);
  const refreshLeadSeconds = whole('--refresh-lead-seconds', values['refresh-lead-seconds'] ?? '120', 10, MAX_TOKEN_SECONDS);
  if (tokenSeconds - refreshLeadSeconds < 40) throw new Error('--refresh-lead-seconds must leave at least 40 seconds of the token life');
  return {
    pairs,
    pairsPerUser: whole('--pairs-per-user', values['pairs-per-user'] ?? '2', 1, 1000),
    durationMs: parseDuration(values.duration ?? '10m'),
    rampPerSec: whole('--ramp-per-sec', values['ramp-per-sec'] ?? '50', 1, 10_000),
    hostFps: whole('--host-fps', values['host-fps'] ?? '10', 0, 1000),
    hostBytes: whole('--host-bytes', values['host-bytes'] ?? '1024', MIN_FRAME_BYTES, MAX_FRAME_BYTES),
    remoteFps: whole('--remote-fps', values['remote-fps'] ?? '1', 0, 1000),
    remoteBytes: whole('--remote-bytes', values['remote-bytes'] ?? '64', MIN_FRAME_BYTES, MAX_FRAME_BYTES),
    workers: values.workers ? whole('--workers', values.workers, 1, 32) : Math.min(MAX_AUTO_WORKERS, Math.max(1, Math.ceil(pairs / PAIRS_PER_WORKER))),
    sampleMs: parseDuration(values.sample ?? '10s'),
    churnPctPerMin: whole('--churn-pct-per-min', values['churn-pct-per-min'] ?? '0', 0, 100),
    tokenSeconds,
    refreshLeadSeconds,
    gcProbeSeconds: whole('--gc-probe-seconds', values['gc-probe-seconds'] ?? '60', 0, 3600),
    port: whole('--port', values.port ?? '0', 0, 65_535),
    relayUrl,
    tokenKey,
    out: values.out ?? null,
    relayEnv,
  };
}
