// @vitest-environment node
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseDuration, parseLoadArgs } from './args.ts';
import { healthUrl } from './relay-target.ts';

const keyOf = (type: 'ed25519' | 'rsa') =>
  (type === 'rsa' ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync('ed25519')).privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
const TOKEN_KEY = keyOf('ed25519');

describe('parseDuration', () => {
  it('reads seconds, minutes and hours', () => {
    expect(parseDuration('90s')).toBe(90_000);
    expect(parseDuration('10m')).toBe(600_000);
    expect(parseDuration('2h')).toBe(7_200_000);
    expect(parseDuration('45')).toBe(45_000);
  });

  it('refuses text that is not a duration', () => {
    expect(() => parseDuration('soon')).toThrow(/duration/);
    expect(() => parseDuration('0m')).toThrow(/duration/);
    expect(() => parseDuration('-5s')).toThrow(/duration/);
  });
});

describe('parseLoadArgs', () => {
  it('starts from the defaults the 084 spike used', () => {
    const a = parseLoadArgs([]);
    expect(a).toMatchObject({ pairs: 1000, pairsPerUser: 2, hostFps: 10, hostBytes: 1024, remoteFps: 1, remoteBytes: 64, durationMs: 600_000 });
  });

  it('takes flags and picks a worker count from the pairs', () => {
    const a = parseLoadArgs(['--pairs', '500', '--duration', '2h', '--host-fps', '5', '--relay-env', 'RELAY_PING_MS=5000']);
    expect(a.pairs).toBe(500);
    expect(a.durationMs).toBe(7_200_000);
    expect(a.hostFps).toBe(5);
    expect(a.workers).toBe(2);
    expect(a.relayEnv).toEqual({ RELAY_PING_MS: '5000' });
  });

  it('refuses values that cannot run', () => {
    expect(() => parseLoadArgs(['--pairs', '0'])).toThrow(/--pairs/);
    expect(() => parseLoadArgs(['--host-bytes', '4'])).toThrow(/--host-bytes/);
    expect(() => parseLoadArgs(['--host-bytes', '70000'])).toThrow(/--host-bytes/);
    expect(() => parseLoadArgs(['--token-seconds', '100', '--refresh-lead-seconds', '90'])).toThrow(/--refresh-lead-seconds/);
    expect(() => parseLoadArgs(['--token-seconds', '30'])).toThrow(/--token-seconds/);
    expect(() => parseLoadArgs(['--token-seconds', '601'])).toThrow(/--token-seconds/);
    expect(() => parseLoadArgs(['--fake-listen', '127.0.0.1:0'])).toThrow();
    expect(() => parseLoadArgs(['--relay-env', 'nonsense'])).toThrow(/--relay-env/);
    expect(() => parseLoadArgs(['--nope'])).toThrow();
  });
});

describe('parseLoadArgs with a relay that is already running', () => {
  it('has no relay address unless one is given', () => {
    const a = parseLoadArgs([]);
    expect(a.relayUrl).toBeNull();
    expect(a.tokenSeconds).toBe(300);
    expect(a.refreshLeadSeconds).toBe(120);
  });

  it('makes a throwaway token key when none is given', () => {
    expect(parseLoadArgs([]).tokenKey.publicKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('reads the token key it is given and tells the relay its public half', () => {
    const a = parseLoadArgs(['--token-key', TOKEN_KEY]);
    const b = parseLoadArgs(['--token-key', TOKEN_KEY]);
    expect(a.tokenKey.publicKey).toBe(b.tokenKey.publicKey);
    expect(a.tokenKey.publicKey).not.toBe(parseLoadArgs([]).tokenKey.publicKey);
  });

  it('refuses a token key that is not an Ed25519 private key', () => {
    expect(() => parseLoadArgs(['--token-key', 'not a key'])).toThrow(/--token-key/);
    expect(() => parseLoadArgs(['--token-key', keyOf('rsa')])).toThrow(/--token-key/);
  });

  it('takes a secure websocket address with the token key', () => {
    const a = parseLoadArgs(['--relay-url', 'wss://relay.example.test/v1/relay/', '--token-key', TOKEN_KEY]);
    expect(a.relayUrl).toBe('wss://relay.example.test/v1/relay');
  });

  it('needs the token key, because the relay under test must check the same one', () => {
    expect(() => parseLoadArgs(['--relay-url', 'wss://relay.example.test/v1/relay'])).toThrow(/--token-key/);
  });

  it('refuses an address that is not a websocket address', () => {
    expect(() => parseLoadArgs(['--relay-url', 'https://relay.example.test/v1/relay', '--token-key', TOKEN_KEY])).toThrow(/--relay-url/);
    expect(() => parseLoadArgs(['--relay-url', 'relay.example.test', '--token-key', TOKEN_KEY])).toThrow(/--relay-url/);
    expect(() => parseLoadArgs(['--relay-url', 'wss://user:pw@relay.example.test/v1/relay', '--token-key', TOKEN_KEY])).toThrow(/--relay-url/);
    expect(() => parseLoadArgs(['--relay-url', 'wss://relay.example.test/v1/relay?x=1', '--token-key', TOKEN_KEY])).toThrow(/--relay-url/);
  });

  it('refuses settings that only apply to a relay the script starts', () => {
    const url = ['--relay-url', 'ws://127.0.0.1:8080/v1/relay', '--token-key', TOKEN_KEY];
    expect(() => parseLoadArgs([...url, '--relay-env', 'RELAY_PING_MS=5000'])).toThrow(/--relay-env/);
    expect(() => parseLoadArgs([...url, '--port', '8080'])).toThrow(/--port/);
    expect(() => parseLoadArgs([...url, '--gc-probe-seconds', '30'])).toThrow(/--gc-probe-seconds/);
  });
});

describe('healthUrl', () => {
  it('answers on the same host and path, over http or https to match the websocket scheme', () => {
    expect(healthUrl('wss://relay.example.test/v1/relay')).toBe('https://relay.example.test/v1/relay/health');
    expect(healthUrl('ws://127.0.0.1:8080/v1/relay')).toBe('http://127.0.0.1:8080/v1/relay/health');
  });
});
