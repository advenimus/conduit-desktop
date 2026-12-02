// A host key for the harness's local SSH servers.

import { generateKeyPairSync } from 'node:crypto';

/**
 * A fresh P-256 host key as a PEM string that ssh2 parses every time. Not ssh2's
 * utils.generateKeyPairSync('ed25519'): it strips the key's own leading zero bytes, so 1 key in 256
 * comes out malformed, and ssh2 reads ed25519 private keys only in that OpenSSH format.
 */
export function newHostKey() {
  return generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    privateKeyEncoding: { type: 'sec1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;
}
