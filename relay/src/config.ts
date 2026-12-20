// Everything about where the relay runs comes from the environment: no address is built in.

import type { KeyObject } from 'node:crypto';
import { loopback, parseProxyList, type ProxyList } from './client-address.ts';
import { ed25519PublicKey } from './signed-token.ts';

export interface RelayConfig {
  host: string;
  port: number;
  basePath: string;
  /** Checks the relay tokens hosts and remotes join with. */
  tokenKey: KeyObject;
  /** The longest an open link stays on one token: the expiry it is told is never later than this from the token's arrival. */
  sessionMaxMs: number;
  /** Least time between two refreshes of one link that the relay checks. */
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
  /** Upgrades per client address: a burst, then one per refill interval. */
  upgradeBurst: number;
  upgradeRefillMs: number;
  /** Proxies whose X-Forwarded-For names the client; for any other socket the socket's own address is the client. */
  trustedProxies: ProxyList;
  /** Seconds a busy refusal asks the client to wait. */
  retryAfterSeconds: number;
  shutdownSpreadMs: number;
  /** Event-loop delay (p99) above which health answers 503. */
  unhealthyLagMs: number;
  /** Only for local verification and load tests bound to a loopback address. */
  testDiagnostics: boolean;
  /** Checks lookup credentials; without it no lookup joins. */
  lookupKey: KeyObject | null;
  /** The longest a lookup stays on a link. */
  lookupMaxMs: number;
}

type Env = Record<string, string | undefined>;

function int(env: Env, key: string, fallback: number, min: number, max: number): number {
  const raw = env[key]?.trim();
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${key} must be a whole number from ${min} to ${max}`);
  return value;
}

const MINUTE = 60_000;
const KEY_SHAPE = 'an Ed25519 public key: 32 bytes as base64url';

function tokenSetting(env: Env): KeyObject {
  const raw = env.RELAY_TOKEN_PUBLIC_KEY?.trim();
  if (!raw) throw new Error('RELAY_TOKEN_PUBLIC_KEY is required');
  const key = ed25519PublicKey(raw);
  if (!key) throw new Error(`RELAY_TOKEN_PUBLIC_KEY must be ${KEY_SHAPE}`);
  return key;
}

function proxySetting(env: Env): ProxyList {
  try {
    return parseProxyList(env.RELAY_TRUSTED_PROXIES);
  } catch (err) {
    throw new Error(`RELAY_TRUSTED_PROXIES: ${(err as Error).message}`);
  }
}

function lookupSetting(env: Env): KeyObject | null {
  const raw = env.RELAY_LOOKUP_PUBLIC_KEY?.trim();
  if (!raw) return null;
  const key = ed25519PublicKey(raw);
  if (!key) throw new Error(`RELAY_LOOKUP_PUBLIC_KEY must be ${KEY_SHAPE}`);
  return key;
}

export function readConfig(env: Env): RelayConfig {
  const host = env.RELAY_HOST?.trim() || '0.0.0.0';
  const testDiagnostics = env.RELAY_TEST_DIAGNOSTICS === '1';
  if (testDiagnostics && !loopback(host)) throw new Error('RELAY_TEST_DIAGNOSTICS requires a loopback bind address');
  const basePath = (env.RELAY_BASE_PATH?.trim() || '/v1/relay').replace(/\/+$/, '');
  if (!basePath.startsWith('/')) throw new Error('RELAY_BASE_PATH must start with /');
  const refreshIntervalMs = int(env, 'RELAY_REFRESH_INTERVAL_MS', 10_000, 0, 10 * MINUTE);
  const sessionMaxMs = int(env, 'RELAY_SESSION_MAX_MS', 5 * MINUTE, 1_000, 10 * MINUTE);
  if (sessionMaxMs < 2 * refreshIntervalMs) throw new Error('RELAY_SESSION_MAX_MS must be at least twice RELAY_REFRESH_INTERVAL_MS');
  return {
    host,
    testDiagnostics,
    port: int(env, 'RELAY_PORT', 8080, 0, 65_535),
    basePath,
    tokenKey: tokenSetting(env),
    sessionMaxMs,
    refreshIntervalMs,
    expiryGraceMs: int(env, 'RELAY_EXPIRY_GRACE_MS', 30_000, 0, 10 * MINUTE),
    pingMs: int(env, 'RELAY_PING_MS', 30_000, 100, 10 * MINUTE),
    maxSockets: int(env, 'RELAY_MAX_SOCKETS', 4_000, 1, 1_000_000),
    maxSocketsPerUser: int(env, 'RELAY_MAX_SOCKETS_PER_USER', 40, 2, 10_000),
    backpressureBytes: int(env, 'RELAY_BACKPRESSURE_BYTES', 1024 * 1024, 64 * 1024, 64 * 1024 * 1024),
    stuckReaderMs: int(env, 'RELAY_STUCK_READER_MS', 30_000, 100, 10 * MINUTE),
    handshakeBurst: int(env, 'RELAY_HANDSHAKE_BURST', 5, 1, 1_000),
    handshakeRefillMs: int(env, 'RELAY_HANDSHAKE_REFILL_MS', 10_000, 1, 10 * MINUTE),
    upgradeBurst: int(env, 'RELAY_UPGRADE_BURST', 40, 1, 100_000),
    upgradeRefillMs: int(env, 'RELAY_UPGRADE_REFILL_MS', 1_000, 1, 10 * MINUTE),
    trustedProxies: proxySetting(env),
    retryAfterSeconds: int(env, 'RELAY_RETRY_AFTER_SECONDS', 5, 1, 600),
    shutdownSpreadMs: int(env, 'RELAY_SHUTDOWN_SPREAD_MS', 5_000, 0, 10 * MINUTE),
    unhealthyLagMs: int(env, 'RELAY_UNHEALTHY_LAG_MS', 1_000, 10, MINUTE),
    lookupKey: lookupSetting(env),
    lookupMaxMs: int(env, 'RELAY_LOOKUP_MAX_MS', MINUTE, 100, 10 * MINUTE),
  };
}
