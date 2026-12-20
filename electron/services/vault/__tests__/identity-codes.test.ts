// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { deviceAuthCode, identityFingerprint, sameCode } from '../identity-codes.js';
import { generateIdentityKeyPair } from '../team-crypto.js';

describe('the safety number of an identity key', () => {
  it('is 20 Crockford letters in groups of four, the same for the same key', () => {
    const { publicDer } = generateIdentityKeyPair();
    const fp = identityFingerprint(publicDer);
    expect(fp).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}( [0-9A-HJKMNP-TV-Z]{4}){4}$/);
    expect(identityFingerprint(Buffer.from(publicDer))).toBe(fp);
  });

  it('differs for another key', () => {
    expect(identityFingerprint(generateIdentityKeyPair().publicDer)).not.toBe(identityFingerprint(generateIdentityKeyPair().publicDer));
  });

  it('matches a fixed vector', () => {
    expect(identityFingerprint(Buffer.from('abc'))).toBe('EAX5 DW2P ZTP2 CSF6 57GH');
  });
});

describe('the device authorization code', () => {
  it('is 12 letters in groups of four, bound to the request id and the key', () => {
    const code = deviceAuthCode('req-1', 'AAAA');
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}( [0-9A-HJKMNP-TV-Z]{4}){2}$/);
    expect(code).toBe('A1BX XMQM 8ZWW');
    expect(deviceAuthCode('req-2', 'AAAA')).not.toBe(code);
    expect(deviceAuthCode('req-1', 'AAAB')).not.toBe(code);
  });

  it('matches as typed, in any case, without spaces, and with O, I or L for 0 and 1', () => {
    expect(sameCode('ab01 cd1e fg0h', 'AB01 CD1E FG0H')).toBe(true);
    expect(sameCode('AB0I-CDLE-FGOH', 'AB01 CD1E FG0H')).toBe(true);
    expect(sameCode('AB01 CD1E FG0J', 'AB01 CD1E FG0H')).toBe(false);
    expect(sameCode('AB01 CD1E', 'AB01 CD1E FG0H')).toBe(false);
    expect(sameCode('', 'AB01 CD1E FG0H')).toBe(false);
  });
});
