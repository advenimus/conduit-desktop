import { describe, it, expect } from 'vitest';
import { isHelperCurrent } from '../engines/helper-stamp.js';

const EXPECTED = 'openssl3.4.8-ffmpeg9.1-freerdp3.34.2-r2';

describe('isHelperCurrent', () => {
  it('is current when the bundle stamp matches', () => {
    expect(isHelperCurrent(EXPECTED, EXPECTED)).toBe(true);
  });

  it('is stale when the bundle stamp differs', () => {
    expect(isHelperCurrent('openssl3.4.1-ffmpeg7.1-freerdp3.15.0-r1', EXPECTED)).toBe(false);
  });

  it('is stale when the bundle has no stamp', () => {
    expect(isHelperCurrent(null, EXPECTED)).toBe(false);
  });

  it('falls back to the existence check when the expected stamp is unavailable', () => {
    expect(isHelperCurrent(null, null)).toBe(true);
    expect(isHelperCurrent('anything', null)).toBe(true);
  });
});
