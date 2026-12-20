// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DEV_APP_VERSION_ENV, devAppVersionOverride } from '../app-sync-dev-version.js';
import { MemoryLogger } from './host-fakes.js';

describe('dev app version override', () => {
  it('is off when unset or empty, without a warning', () => {
    const logger = new MemoryLogger();
    for (const env of [{}, { [DEV_APP_VERSION_ENV]: '' }, { [DEV_APP_VERSION_ENV]: '  ' }]) {
      expect(devAppVersionOverride(false, env, logger)).toBeNull();
    }
    expect(logger.unprefixed()).toEqual([]);
  });

  it('returns a plain x.y.z version for an unpackaged build, and says so loudly', () => {
    const logger = new MemoryLogger();
    expect(devAppVersionOverride(false, { [DEV_APP_VERSION_ENV]: ' 0.0.1 ' }, logger)).toBe('0.0.1');
    expect(logger.messages('warn').length).toBe(1);
  });

  it('is ignored with a warning in a packaged build', () => {
    const logger = new MemoryLogger();
    expect(devAppVersionOverride(true, { [DEV_APP_VERSION_ENV]: '0.0.1' }, logger)).toBeNull();
    expect(logger.messages('warn').some((m) => m.includes('packaged'))).toBe(true);
  });

  it('ignores anything that is not x.y.z with a warning', () => {
    for (const raw of ['1', '1.2', '1.2.3.4', 'v1.2.3', '1.2.3-beta.1', '1.2.x', '-1.0.0']) {
      const logger = new MemoryLogger();
      expect(devAppVersionOverride(false, { [DEV_APP_VERSION_ENV]: raw }, logger)).toBeNull();
      expect(logger.messages('warn').some((m) => m.includes('x.y.z'))).toBe(true);
    }
  });
});
