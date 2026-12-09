// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseDuration, parseLoadArgs } from './args.ts';
import { healthUrl } from './relay-target.ts';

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
    expect(() => parseLoadArgs(['--jwt-seconds', '100', '--refresh-lead-seconds', '90'])).toThrow(/--refresh-lead-seconds/);
    expect(() => parseLoadArgs(['--relay-env', 'nonsense'])).toThrow(/--relay-env/);
    expect(() => parseLoadArgs(['--nope'])).toThrow();
  });
});

describe('parseLoadArgs with a relay that is already running', () => {
  it('has no relay address unless one is given', () => {
    const a = parseLoadArgs([]);
    expect(a.relayUrl).toBeNull();
    expect(a.fakeHost).toBe('127.0.0.1');
    expect(a.fakePort).toBe(0);
  });

  it('takes a secure websocket address and the place the stand-in backend listens', () => {
    const a = parseLoadArgs(['--relay-url', 'wss://relay.example.test/v1/relay/', '--fake-listen', '0.0.0.0:9000']);
    expect(a.relayUrl).toBe('wss://relay.example.test/v1/relay');
    expect(a.fakeHost).toBe('0.0.0.0');
    expect(a.fakePort).toBe(9000);
  });

  it('refuses an address that is not a websocket address', () => {
    expect(() => parseLoadArgs(['--relay-url', 'https://relay.example.test/v1/relay'])).toThrow(/--relay-url/);
    expect(() => parseLoadArgs(['--relay-url', 'relay.example.test'])).toThrow(/--relay-url/);
    expect(() => parseLoadArgs(['--relay-url', 'wss://user:pw@relay.example.test/v1/relay'])).toThrow(/--relay-url/);
    expect(() => parseLoadArgs(['--relay-url', 'wss://relay.example.test/v1/relay?x=1'])).toThrow(/--relay-url/);
  });

  it('refuses settings that only apply to a relay the script starts', () => {
    const url = ['--relay-url', 'ws://127.0.0.1:8080/v1/relay'];
    expect(() => parseLoadArgs([...url, '--relay-env', 'RELAY_PING_MS=5000'])).toThrow(/--relay-env/);
    expect(() => parseLoadArgs([...url, '--port', '8080'])).toThrow(/--port/);
    expect(() => parseLoadArgs([...url, '--gc-probe-seconds', '30'])).toThrow(/--gc-probe-seconds/);
  });

  it('keeps the stand-in backend on loopback unless a relay address is given', () => {
    expect(() => parseLoadArgs(['--fake-listen', '0.0.0.0:9000'])).toThrow(/--fake-listen/);
  });

  it('refuses a listen address without a host and port', () => {
    expect(() => parseLoadArgs(['--relay-url', 'ws://x.test/v1/relay', '--fake-listen', '9000'])).toThrow(/--fake-listen/);
    expect(() => parseLoadArgs(['--relay-url', 'ws://x.test/v1/relay', '--fake-listen', 'host:99999'])).toThrow(/--fake-listen/);
  });
});

describe('healthUrl', () => {
  it('answers on the same host and path, over http or https to match the websocket scheme', () => {
    expect(healthUrl('wss://relay.example.test/v1/relay')).toBe('https://relay.example.test/v1/relay/health');
    expect(healthUrl('ws://127.0.0.1:8080/v1/relay')).toBe('http://127.0.0.1:8080/v1/relay/health');
  });
});
