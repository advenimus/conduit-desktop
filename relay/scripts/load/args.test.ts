import { describe, expect, it } from 'vitest';
import { parseDuration, parseLoadArgs } from './args.ts';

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
