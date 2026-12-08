// Everything about where the relay runs comes from the environment: no address is built in.

import type { KeyObject } from 'node:crypto';
import { lookupKey } from './lookup-credential.ts';

export interface RelayConfig {
  host: string;
  port: number;
  basePath: string;
  appwriteEndpoint: string;
  appwriteProject: string;
  apiFunctionId: string;
  /** Appwrite calls the relay runs at once; the rest wait in a bounded queue. */
  appwriteConcurrency: number;
  appwriteQueue: number;
  appwriteTimeoutMs: number;
  /** How long one user's plan and links answer is reused. */
  accessCacheMs: number;
  /** Asking afresh about link ids a user's kept answer lacks: a burst per user, then one per interval. */
  accessMissRefreshMs: number;
  accessMissBurst: number;
  recheckMs: number;
  /** Least time between two refreshes of one link that the relay checks with the backend. */
  refreshIntervalMs: number;
  expiryGraceMs: number;
  pingMs: number;
  maxSockets: number;
  maxSocketsPerUser: number;
  backpressureBytes: number;
  stuckReaderMs: number;
  /** Handshake starts per link: a burst, then one per refill interval. */
  handshakeBurst: number;
  handshakeRefillMs: number;
  /** Seconds a busy refusal asks the client to wait. */
  retryAfterSeconds: number;
  shutdownSpreadMs: number;
  /** Event-loop delay (p99) above which health answers 503. */
  unhealthyLagMs: number;
  /** Checks lookup credentials; without it no lookup joins. */
  lookupKey: KeyObject | null;
  /** The longest a lookup stays on a link. */
  lookupMaxMs: number;
}

type Env = Record<string, string | undefined>;

function required(env: Env, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(`${key} is required`);
  return value;
}

function int(env: Env, key: string, fallback: number, min: number, max: number): number {
  const raw = env[key]?.trim();
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${key} must be a whole number from ${min} to ${max}`);
  return value;
}

function endpoint(env: Env): string {
  const raw = required(env, 'APPWRITE_ENDPOINT');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('APPWRITE_ENDPOINT must be a URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('APPWRITE_ENDPOINT must be http or https');
  return raw.replace(/\/+$/, '');
}

const MINUTE = 60_000;

function lookupSetting(env: Env): KeyObject | null {
  const raw = env.RELAY_LOOKUP_PUBLIC_KEY?.trim();
  if (!raw) return null;
  const key = lookupKey(raw);
  if (!key) throw new Error('RELAY_LOOKUP_PUBLIC_KEY must be an Ed25519 public key: 32 bytes as base64url');
  return key;
}

export function readConfig(env: Env): RelayConfig {
  const basePath = (env.RELAY_BASE_PATH?.trim() || '/v1/relay').replace(/\/+$/, '');
  if (!basePath.startsWith('/')) throw new Error('RELAY_BASE_PATH must start with /');
  return {
    host: env.RELAY_HOST?.trim() || '0.0.0.0',
    port: int(env, 'RELAY_PORT', 8080, 0, 65_535),
    basePath,
    appwriteEndpoint: endpoint(env),
    appwriteProject: required(env, 'APPWRITE_PROJECT_ID'),
    apiFunctionId: env.APPWRITE_API_FUNCTION_ID?.trim() || 'api',
    appwriteConcurrency: int(env, 'RELAY_APPWRITE_CONCURRENCY', 8, 1, 64),
    appwriteQueue: int(env, 'RELAY_APPWRITE_QUEUE', 512, 0, 100_000),
    appwriteTimeoutMs: int(env, 'RELAY_APPWRITE_TIMEOUT_MS', 5_000, 100, MINUTE),
    accessCacheMs: int(env, 'RELAY_ACCESS_CACHE_MS', MINUTE, 0, 60 * MINUTE),
    accessMissRefreshMs: int(env, 'RELAY_ACCESS_MISS_REFRESH_MS', 5_000, 0, MINUTE),
    accessMissBurst: int(env, 'RELAY_ACCESS_MISS_BURST', 3, 1, 100),
    recheckMs: int(env, 'RELAY_RECHECK_MS', 5 * MINUTE, 1_000, 60 * MINUTE),
    refreshIntervalMs: int(env, 'RELAY_REFRESH_INTERVAL_MS', 10_000, 0, 10 * MINUTE),
    expiryGraceMs: int(env, 'RELAY_EXPIRY_GRACE_MS', 30_000, 0, 10 * MINUTE),
    pingMs: int(env, 'RELAY_PING_MS', 30_000, 100, 10 * MINUTE),
    maxSockets: int(env, 'RELAY_MAX_SOCKETS', 4_000, 1, 1_000_000),
    maxSocketsPerUser: int(env, 'RELAY_MAX_SOCKETS_PER_USER', 40, 2, 10_000),
    backpressureBytes: int(env, 'RELAY_BACKPRESSURE_BYTES', 1024 * 1024, 64 * 1024, 64 * 1024 * 1024),
    stuckReaderMs: int(env, 'RELAY_STUCK_READER_MS', 30_000, 100, 10 * MINUTE),
    handshakeBurst: int(env, 'RELAY_HANDSHAKE_BURST', 5, 1, 1_000),
    handshakeRefillMs: int(env, 'RELAY_HANDSHAKE_REFILL_MS', 10_000, 1, 10 * MINUTE),
    retryAfterSeconds: int(env, 'RELAY_RETRY_AFTER_SECONDS', 5, 1, 600),
    shutdownSpreadMs: int(env, 'RELAY_SHUTDOWN_SPREAD_MS', 5_000, 0, 10 * MINUTE),
    unhealthyLagMs: int(env, 'RELAY_UNHEALTHY_LAG_MS', 1_000, 10, MINUTE),
    lookupKey: lookupSetting(env),
    lookupMaxMs: int(env, 'RELAY_LOOKUP_MAX_MS', MINUTE, 100, 10 * MINUTE),
  };
}
