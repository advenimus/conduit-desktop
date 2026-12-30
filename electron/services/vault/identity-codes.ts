/**
 * Codes people compare by eye: the safety number of a team identity key, and the code a new device
 * and the approving device both show for one device authorization request. Letters are Crockford
 * base32 (no I, L, O or U), read in groups of four.
 */

import crypto from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const GROUP = 4;
/** 100 bits: finding a second key with the same number is out of reach, even with no time limit. */
const FINGERPRINT_CHARS = 20;
/** 60 bits: short enough to type, and only for a request the new device named itself that runs out in minutes. */
const DEVICE_CODE_CHARS = 12;
const FINGERPRINT_LABEL = 'conduit-identity-fingerprint-v1';
const DEVICE_CODE_LABEL = 'conduit-device-auth-code-v1';

function toBase32(bytes: Buffer, chars: number): string {
  let out = '';
  let acc = 0;
  let bits = 0;
  for (const byte of bytes) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < chars) {
      bits -= 5;
      out += ALPHABET[(acc >> bits) & 31];
    }
    acc &= (1 << bits) - 1;
    if (out.length === chars) break;
  }
  return out;
}

function grouped(code: string): string {
  return code.match(new RegExp(`.{1,${GROUP}}`, 'g'))!.join(' ');
}

/** The safety number of a team identity public key (DER SPKI). */
export function identityFingerprint(publicDer: Buffer): string {
  const digest = crypto.createHash('sha256').update(FINGERPRINT_LABEL).update(publicDer).digest();
  return grouped(toBase32(digest, FINGERPRINT_CHARS));
}

/** The code both devices show for a request: from the request id and the new device's temporary public key. */
export function deviceAuthCode(requestId: string, publicKeyB64: string): string {
  const digest = crypto.createHash('sha256').update(`${DEVICE_CODE_LABEL}\n${requestId}\n${publicKeyB64}`).digest();
  return grouped(toBase32(digest, DEVICE_CODE_CHARS));
}

/** As typed: any case, spaces or dashes, and the letters people read as digits (O, I, L). */
function normalized(code: string): string {
  return code.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

export function sameCode(typed: string, expected: string): boolean {
  const a = Buffer.from(normalized(typed));
  const b = Buffer.from(normalized(expected));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
