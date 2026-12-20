import { describe, expect, it } from 'vitest';
import { isLinkFailure } from '../team-upload-failure.js';

describe('isLinkFailure', () => {
  it('reads the error object ConduitDb gives when the server cannot be reached', () => {
    expect(isLinkFailure({ message: 'fetch failed', code: 'NETWORK', details: null, hint: null })).toBe(true);
    expect(isLinkFailure({ message: 'aborted', code: 'ABORT', details: null, hint: null })).toBe(true);
  });

  it('treats an answer from the server as a refusal, not a lost link', () => {
    expect(isLinkFailure({ message: 'not allowed to edit this vault', code: '42501' })).toBe(false);
    expect(isLinkFailure({ message: 'api call failed (HTTP 500)', code: 'XX000' })).toBe(false);
    expect(isLinkFailure({ message: 'network policy says no', code: 'PGRST301' })).toBe(false);
  });

  it('reads thrown errors by their message', () => {
    for (const m of ['Network down', 'fetch failed', 'request timeout', 'connect ECONNREFUSED', 'getaddrinfo ENOTFOUND x', 'read ECONNRESET']) {
      expect(isLinkFailure(new Error(m))).toBe(true);
    }
    expect(isLinkFailure(new Error('SQLITE_CONSTRAINT'))).toBe(false);
  });

  it('is false for anything else', () => {
    for (const v of [null, undefined, 'fetch failed', 42, {}, { code: 7 }]) expect(isLinkFailure(v)).toBe(false);
  });
});
